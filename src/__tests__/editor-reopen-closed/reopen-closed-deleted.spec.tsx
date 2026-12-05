// @vitest-environment jsdom
// BDD:最近关闭的文件被外部删除(没有打开的 tab)→ 从最近关闭栈移除(VSCode HistoryService.onDidFilesChange:gotDeleted
// 同样 removeFromRecentlyClosedEditors)。见同目录 README 第 2 条。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { clearRecentlyClosedEditors, recentlyClosedEditorPaths } from '../../panels/Editor/recently-closed-editors';

const fsMock = vi.hoisted(() => ({
  onDirChanged: vi.fn(),
  onRootPresenceChanged: vi.fn(),
  readFile: vi.fn(),
  stat: vi.fn(),
}));
const restored = vi.hoisted(() => ({ fn: (_dir: string) => {} }));
vi.mock('@/lib/co-api', () => ({ coApi: { fs: fsMock } }));
vi.mock('@/lib/fs-watch-restored', () => ({
  onWatchRestored: (fn: (dir: string) => void) => {
    restored.fn = fn;
    return () => {};
  },
}));

import { EXTERNAL_DELETE_CONFIRM_MS, useExternalFileSync } from '../../panels/Editor/useExternalFileSync';

const A = '/dir/a.md';
const B = '/dir/b.md';
const NOT_FOUND = { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
const STAT_OK = { ok: true, data: { mtimeMs: 1.5, size: 3, ino: 1 } };
let emit: (dir: string, files?: string[]) => void = () => {};
const st = () => useEditorStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  fsMock.onDirChanged.mockImplementation((fn: typeof emit) => {
    emit = fn;
    return () => {};
  });
  fsMock.onRootPresenceChanged.mockImplementation(() => () => {});
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
  });
  clearRecentlyClosedEditors();
  for (const p of [A, B]) st().openTab(createTab(p, 'x'));
  for (const p of [A, B]) st().closeTab(p);
});
afterEach(() => {
  vi.useRealTimers();
});

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('最近关闭的文件被外部删除', () => {
  it('确认不存在(延迟复查仍不存在)→ 移出最近关闭栈;同目录未删除的留着', async () => {
    fsMock.stat.mockImplementation(async (p: string) => (p === A ? NOT_FOUND : STAT_OK));
    renderHook(() => useExternalFileSync());
    emit('/dir', ['a.md']);
    await flush();
    expect(recentlyClosedEditorPaths()).toEqual([A, B]); // 先删后建的间隙不算删除
    await flush(EXTERNAL_DELETE_CONFIRM_MS);
    expect(recentlyClosedEditorPaths()).toEqual([B]);
  });

  it('删除后很快又出现(先删后建式替换)→ 不移除', async () => {
    fsMock.stat.mockResolvedValueOnce(NOT_FOUND).mockResolvedValue(STAT_OK);
    renderHook(() => useExternalFileSync());
    emit('/dir', ['a.md']);
    await flush(EXTERNAL_DELETE_CONFIRM_MS);
    expect(recentlyClosedEditorPaths()).toEqual([A, B]);
  });

  it('目录被删除(watcher 只报目录名)/ watcher 重装后复查子树 → 其下的条目移除', async () => {
    fsMock.stat.mockResolvedValue(NOT_FOUND);
    renderHook(() => useExternalFileSync());
    emit('/', ['dir']);
    await flush(EXTERNAL_DELETE_CONFIRM_MS);
    expect(recentlyClosedEditorPaths()).toEqual([]);
    st().openTab(createTab(A, 'x'));
    st().closeTab(A);
    restored.fn('/dir');
    await flush(EXTERNAL_DELETE_CONFIRM_MS);
    expect(recentlyClosedEditorPaths()).toEqual([]);
  });

  it('同目录其它文件变化 → 不检查', async () => {
    renderHook(() => useExternalFileSync());
    emit('/dir', ['other.md']);
    await flush(EXTERNAL_DELETE_CONFIRM_MS);
    expect(fsMock.stat).not.toHaveBeenCalled();
  });
});
