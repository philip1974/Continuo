// @vitest-environment jsdom
// BDD: screen-reader-structure 第 1 条 —— 搜索结果树(虚拟化):文件行 aria-level=1、setsize = 结果文件数、posinset = 第几个文件,
// 带 aria-expanded;匹配行 aria-level=2、setsize = 所在文件的匹配数、posinset = 第几处匹配(VSCode AbstractTree:
// setsize = 父节点 visibleChildrenCount,posinset = visibleChildIndex + 1)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { SearchEvent, SearchFileResult } from '../../../electron/shared/workspace-search';

const h = vi.hoisted(() => ({
  start: vi.fn(async (_id: string, _q: unknown, _root?: string): Promise<{ ok: true }> => ({ ok: true })),
  listener: null as ((e: unknown) => void) | null,
  window: { from: 0 },
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    search: {
      start: h.start,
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
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: vi.fn() }, settingItems: new Map() }, openFileInEditor: vi.fn() }));
// 渲染窗口从 h.window.from 起的 4 行(模拟已滚动,前面的行不在 DOM 里)
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 22,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 22, size: 22 })).slice(
        h.window.from,
        h.window.from + 4,
      ),
    scrollToIndex: () => {},
    measureElement: () => {},
  }),
}));

import { setLocale } from '@/i18n';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { SearchPanel } from '@/panels/Search/SearchPanel';
import { __resetSearchForTest, SEARCH_DEBOUNCE_MS } from '@/panels/Search/search-store';

beforeEach(() => {
  vi.useFakeTimers();
  setLocale('zh');
  useWorkspaceStore.setState({ root: '/w' });
  h.window.from = 0;
});
afterEach(() => {
  cleanup();
  __resetSearchForTest();
  vi.clearAllMocks();
  vi.useRealTimers();
  setLocale('en');
  useWorkspaceStore.setState({ root: null });
});

const m = (line: number) => ({ line, column: 1, length: 3, preview: 'foo', previewStart: 0, previewLength: 3 });
const files: SearchFileResult[] = [
  { path: '/w/a.ts', relPath: 'a.ts', matches: [m(1), m(2), m(3)] },
  { path: '/w/b.ts', relPath: 'b.ts', matches: [m(4)] },
  { path: '/w/c.ts', relPath: 'c.ts', matches: [m(5), m(6)] },
];

function showResults(): HTMLElement {
  render(<SearchPanel />);
  fireEvent.change(screen.getByRole('textbox', { name: '搜索' }), { target: { value: 'foo' } });
  act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
  const id = h.start.mock.calls.at(-1)![0];
  act(() => h.listener!({ searchId: id, kind: 'files', files } satisfies SearchEvent));
  act(() => h.listener!({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false } satisfies SearchEvent));
  return screen.getByRole('tree');
}

const attrs = (el: Element) => ['aria-level', 'aria-setsize', 'aria-posinset', 'aria-expanded'].map((a) => el.getAttribute(a));

describe('搜索结果树的层级与位置信息', () => {
  it('首屏:文件行(第 1 个文件,共 3 个)与其匹配行(第 N 处,共 3 处)', () => {
    const items = within(showResults()).getAllByRole('treeitem');
    expect(items.map(attrs)).toEqual([
      ['1', '3', '1', 'true'],
      ['2', '3', '1', null],
      ['2', '3', '2', null],
      ['2', '3', '3', null],
    ]);
  });

  it('滚动后窗口里的行仍按全集计数(不是按 DOM 里数到的行)', () => {
    h.window.from = 3; // 行 3..6:a.ts 第 3 处匹配、b.ts、b.ts 匹配、c.ts
    const items = within(showResults()).getAllByRole('treeitem');
    expect(items.map(attrs)).toEqual([
      ['2', '3', '3', null],
      ['1', '3', '2', 'true'],
      ['2', '1', '1', null],
      ['1', '3', '3', 'true'],
    ]);
  });
});
