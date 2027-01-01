// @vitest-environment jsdom
// BDD: workspace-search / 搜索在途时打开并编辑的文件,磁盘结果后到:按编辑器内容补算行列(边界审计第 208 轮)
// createMatches:已有 model 时 bindModel + updateMatchesForModel),不停在磁盘上的旧行列(边界审计第 208 轮)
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

describe('搜索在途时打开并编辑的文件', () => {
  it('它的磁盘结果之后才到 → 列出的是编辑器内容上的匹配', () => {
    useSearchStore.getState().setPattern('foo');
    useSearchStore.getState().searchNow();
    // 搜索还没搜到 b.txt:用户打开它(磁盘内容「x\nfoo」)并在最前面插入两行
    const tab = createTab('/w/b.txt', 'x\nfoo');
    useEditorStore.setState((s) => ({ tabs: [...s.tabs, tab] }));
    useEditorStore.getState().updateContent(tab.id, 'new\nnew\nx\nfoo');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS + 1);
    // main 按磁盘内容给出 b.txt 的结果(第 2 行;行号从 1 起)
    h.listener!({
      searchId: 'search-1',
      kind: 'files',
      files: [
        {
          path: '/w/b.txt',
          relPath: 'b.txt',
          matches: [{ line: 2, column: 0, length: 3, preview: 'foo', previewStart: 0, previewLength: 3 }],
        },
      ],
    });
    h.listener!({ searchId: 'search-1', kind: 'done', limitHit: false, filesLimitHit: false });
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS + 1);

    const file = useSearchStore.getState().files.find((f) => f.relPath === 'b.txt');
    expect(file?.matches.map((m) => m.line)).toEqual([4]);
  });
});
