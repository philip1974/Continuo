// @vitest-environment jsdom
// BDD: files-auto-save / 保存在途时 tab 已被另存为覆盖成干净的,不算磁盘已更改(边界审计第 178 轮)
// (它被并掉、变干净)→ 迟到的旧读盘结果与新基线不等,误报「自动保存失败 b.ts:文件已在磁盘上被修改」。tab 已干净 = 没有要保存的,不算失败。
// 时序前提:读盘先于另存为的写盘发起、晚于其 store 更新返回(读到旧内容)。
import { it, expect, beforeEach, afterEach, vi } from 'vitest';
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


it('后台脏 tab 读盘在途 × 另一个 tab 另存为到它的路径 → 不误报磁盘已更改', async () => {
  clearAutoSaveFailure(B);
  disk.set(B, 'orig-b');
  useEditorStore.setState({
    tabs: [
      { id: A, filePath: A, content: 'mine', originalContent: 'orig', dirty: true },
      { id: B, filePath: B, content: 'b-mine', originalContent: 'orig-b', dirty: true },
    ],
    activeTabId: A,
  });
  render(<Probe />);
  const g = deferred();
  readGate = g.p;
  await tick(1000); // A(活动)与 B(后台)的自动保存到点,读盘比对在途(读到的是此刻的旧内容)
  readGate = null;
  // 另存为的写盘排在 b.ts 在途的保存之后(第 241 轮:目标已打开 → 进它的保存串行链)→ 先放行读盘再等它
  await act(async () => {
    const saving = saveTabAs(A, saveAsDeps(B));
    g.resolve();
    expect(await saving).toEqual({ ok: true, data: B });
  });
  await tick(0);
  await tick(5000);
  expect(useEditorStore.getState().tabs.map((t) => [t.id, t.content, t.dirty])).toEqual([[B, 'mine', false]]);
  // a.ts 自己在途的自动保存先于另存为的写盘放行、照常写完(VSCode 同:另存为不取消源在途的保存)
  expect(disk.get(A)).toBe('mine');
  expect(disk.get(B)).toBe('mine');
  // 现状:warn = 「自动保存失败 b.ts：文件已在磁盘上被修改，未覆盖…」
  expect(mocks.warn.mock.calls).toEqual([]);
});
