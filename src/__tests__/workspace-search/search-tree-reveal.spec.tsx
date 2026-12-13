// @vitest-environment jsdom
// BDD: workspace-search / 5 结果树的滚动(第 149 轮):只有用户导航(键盘、F4 / ⇧F4、点击 / 右键的行)才把活动行滚入视图
//(VSCode list reveal 只在用户导航时发生);结果模型变化(编辑后实时重算、流式结果插到前面)使活动行序号移动时不滚动。
// 指针按下引起的获焦不设默认活动行(由点到的行设,VSCode 单击 / 右键作用于指针下的行);键盘获焦无活动行时设第一行。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SearchEvent, SearchFileResult } from '../../../electron/shared/workspace-search';

const h = vi.hoisted(() => ({
  start: vi.fn(async (_id: string, _q: unknown, _root?: string) => ({ ok: true })),
  cancel: vi.fn(async (_id: string) => ({ ok: true })),
  listener: null as ((e: unknown) => void) | null,
  openFile: vi.fn(async (_p: string, _o?: unknown) => ({ ok: true, lineApplied: true })),
  scrollToIndex: vi.fn((_i: number) => {}),
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    search: {
      start: h.start,
      cancel: h.cancel,
      onEvent: (cb: (e: unknown) => void) => {
        h.listener = cb;
        return () => {
          h.listener = null;
        };
      },
    },
  },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: h.openFile }, settingItems: new Map() }, openFileInEditor: h.openFile }));
// jsdom 无布局:虚拟列表全量渲染,记录滚动请求
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 22,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 22, size: 22 })),
    scrollToIndex: h.scrollToIndex,
    measureElement: () => {},
  }),
}));

import { setLocale } from '@/i18n';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useEditorStore } from '@/stores/editor.store';
import { SearchPanel } from '@/panels/Search/SearchPanel';
import {
  __resetSearchForTest,
  focusNextSearchResult,
  matchRowKey,
  SEARCH_LIVE_UPDATE_MS,
  useSearchStore,
} from '@/panels/Search/search-store';

beforeEach(() => {
  vi.useFakeTimers();
  setLocale('zh');
  useWorkspaceStore.setState({ root: '/w' });
});
afterEach(() => {
  cleanup();
  __resetSearchForTest();
  useEditorStore.setState({ tabs: [] });
  vi.clearAllMocks();
  vi.useRealTimers();
  setLocale('en');
  useWorkspaceStore.setState({ root: null });
});

const tree = () => screen.getByRole('tree');
const rows = () => screen.getAllByRole('treeitem');
const selectedIndex = () => rows().findIndex((r) => r.getAttribute('aria-selected') === 'true');
const m = (line: number) => ({ line, column: 1, length: 6, preview: 'needle', previewStart: 0, previewLength: 6 });
const file = (name: string, lines: number[]): SearchFileResult => ({ path: `/w/${name}`, relPath: name, matches: lines.map(m) });
const emit = (e: SearchEvent) => act(() => h.listener!(e));

function search(files: SearchFileResult[]): string {
  fireEvent.change(screen.getByRole('textbox', { name: '搜索' }), { target: { value: 'needle' } });
  fireEvent.keyDown(screen.getByRole('textbox', { name: '搜索' }), { key: 'Enter' });
  const id = h.start.mock.calls.at(-1)![0];
  emit({ searchId: id, kind: 'files', files });
  return id;
}

