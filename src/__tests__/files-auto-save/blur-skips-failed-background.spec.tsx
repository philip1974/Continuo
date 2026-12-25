// @vitest-environment jsdom
// BDD: files-auto-save / 窗口失焦批量保存不重试「失败过、内容未变」的后台 tab(边界审计第 183 轮)
// 第 183 轮 B 线:有自动保存失败记录、内容自失败后未变的后台 tab,窗口失焦的批量保存仍重试(活动 tab 与后台计时都不重试)。
// 关窗确认框(原生模态框使窗口失焦)开着时它被写盘,用户随后选「不保存」也已落盘。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { saveAutoSaveTabsForClose, useAutoSave, type UseAutoSaveOptions } from '@/panels/Editor/useAutoSave';
import { countDirtyForClose } from '@/shell/dock/dirty-close';
import { DEFAULT_AUTO_SAVE_SETTINGS, type AutoSaveSettings } from '@/panels/Editor/auto-save-config';
import { flushPendingAutoSave } from '@/panels/Editor/autosave-flush-registry';
import { useEditorStore, type EditorTab } from '@/stores/editor.store';
import { notify } from '@/notifications/notify';

type SaveTab = (tabId: string, opts?: unknown) => Promise<unknown>;

function Probe({ saveTab, opts }: { saveTab: SaveTab; opts: Omit<UseAutoSaveOptions, 'rootRef'> }) {
  const rootRef = useRef<HTMLDivElement>(null);
  useAutoSave(saveTab, { ...opts, rootRef, hostWindow: window });
  return <div ref={rootRef} />;
}

const tab = (filePath: string, dirty: boolean): EditorTab =>
  ({ id: filePath, filePath, content: dirty ? 'new' : 'old', originalContent: 'old', dirty }) as EditorTab;

const s: AutoSaveSettings = { ...DEFAULT_AUTO_SAVE_SETTINGS, mode: 'onWindowChange' };
const opts: Omit<UseAutoSaveOptions, 'rootRef'> = { enabled: true, delayMs: null, saveOn: 'windowChange', settings: s };

/** 第一次失败(code),之后成功并清 dirty(同 markSaved)。 */
function failOnceThenOk(code: string): ReturnType<typeof vi.fn<SaveTab>> {
  let n = 0;
  return vi.fn<SaveTab>(async (id) => {
    n += 1;
    if (n === 1) return { ok: false, code, message: 'x' };
    useEditorStore.setState((st) => ({ tabs: st.tabs.map((t) => (t.id === id ? { ...t, dirty: false } : t)) }));
    return { ok: true };
  });
}

async function blurWindow(): Promise<void> {
  act(() => {
    window.dispatchEvent(new FocusEvent('blur'));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  useEditorStore.setState({ tabs: [], activeTabId: null });
  vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('窗口失焦的批量保存:有失败记录且内容未变的 tab 不重试', () => {
  it.each(['FS_DENIED', 'EDITOR_DISK_CHANGED', 'FS_READONLY'])('后台 tab %s 失败后再次失焦不再保存', async (code) => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', false), tab('/w/fail.ts', true)], activeTabId: '/w/a.ts' });
    const save = failOnceThenOk(code);
    render(<Probe saveTab={save} opts={opts} />);
    await blurWindow();
    expect(save).toHaveBeenCalledTimes(1);
    await blurWindow();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('对照:活动 tab 失败后再次失焦不再保存', async () => {
    useEditorStore.setState({ tabs: [tab('/w/fail.ts', true)], activeTabId: '/w/fail.ts' });
    const save = failOnceThenOk('FS_DENIED');
    render(<Probe saveTab={save} opts={opts} />);
    await blurWindow();
    await blurWindow();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('关窗确认框列出它(有失败记录)→ 框开着时窗口失焦 → 选「不保存」:不写盘', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', false), tab('/w/fail.ts', true)], activeTabId: '/w/a.ts' });
    const save = failOnceThenOk('FS_DENIED');
    render(<Probe saveTab={save} opts={opts} />);
    await blurWindow();
    // 关窗:它有失败记录 → 计入确认框
    expect(countDirtyForClose(useEditorStore.getState().tabs, s).ids).toEqual(['/w/fail.ts#0']);
    // 原生确认框弹出 → 窗口失焦
    await blurWindow();
    // 用户选「不保存」→ flush 握手跳过框里列出的
    const discarded = new Set(['/w/fail.ts']);
    await act(async () => {
      await Promise.all([flushPendingAutoSave(discarded), saveAutoSaveTabsForClose(discarded)]);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().tabs.find((t) => t.id === '/w/fail.ts')?.dirty).toBe(true);
  });
});
