// @vitest-environment jsdom
// BDD: list-context-menus / 搜索文件行右键菜单开着时被新一轮搜索换掉了结果:「移除」不移除新结果里的同一文件(边界审计第 218 轮)
//(VSCode RemoveAction 按 FileMatch 元素:新查询建了新的 FolderMatch / FileMatch,旧元素从旧父节点移除是空操作)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { SearchFileResult } from '../../../electron/shared/workspace-search';

const h = vi.hoisted(() => ({
  listener: null as ((e: unknown) => void) | null,
  starts: [] as string[],
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    search: {
      start: vi.fn(async (id: string) => {
        h.starts.push(id);
        return { ok: true };
      }),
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
vi.mock('@/plugins/co-app', () => ({ coApp: { settingItems: new Map() }, openFileInEditor: vi.fn() }));
// jsdom 无布局:虚拟列表全量渲染
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 22,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 22, size: 22 })),
    scrollToIndex: () => {},
    measureElement: () => {},
  }),
}));

import { setLocale } from '@/i18n';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useEditorStore } from '@/stores/editor.store';
import { SearchPanel } from '@/panels/Search/SearchPanel';
import { __resetSearchForTest, useSearchStore } from '@/panels/Search/search-store';

const m = (line: number, preview: string) => ({ line, column: 0, length: 3, preview, previewStart: 0, previewLength: 3 });
const items = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'));
const labelOf = (el: HTMLElement): string => el.querySelector('.wm-menu-item__content')?.textContent ?? '';
/** 选菜单项;菜单项在菜单关闭、焦点还原后才执行(Radix 在 setTimeout 里还原,见 TabContextMenu)。 */
const choose = async (label: string) => {
  fireEvent.click(items().find((el) => labelOf(el) === label)!);
  await act(() => new Promise((r) => setTimeout(r, 0)));
};
// 菜单打开期间 Radix 给菜单外的节点加 aria-hidden(模态),查询带 hidden
const row = (name: RegExp) => within(screen.getByRole('tree', { hidden: true })).getByRole('treeitem', { name, hidden: true });
const previews = (rel: string) => useSearchStore.getState().files.find((f) => f.relPath === rel)?.matches.map((x) => x.preview) ?? null;

/** 搜一轮 pattern,main 回这批结果并完成。 */
function search(pattern: string, files: SearchFileResult[]) {
  act(() => {
    useSearchStore.getState().setPattern(pattern);
    useSearchStore.getState().searchNow();
  });
  const id = h.starts[h.starts.length - 1]!;
  act(() => {
    h.listener!({ searchId: id, kind: 'files', files });
    h.listener!({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false });
  });
}

beforeEach(() => {
  setLocale('en');
  h.starts.length = 0;
  useWorkspaceStore.setState({ root: '/w' });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});
afterEach(() => {
  cleanup();
  __resetSearchForTest();
  vi.clearAllMocks();
  useWorkspaceStore.setState({ root: null });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});

describe('文件行菜单开着时结果被新一轮搜索换掉', () => {
  it('右键的文件行属于上一轮搜索 →「移除」不移除新结果里同一文件的结果', async () => {
    render(<SearchPanel />);
    search('foo', [{ path: '/w/a.ts', relPath: 'a.ts', matches: [m(1, 'foo one')] }]);
    fireEvent.contextMenu(row(/a\.ts/));
    // 菜单开着时上一次输入的去抖搜索到点 / 换根重搜:新查询的结果里同一文件
    search('bar', [{ path: '/w/a.ts', relPath: 'a.ts', matches: [m(4, 'bar four'), m(6, 'bar six')] }]);
    await choose('Dismiss');
    expect(previews('a.ts')).toEqual(['bar four', 'bar six']);
    expect(useSearchStore.getState().resultCount).toBe(2);
  });
});