describe('指针获焦不跳回顶部(第 149 轮 1)', () => {
  it('新搜索后按下鼠标获焦:不设第一行、不滚动;单击的行成为活动行并打开', () => {
    render(<SearchPanel />);
    search([file('a.ts', [1, 2, 3]), file('b.ts', [1, 2, 3])]);
    h.scrollToIndex.mockClear();
    const last = rows().at(-1)!;
    fireEvent.mouseDown(last);
    act(() => tree().focus());
    expect(useSearchStore.getState().activeKey).toBeNull();
    expect(h.scrollToIndex).not.toHaveBeenCalledWith(0);
    fireEvent.click(last);
    expect(useSearchStore.getState().activeKey).toBe(matchRowKey('/w/b.ts', 2));
    expect(h.openFile).toHaveBeenCalledWith('/w/b.ts', expect.objectContaining({ line: 3 }), expect.anything(), expect.anything());
  });

  it('右键按下获焦:菜单作用于指针下的行(活动行 = 该行)', () => {
    render(<SearchPanel />);
    search([file('a.ts', [1, 2, 3])]);
    const last = rows().at(-1)!;
    fireEvent.mouseDown(last, { button: 2 });
    act(() => tree().focus());
    expect(useSearchStore.getState().activeKey).toBeNull();
    fireEvent.contextMenu(last);
    expect(useSearchStore.getState().activeKey).toBe(matchRowKey('/w/a.ts', 2));
  });

  // VSCode listCommands:list.select(selectElement)/ list.toggleExpand / list.expand / list.collapse 在没有焦点项时什么都不做;
  // list.focusNext / focusPrevious / focusFirst / focusLast 无焦点项时聚焦第一项(↑ 也是第一项)/ 最后一项
  it('指针获焦后无活动行:Enter / Space / → / ← 不作用于第一行、不滚动;↓ / ↑ 聚焦第一行,End 最后一行', () => {
    render(<SearchPanel />);
    search([file('a.ts', [1, 2]), file('b.ts', [1])]);
    const pointerFocus = () => {
      act(() => useSearchStore.setState({ activeKey: null }));
      fireEvent.mouseDown(rows().at(-1)!);
      act(() => tree().focus());
      expect(useSearchStore.getState().activeKey).toBeNull();
      h.scrollToIndex.mockClear();
      h.openFile.mockClear();
    };
    for (const k of ['Enter', ' ', 'ArrowRight', 'ArrowLeft']) {
      pointerFocus();
      const ev = fireEvent.keyDown(tree(), { key: k });
      expect(ev).toBe(false); // 键已消费(不滚动 / 不翻页),但不作用于任何行
      expect(useSearchStore.getState().collapsed.size).toBe(0);
      expect(useSearchStore.getState().activeKey).toBeNull();
      expect(h.openFile).not.toHaveBeenCalled();
      expect(h.scrollToIndex).not.toHaveBeenCalled();
    }
    pointerFocus();
    fireEvent.keyDown(tree(), { key: 'ArrowDown' });
    expect(useSearchStore.getState().activeKey).toBe('/w/a.ts');
    pointerFocus();
    fireEvent.keyDown(tree(), { key: 'ArrowUp' });
    expect(useSearchStore.getState().activeKey).toBe('/w/a.ts');
    pointerFocus();
    fireEvent.keyDown(tree(), { key: 'End' });
    expect(useSearchStore.getState().activeKey).toBe(matchRowKey('/w/b.ts', 0));
  });

  it('键盘获焦(Tab / ⌘↓)无活动行时仍选中第一行(VSCode selectTreeIfNotSelected)', () => {
    render(<SearchPanel />);
    search([file('a.ts', [1, 2])]);
    act(() => tree().focus());
    expect(useSearchStore.getState().activeKey).toBe('/w/a.ts');
  });
});

describe('模型变化不滚动,用户导航才滚入(第 149 轮 2)', () => {
  it('流式结果插到活动行前面:序号变了但不滚动;↓ / F4 照常滚入', async () => {
    render(<SearchPanel />);
    const id = search([file('m.ts', [1, 2, 3])]);
    act(() => useSearchStore.getState().setActiveKey(matchRowKey('/w/m.ts', 2)));
    h.scrollToIndex.mockClear();
    emit({ searchId: id, kind: 'files', files: [file('a.ts', [1, 2, 3, 4])] });
    expect(selectedIndex()).toBe(8);
    expect(h.scrollToIndex).not.toHaveBeenCalled();
    fireEvent.keyDown(tree(), { key: 'ArrowUp' });
    expect(h.scrollToIndex).toHaveBeenLastCalledWith(7);
    h.scrollToIndex.mockClear();
    await act(() => focusNextSearchResult(1));
    expect(h.scrollToIndex).toHaveBeenLastCalledWith(8);
  });

  it('编辑活动行上方的结果文件(实时重算增加匹配):不把视图拉回活动行', () => {
    useEditorStore.setState({
      tabs: [{ id: 't1', filePath: '/w/a.ts', content: 'needle\n', savedContent: 'needle\n' } as never],
    });
    render(<SearchPanel />);
    search([file('a.ts', [1]), file('b.ts', [1, 2])]);
    act(() => useSearchStore.getState().setActiveKey(matchRowKey('/w/b.ts', 1)));
    expect(selectedIndex()).toBe(4);
    h.scrollToIndex.mockClear();
    act(() => {
      useEditorStore.setState((s) => ({ tabs: s.tabs.map((t) => ({ ...t, content: 'needle\nneedle\nneedle\n' })) }));
    });
    act(() => vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS));
    expect(selectedIndex()).toBe(6);
    expect(h.scrollToIndex).not.toHaveBeenCalled();
  });
});
