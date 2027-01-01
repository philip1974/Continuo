// @vitest-environment jsdom
// BDD: list-context-menus / 搜索匹配行右键菜单开着时结果变了:「移除」按匹配身份,不移除别的匹配(边界审计第 203 轮)
//(VSCode RemoveAction 按 Match 元素身份;它已不在 → 不移除别的匹配)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { createTab, useEditorStore } from '@/stores/editor.store';
import { SearchPanel } from '@/panels/Search/SearchPanel';
import { __resetSearchForTest, useSearchStore } from '@/panels/Search/search-store';

const m = (line: number, preview: string) => ({ line, column: 1, length: 3, preview, previewStart: 0, previewLength: 3 });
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

/** 搜一轮 `foo`,main 回这批结果并完成。 */
function search(files: SearchFileResult[]) {
  act(() => {
    useSearchStore.getState().setPattern('foo');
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

describe('匹配行菜单开着时结果变了', () => {
  it('已打开文件的内容变了、前面的匹配没了(序号前移)→「移除」移除的仍是右键的那个匹配', async () => {
    useEditorStore.setState((s) => ({ tabs: [...s.tabs, createTab('/w/a.ts', 'foo one\nx\nfoo two\nx\nfoo three\n')] }));
    render(<SearchPanel />);
    search([{ path: '/w/a.ts', relPath: 'a.ts', matches: [m(1, 'foo one'), m(3, 'foo two'), m(5, 'foo three')] }]);
    fireEvent.contextMenu(row(/foo two/));
    // 外部改动同步进 tab:第一处匹配没了,结果防抖重算
    act(() => useEditorStore.getState().updateContent('/w/a.ts', 'x\nx\nfoo two\nx\nfoo three\n'));
    await waitFor(() => expect(previews('a.ts')).toEqual(['foo two', 'foo three']), { timeout: 2000 });
    await choose('Dismiss');
    expect(previews('a.ts')).toEqual(['foo three']);
  });

  it('新一轮搜索换掉了结果(右键的匹配已不在)→「移除」不移除新结果里同序号的匹配', async () => {
    render(<SearchPanel />);
    search([{ path: '/w/a.ts', relPath: 'a.ts', matches: [m(1, 'foo one'), m(3, 'foo two')] }]);
    fireEvent.contextMenu(row(/foo two/));
    search([{ path: '/w/a.ts', relPath: 'a.ts', matches: [m(7, 'foo seven'), m(9, 'foo nine')] }]);
    await choose('Dismiss');
    expect(previews('a.ts')).toEqual(['foo seven', 'foo nine']);
  });
});
