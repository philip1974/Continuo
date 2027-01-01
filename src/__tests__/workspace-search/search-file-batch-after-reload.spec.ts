// @vitest-environment jsdom
// BDD: workspace-search / 搜索在途时打开的文件在磁盘结果到达前被外部修改重载(或编辑后保存),tab 不脏但内容已不是 worker 读到的:
// 磁盘结果后到 → 按编辑器内容补算行列(VSCode FileMatch.createMatches:model 存在即 bindModel + updateMatchesForModel,不看是否脏),
// 不停在 worker 读到的旧行列上(否则点击跳错行,直到再编辑一次)。(边界审计第 239 轮)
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

const NEW_CONTENT = 'new\nnew\nx\nfoo';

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

function deliverStaleDiskBatch(): void {
  // worker 早先读到的磁盘内容是「x\nfoo」:命中在第 2 行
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
}

describe('搜索在途时打开、随后内容变了但不脏的文件', () => {
  it('外部修改重载进 tab 后磁盘结果才到 → 列出的是编辑器内容上的匹配', () => {
    useSearchStore.getState().setPattern('foo');
    useSearchStore.getState().searchNow();
    const tab = createTab('/w/b.txt', 'x\nfoo');
    useEditorStore.setState((s) => ({ tabs: [...s.tabs, tab] }));
    useEditorStore.getState().reloadFromDisk(tab.id, NEW_CONTENT);
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS + 1);
    deliverStaleDiskBatch();

    const file = useSearchStore.getState().files.find((f) => f.relPath === 'b.txt');
    expect(file?.matches.map((m) => m.line)).toEqual([4]);
  });

  it('编辑后保存(tab 回到不脏)后磁盘结果才到 → 列出的是编辑器内容上的匹配', () => {
    useSearchStore.getState().setPattern('foo');
    useSearchStore.getState().searchNow();
    const tab = createTab('/w/b.txt', 'x\nfoo');
    useEditorStore.setState((s) => ({ tabs: [...s.tabs, tab] }));
    useEditorStore.getState().updateContent(tab.id, NEW_CONTENT);
    useEditorStore.getState().markSaved(tab.id, NEW_CONTENT);
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS + 1);
    deliverStaleDiskBatch();

    const file = useSearchStore.getState().files.find((f) => f.relPath === 'b.txt');
    expect(file?.matches.map((m) => m.line)).toEqual([4]);
  });
});
