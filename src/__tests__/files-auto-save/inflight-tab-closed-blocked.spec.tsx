// @vitest-environment jsdom
// BDD: files-auto-save / 保存在途时 tab 已关闭,读盘结果被阻断也不算失败(边界审计第 178 轮)
// r178a:自动保存读盘比对在途时 tab 被关闭,而读盘结果是「磁盘已更改」/ 读错误 → saveFile 在重取 tab 之前就返回该结果
// (不是 TAB_NOT_FOUND)→ 仍对一个已关闭的 tab 弹「自动保存失败」。与 94b6e4032 修的是同一时间窗。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { useCallback } from 'react';
import { useAutoSave } from '../../panels/Editor/useAutoSave';
import { autoSaveFailedTabIds, clearAutoSaveFailure, willAutoSaveOnClose } from '../../panels/Editor/autosave-failures';
import { useEditorStore } from '../../stores/editor.store';
import { saveFile, type SaveFileOptions } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

const mocks = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn() }));
vi.mock('../../notifications/notify', () => ({
  notify: { warn: mocks.warn, error: mocks.error, info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/w/a.ts';
const B = '/w/b.ts';
const disk = new Map<string, string>();
const readErr = new Map<string, string>();
const writes: string[] = [];
let readGate: Promise<void> | null = null;
const fs = {
  readFile: vi.fn(async (p: string) => {
    const snap = disk.get(p);
    const err = readErr.get(p);
    if (readGate) await readGate;
    if (err !== undefined) return { ok: false, code: err, message: 'x' } as const;
    return snap === undefined
      ? ({ ok: false, code: 'FS_NOT_FOUND', message: 'x' } as const)
      : ({ ok: true, data: snap } as const);
  }),
  writeFile: vi.fn(async (p: string, c: string) => {
    disk.set(p, c);
    writes.push(`${p}=${c}`);
    return { ok: true, data: undefined } as const;
  }),
};
function deferred(): { p: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const p = new Promise<void>((r) => (resolve = r));
  return { p, resolve };
}
function Probe() {
  const saveTab = useCallback((id: string, o?: SaveFileOptions) => saveFile(id, { fs: fs as never }, o), []);
  useAutoSave(saveTab, {
    enabled: true,
    delayMs: 1000,
    settings: { mode: 'afterDelay', delayMs: 1000, markdown: false, markdownDelayMs: 2000 },
  });
  return null;
}
const saveAsDeps = (pick: string): SaveAsDeps => ({
  showSaveDialog: async () => ({ ok: true, data: pick }),
  writeFile: (p, c) => fs.writeFile(p, c) as never,
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile: (p) => fs.readFile(p) as never,
});
async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  for (const id of autoSaveFailedTabIds()) clearAutoSaveFailure(id);
  disk.clear();
  readErr.clear();
  writes.length = 0;
  readGate = null;
  disk.set(A, 'orig');
  disk.set(B, 'orig');
  useEditorStore.setState({
    tabs: [{ id: A, filePath: A, content: 'mine', originalContent: 'orig', dirty: true }],
    activeTabId: A,
  });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('自动保存读盘在途时 tab 被关闭 → 任何结果都不该对已关闭的 tab 提示', () => {
  it('活动 tab:磁盘已被外部改动,读盘在途时关闭(不保存)→ 不提示、无失败记录', async () => {
    disk.set(A, 'external');
    render(<Probe />);
    const g = deferred();
    readGate = g.p;
    await tick(1000);
    expect(fs.readFile).toHaveBeenCalledTimes(1);
    readGate = null;
    act(() => useEditorStore.getState().closeTab(A));
    g.resolve();
    await tick(0);
    await tick(3000);
    expect(writes).toEqual([]);
    expect(mocks.warn.mock.calls).toEqual([]);
    expect(autoSaveFailedTabIds()).toEqual([]);
  });

  it('活动 tab:读盘出错(无权限),读盘在途时关闭 → 不提示', async () => {
    readErr.set(A, 'FS_PERMISSION_DENIED');
    render(<Probe />);
    const g = deferred();
    readGate = g.p;
    await tick(1000);
    readGate = null;
    act(() => useEditorStore.getState().closeTab(A));
    g.resolve();
    await tick(0);
    await tick(3000);
    expect(mocks.warn.mock.calls).toEqual([]);
    expect(autoSaveFailedTabIds()).toEqual([]);
  });

  it('后台 tab:磁盘已被外部改动,读盘在途时关闭 → 不提示', async () => {
    disk.set(A, 'external');
    useEditorStore.setState({
      tabs: [
        { id: B, filePath: B, content: 'orig', originalContent: 'orig', dirty: false },
        { id: A, filePath: A, content: 'mine', originalContent: 'orig', dirty: true },
      ],
      activeTabId: B,
    });
    render(<Probe />);
    const g = deferred();
    readGate = g.p;
    await tick(1000);
    expect(fs.readFile).toHaveBeenCalledTimes(1);
    readGate = null;
    act(() => useEditorStore.getState().closeTab(A));
    g.resolve();
    await tick(0);
    await tick(3000);
    expect(mocks.warn.mock.calls).toEqual([]);
    expect(autoSaveFailedTabIds()).toEqual([]);
  });
});

describe('r178a 探针:正常路径不被误伤', () => {
  it('真正的失败(磁盘已更改,tab 仍在)→ 提示恰 1 次,关窗不豁免', async () => {
    disk.set(A, 'external');
    render(<Probe />);
    await tick(1000);
    await tick(0);
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(willAutoSaveOnClose(A)).toBe(false);
    expect(autoSaveFailedTabIds()).toEqual([A]);
    await tick(5000);
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([]);
  });

  it('另存为在途又输入:新 tab 仍脏 → 由新 tab 的计时保存,关窗 flush 负责它;无提示', async () => {
    render(<Probe />);
    const g = deferred();
    readGate = g.p;
    await tick(1000);
    readGate = null;
    await act(async () => {
      expect(await saveTabAs(A, saveAsDeps('/w/c.ts'))).toEqual({ ok: true, data: '/w/c.ts' });
    });
    act(() => useEditorStore.getState().updateContent('/w/c.ts', 'mine2'));
    g.resolve();
    await tick(0);
    expect(useEditorStore.getState().tabs.map((t) => [t.id, t.dirty])).toEqual([['/w/c.ts', true]]);
    expect(willAutoSaveOnClose('/w/c.ts')).toBe(true);
    await tick(1000);
    await tick(0);
    expect(writes).toEqual(['/w/c.ts=mine', '/w/c.ts=mine2']);
    expect(useEditorStore.getState().tabs.map((t) => [t.id, t.dirty])).toEqual([['/w/c.ts', false]]);
    expect(mocks.warn.mock.calls).toEqual([]);
  });

  it('另存为失败(写新路径出错):旧 tab 仍在仍脏 → 在途的自动保存照常写旧路径,无「找不到标签页」', async () => {
    render(<Probe />);
    const g = deferred();
    readGate = g.p;
    await tick(1000);
    readGate = null;
    await act(async () => {
      const r = await saveTabAs(A, {
        ...saveAsDeps('/w/c.ts'),
        writeFile: async () => ({ ok: false, code: 'FS_PERMISSION_DENIED', message: 'x' }) as never,
      });
      expect(r.ok).toBe(false);
    });
    g.resolve();
    await tick(0);
    await tick(3000);
    expect(useEditorStore.getState().tabs.map((t) => [t.id, t.dirty])).toEqual([[A, false]]);
    expect(writes).toEqual([`${A}=mine`]);
    expect(mocks.warn.mock.calls).toEqual([]);
  });

  it('关闭后同一路径重新打开并再改:在途保存返回后不留失败态,新内容照常自动保存', async () => {
    render(<Probe />);
    const g = deferred();
    readGate = g.p;
    await tick(1000);
    readGate = null;
    act(() => useEditorStore.getState().closeTab(A));
    g.resolve();
    await tick(0);
    act(() =>
      useEditorStore.setState({
        tabs: [{ id: A, filePath: A, content: 'again', originalContent: 'orig', dirty: true }],
        activeTabId: A,
      }),
    );
    await tick(0);
    expect(willAutoSaveOnClose(A)).toBe(true);
    await tick(1000);
    await tick(0);
    expect(writes).toEqual([`${A}=again`]);
    expect(mocks.warn.mock.calls).toEqual([]);
  });
});
