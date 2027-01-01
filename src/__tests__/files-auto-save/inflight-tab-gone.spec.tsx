// @vitest-environment jsdom
// BDD: files-auto-save / 保存在途时 tab 不在了不算自动保存失败(边界审计第 177 轮)
// r177b:自动保存的读盘比对在途时 tab 不在了(另存为换到新路径 / 关闭不保存)→ saveFile 返回 TAB_NOT_FOUND,
// 这不是保存失败,不得弹「自动保存失败 <name>:找不到标签页」。活动 tab 的计时与后台 tab 的计时同口径。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { useCallback } from 'react';
import { useAutoSave } from '../../panels/Editor/useAutoSave';
import { clearAutoSaveFailure } from '../../panels/Editor/autosave-failures';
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
const writes: string[] = [];
let readGate: Promise<void> | null = null;
const fs = {
  readFile: vi.fn(async (p: string) => {
    const snap = disk.get(p);
    if (readGate) await readGate;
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
    settings: { mode: "afterDelay", delayMs: 1000, markdown: false, markdownDelayMs: 2000 },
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
  clearAutoSaveFailure(A);
  disk.clear();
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

describe('自动保存读盘在途时 tab 不在了 → 不算保存失败', () => {
  it('另存为到新路径完成后读盘才返回 → 不提示、不写旧路径', async () => {
    render(<Probe />);
    const g = deferred();
    readGate = g.p;
    await tick(1000); // 自动保存到点,读盘比对在途
    expect(fs.readFile).toHaveBeenCalledTimes(1);
    readGate = null;
    await act(async () => {
      expect(await saveTabAs(A, saveAsDeps('/w/c.ts'))).toEqual({ ok: true, data: '/w/c.ts' });
    });
    g.resolve();
    await tick(0);
    await tick(3000);
    expect(useEditorStore.getState().tabs.map((t) => [t.id, t.dirty])).toEqual([['/w/c.ts', false]]);
    expect(writes).toEqual(['/w/c.ts=mine']);
    expect(mocks.warn.mock.calls).toEqual([]);
  });

  it('关闭 tab(不保存)后读盘才返回 → 不提示、不写盘', async () => {
    render(<Probe />);
    const g = deferred();
    readGate = g.p;
    await tick(1000);
    readGate = null;
    act(() => useEditorStore.getState().closeTab(A));
    g.resolve();
    await tick(0);
    await tick(3000);
    expect(writes).toEqual([]);
    expect(mocks.warn.mock.calls).toEqual([]);
  });

  it('后台 tab 的计时保存读盘在途时被关闭 → 不提示、不写盘', async () => {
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
    expect(writes).toEqual([]);
    expect(mocks.warn.mock.calls).toEqual([]);
  });
});
