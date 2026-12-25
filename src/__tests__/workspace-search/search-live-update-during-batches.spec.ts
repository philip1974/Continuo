// @vitest-environment jsdom
// BDD: workspace-search / 搜索仍在出结果时编辑结果文件:重算不被持续到达的磁盘批次推迟(边界审计第 209 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ listener: null as ((e: unknown) => void) | null }));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    search: {
      start: vi.fn(async () => ({ ok: true })),
      cancel: vi.fn(async () => ({ ok: true })),
      onEvent: (cb: (e: unknown) => void) => {
        h.listener = cb;
        return () => {
          h.listener = null;
        };
      },
    },
  },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: vi.fn() } }, openFileInEditor: vi.fn() }));

import { useWorkspaceStore } from '@/stores/workspace.store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { __resetSearchForTest, SEARCH_LIVE_UPDATE_MS, useSearchStore } from '@/panels/Search/search-store';
import { SEARCH_BATCH_MS } from '../../../electron/shared/workspace-search';

/** main 推来一批磁盘结果:一个别的文件,第 1 行一个匹配(行号从 1 起)。 */
function sendOtherFile(n: number): void {
  const name = `other-${String(n).padStart(3, '0')}.txt`;
  h.listener!({
    searchId: 'search-1',
    kind: 'files',
    files: [
      {
        path: `/w/${name}`,
        relPath: name,
        matches: [{ line: 1, column: 0, length: 3, preview: 'foo', previewStart: 0, previewLength: 3 }],
      },
    ],
  });
}

const linesOf = (relPath: string) =>
  useSearchStore
    .getState()
    .files.find((f) => f.relPath === relPath)
    ?.matches.map((m) => m.line);

beforeEach(() => {
  vi.useFakeTimers();
  useWorkspaceStore.setState({ root: '/w' });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});
afterEach(() => {
  __resetSearchForTest();
  vi.useRealTimers();
  vi.clearAllMocks();
  useWorkspaceStore.setState({ root: null });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});

describe('搜索进行中编辑结果里的文件', () => {
  it('别的文件的磁盘批次持续到达 → 该文件仍在编辑后的防抖时间内按新内容重算', () => {
    const tab = createTab('/w/b.txt', 'x\nfoo');
    useEditorStore.setState((s) => ({ tabs: [...s.tabs, tab] }));
    useSearchStore.getState().setPattern('foo');
    useSearchStore.getState().searchNow();
    expect(linesOf('b.txt')).toEqual([2]);

    // 用户在最前面插入两行;此后 main 每 SEARCH_BATCH_MS 推来一批别的文件的结果
    useEditorStore.getState().updateContent(tab.id, 'new\nnew\nx\nfoo');
    const batches = Math.ceil((SEARCH_LIVE_UPDATE_MS * 2) / SEARCH_BATCH_MS);
    for (let i = 0; i < batches; i += 1) {
      vi.advanceTimersByTime(SEARCH_BATCH_MS);
      sendOtherFile(i);
    }

    // 编辑后已过两个防抖周期,搜索仍在进行
    expect(useSearchStore.getState().status).toBe('searching');
    expect(linesOf('b.txt')).toEqual([4]);
  });
});
