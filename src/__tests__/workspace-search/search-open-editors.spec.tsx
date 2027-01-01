// @vitest-environment jsdom
// BDD: workspace-search / 7 已打开编辑器的内存内容(VSCode getLocalResults):未保存修改可搜、超过磁盘搜索上限的打开文件可搜、结果覆盖磁盘
// 同一文件、规则 / 上限与 main 同口径;未打开的大文件提示「已跳过 N 个」;无结果时范围提示照样显示。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  SEARCH_MAX_FILE_BYTES,
  SEARCH_MAX_RESULTS,
  type SearchEvent,
  type SearchFileResult,
} from '../../../electron/shared/workspace-search';

const h = vi.hoisted(() => ({
  start: vi.fn(async (_id: string, _q: unknown) => ({ ok: true })),
  cancel: vi.fn(async (_id: string) => ({ ok: true })),
  listener: null as ((e: unknown) => void) | null,
  openFile: vi.fn(async (..._args: unknown[]) => ({ ok: true })),
  openUntitled: vi.fn(async (..._args: unknown[]) => ({ ok: true })),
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
vi.mock('@/plugins/co-app', () => ({
  coApp: { editor: { openFile: h.openFile }, settingItems: new Map() },
  openFileInEditor: h.openFile,
  openUntitledInEditor: h.openUntitled,
}));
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
import { createTab, useEditorStore, type EditorTab } from '@/stores/editor.store';
import { SearchPanel } from '@/panels/Search/SearchPanel';
import {
  __resetSearchForTest,
  focusNextSearchResult,
  openSearchMatch,
  SEARCH_DEBOUNCE_MS,
  SEARCH_LIVE_UPDATE_MS,
  useSearchStore,
} from '@/panels/Search/search-store';
import { mergeDiskBatch } from '@/panels/Search/open-editor-search';
import { searchAllText, searchFileCopyPath } from '@/panels/Search/search-copy';

const initialEditor = useEditorStore.getState();
beforeEach(() => {
  vi.useFakeTimers();
  setLocale('zh');
  useWorkspaceStore.setState({ root: '/w' });
});
afterEach(() => {
  cleanup();
  __resetSearchForTest();
  vi.clearAllMocks();
  vi.useRealTimers();
  setLocale('en');
  useWorkspaceStore.setState({ root: null });
  useEditorStore.setState(initialEditor, true);
});

/** 已打开的文档:disk = 磁盘内容,content = 编辑器当前内容(不同即脏)。 */
function openDoc(filePath: string, disk: string, content = disk): EditorTab {
  const tab = createTab(filePath, disk);
  return content === disk ? tab : { ...tab, content, dirty: true };
}
function setTabs(...tabs: EditorTab[]): void {
  useEditorStore.setState({ tabs, activeTabId: tabs[0]?.id ?? null });
}
function search(pattern: string): string {
  render(<SearchPanel />);
  fireEvent.change(screen.getByRole('textbox', { name: '搜索' }), { target: { value: pattern } });
  act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
  return h.start.mock.calls.at(-1)![0];
}
const emit = (e: SearchEvent) => act(() => h.listener!(e));
const diskMatch = (line: number, column: number, preview: string) => ({
  line,
  column,
  length: 3,
  preview,
  previewStart: column - 1,
  previewLength: 3,
});
const fileRows = () => screen.queryAllByRole('treeitem').filter((el) => el.getAttribute('aria-level') === '1');
const matchRows = () => screen.queryAllByRole('treeitem').filter((el) => el.getAttribute('aria-level') === '2');

describe('已打开编辑器在内存内容上搜索', () => {
  it('未保存的修改可搜:结果在 main 推送前就显示;main 推来的同一文件(磁盘旧内容)结果被丢弃', () => {
    setTabs(openDoc('/w/src/a.ts', 'const bar = 1\n', 'const bar = 1\nlet foo = 2\n'));
    const id = search('foo');
    expect(matchRows().map((r) => r.textContent)).toEqual(['let foo = 2']);
    // 磁盘上 a.ts 没有 foo(main 不会推);即使推来同路径结果也被内存结果覆盖
    emit({ searchId: id, kind: 'files', files: [{ path: '/w/src/a.ts', relPath: 'src/a.ts', matches: [diskMatch(9, 1, 'foo-old')] }] });
    emit({ searchId: id, kind: 'files', files: [{ path: '/w/b.ts', relPath: 'b.ts', matches: [diskMatch(1, 1, 'foo()')] }] });
    emit({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false });
    // 内存结果与磁盘结果按同一次序排列(VSCode comparePaths:根下的 b.ts 在 src/ 之前),不按到达先后
    expect(fileRows().map((r) => r.textContent)).toEqual([expect.stringContaining('b.ts'), expect.stringContaining('a.ts')]);
    expect(matchRows().map((r) => r.textContent)).toEqual(['foo()', 'let foo = 2']);
    expect(document.querySelector('[data-search-status]')!.textContent).toBe('2 个文件中有 2 个结果');
  });

  it('未保存修改删掉了命中 → 磁盘上的旧命中不显示', () => {
    setTabs(openDoc('/w/a.ts', 'foo\n', 'bar\n'));
    const id = search('foo');
    emit({ searchId: id, kind: 'files', files: [{ path: '/w/a.ts', relPath: 'a.ts', matches: [diskMatch(1, 1, 'foo')] }] });
    emit({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false });
    expect(screen.queryAllByRole('treeitem')).toHaveLength(0);
    expect(document.querySelector('[data-search-status]')!.textContent).toBe('未找到结果。查看设置中配置的排除项并检查 gitignore 文件');
  });

  it('列号 UTF-16、正则 / 大小写 / 全词与 main 同口径', () => {
    setTabs(openDoc('/w/a.ts', '😀 Foo foo foobar\n'));
    search('foo');
    // 不区分大小写、字面量:3 处;列号按 UTF-16(😀 占 2)
    expect(useSearchStore.getState().files[0]!.matches.map((m) => m.column)).toEqual([4, 8, 12]);
    act(() => useSearchStore.getState().toggleOption('matchCase'));
    act(() => useSearchStore.getState().toggleOption('wholeWord'));
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(useSearchStore.getState().files[0]!.matches.map((m) => m.column)).toEqual([8]);
  });

  it('打开的大文件(超过磁盘搜索上限)在内存里搜到,且不计入「已跳过的大文件」;未打开的大文件提示已跳过', () => {
    const big = `${'x'.repeat(SEARCH_MAX_FILE_BYTES)}\nfoo here\n`;
    setTabs(openDoc('/w/big.log', big));
    const id = search('foo');
    expect(matchRows().map((r) => r.textContent)).toEqual(['foo here']);
    emit({
      searchId: id,
      kind: 'done',
      limitHit: false,
      filesLimitHit: false,
      skippedLargeCount: 2,
      skippedLargePaths: ['/w/big.log', '/w/data/huge.json'],
    });
    expect(document.querySelector('[data-search-status]')!.textContent).toBe(
      '1 个文件中有 1 个结果。已跳过 1 个超过 64 MiB 的文件',
    );
  });

  it('无结果时文件数上限 / 跳过大文件的提示照样显示(三语单复数)', () => {
    const id = search('foo');
    emit({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: true, skippedLargeCount: 2, skippedLargePaths: [] });
    expect(document.querySelector('[data-search-status]')!.textContent).toBe(
      '未找到结果。文件过多，只搜索了前 50000 个文件。已跳过 2 个超过 64 MiB 的文件。查看设置中配置的排除项并检查 gitignore 文件',
    );
    act(() => {
      setLocale('en');
    });
    act(() => useSearchStore.setState({ skippedLarge: 1, filesLimitHit: false }));
    expect(document.querySelector('[data-search-status]')!.textContent).toBe(
      'No results found. Skipped 1 file larger than 64 MiB. Review your settings for configured exclusions and check your gitignore files',
    );
  });

  it('根下排除表目录(node_modules 等)、包含 / 排除 glob 不匹配、图片标签都不在内存里搜', () => {
    setTabs(
      openDoc('/w/node_modules/p/a.ts', 'foo'),
      openDoc('/w/vendor/a.ts', 'foo'),
      openDoc('/w/pic.png', 'foo:123:4'),
      openDoc('/w/keep.ts', 'foo'),
    );
    act(() => useSearchStore.getState().setExclude('vendor'));
    search('foo');
    expect(useSearchStore.getState().files.map((f) => f.relPath)).toEqual(['keep.ts']);
  });

  it('总结果数上限与 main 一致:内存 + 磁盘合并后最多 SEARCH_MAX_RESULTS 条,超出标记 limitHit', () => {
    const many = (n: number, p: string): SearchFileResult => ({
      path: `/w/${p}`,
      relPath: p,
      matches: Array.from({ length: n }, (_, i) => diskMatch(i + 1, 1, 'foo')),
    });
    const merged = mergeDiskBatch([many(5, 'a.ts'), many(1000, 'b.ts'), many(1, 'c.ts')], new Set(['a.ts']), SEARCH_MAX_RESULTS - 10);
    expect(merged.files.map((f) => [f.relPath, f.matches.length])).toEqual([['b.ts', 10]]);
    expect(merged.added).toBe(10);
    expect(merged.limitHit).toBe(true);
    const ok = mergeDiskBatch([many(3, 'a.ts'), many(2, 'b.ts')], new Set(), 0);
    expect(ok).toMatchObject({ added: 5, limitHit: false });
  });

  // 搜索编辑器带上下文行:被截掉的命中行此前留在 lines 里,被当作上下文行列出(行号不连续、其实是命中)
  it('截到上限时同步去掉被截掉命中的行;保留命中后的相连上下文', () => {
    const f: SearchFileResult = {
      path: '/w/a.ts',
      relPath: 'a.ts',
      matches: [diskMatch(1, 1, 'foo'), diskMatch(5, 1, 'foo'), diskMatch(9, 1, 'foo')],
      lines: [[1, 'foo one'], [2, 'two'], [4, 'four'], [5, 'foo five'], [6, 'six'], [8, 'eight'], [9, 'foo nine']],
    };
    const merged = mergeDiskBatch([f], new Set(), SEARCH_MAX_RESULTS - 1);
    expect(merged.files[0]?.matches.map((m) => m.line)).toEqual([1]);
    expect(merged.files[0]?.lines).toEqual([[1, 'foo one'], [2, 'two']]);
  });

  it('截在同一行的后一个命中上:该行与其后的相连上下文保留', () => {
    const f: SearchFileResult = {
      path: '/w/a.ts',
      relPath: 'a.ts',
      matches: [diskMatch(5, 1, 'foo'), diskMatch(5, 10, 'foo'), diskMatch(9, 1, 'foo')],
      lines: [[4, 'ctx4'], [5, 'foo x foo'], [6, 'ctx6'], [8, 'ctx8'], [9, 'foo nine']],
    };
    const merged = mergeDiskBatch([f], new Set(), SEARCH_MAX_RESULTS - 1);
    expect(merged.files[0]?.lines).toEqual([[4, 'ctx4'], [5, 'foo x foo'], [6, 'ctx6']]);
  });
});

// 第 347 轮 B:未保存的无标题编辑器、工作区外已打开文件的内容不参与搜索。VSCode searchService.getLocalResults 遍历所有已打开的
// 文本模型(`untitled` 明确放行),createQueryResourceFilter 对不在搜索文件夹内的资源返回 `!inSearchFolder && included`。
describe('无标题与工作区外的已打开编辑器', () => {
  const untitled = () => openDoc('untitled:Untitled-1', '', 'untneedle here\n');

  it('无包含条件时参与搜索:排在工作区结果之后;无标题显示 tab 名、根外文件显示文件名 + 绝对目录;计入计数摘要', () => {
    setTabs(untitled(), openDoc('/other/dir/o.ts', 'untneedle o\n'), openDoc('/w/z.ts', 'untneedle z\n'));
    search('untneedle');
    expect(fileRows().map((r) => r.getAttribute('aria-label'))).toEqual([
      'z.ts：1 个结果',
      '无标题-1：1 个结果',
      '/other/dir/o.ts：1 个结果',
    ]);
    expect(fileRows()[1]!.textContent).toBe('无标题-11');
    expect(fileRows()[2]!.textContent).toContain('o.ts/other/dir');
    expect(matchRows().map((r) => r.textContent)).toEqual(['untneedle z', 'untneedle here', 'untneedle o']);
    expect(document.querySelector('[data-search-status]')!.textContent).toBe('3 个文件中有 3 个结果');
  });

  it('包含框有 glob → 按 glob 匹配资源路径(根外绝对路径 / 无标题名);只有搜索路径 → 都不搜;排除 glob 作用于资源路径,工作区排除表不作用于根外', () => {
    setTabs(
      openDoc('untitled:Untitled-1', '', 'foo\n'),
      openDoc('/other/o.ts', 'foo'),
      openDoc('/other/node_modules/n.ts', 'foo'),
      openDoc('/other/o.md', 'foo'),
    );
    act(() => useSearchStore.getState().setInclude('*.ts'));
    search('foo');
    expect(useSearchStore.getState().files.map((f) => f.relPath)).toEqual(['/other/o.ts', '/other/node_modules/n.ts']);
    act(() => useSearchStore.getState().setInclude('./src'));
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(useSearchStore.getState().files).toEqual([]);
    act(() => useSearchStore.getState().setInclude(''));
    act(() => useSearchStore.getState().setExclude('node_modules, *.md, ./x'));
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(useSearchStore.getState().files.map((f) => f.relPath)).toEqual(['untitled:Untitled-1', '/other/o.ts']);
    // 排除无标题名
    act(() => useSearchStore.getState().setExclude('Untitled-*'));
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(useSearchStore.getState().files.map((f) => f.relPath)).toEqual(['/other/o.md', '/other/o.ts', '/other/node_modules/n.ts']);
  });

  it('未保存的搜索编辑器不参与(VSCode 跳过搜索结果语言的模型)', () => {
    setTabs(openDoc('untitled:Search-1', '', '# Query: foo\n\nfoo\n'));
    search('foo');
    expect(useSearchStore.getState().files).toEqual([]);
  });

  it('单击 / F4 切到无标题 tab 并定位(不读盘);根外文件按绝对路径打开', async () => {
    setTabs(untitled(), openDoc('/other/o.ts', 'x untneedle\n'));
    search('untneedle');
    const [unt, outside] = useSearchStore.getState().files;
    await act(() => openSearchMatch(unt!, 0, { preview: true, preserveFocus: true }));
    expect(h.openUntitled).toHaveBeenCalledWith(
      'untitled:Untitled-1',
      { line: 1, column: 1, length: 9 },
      { preview: true },
      { clampToDocument: true, preserveFocus: true },
    );
    expect(h.openFile).not.toHaveBeenCalled();
    await act(() => openSearchMatch(outside!, 0));
    expect(h.openFile).toHaveBeenCalledWith('/other/o.ts', { line: 1, column: 3, length: 9 }, { preview: false }, { clampToDocument: true });
    h.openUntitled.mockClear();
    // F4 从根外文件的匹配循环到无标题的匹配
    act(() => useSearchStore.getState().setActiveKey('/other/o.ts'));
    await act(() => focusNextSearchResult(1));
    expect(h.openUntitled).not.toHaveBeenCalled();
    await act(() => focusNextSearchResult(1));
    expect(h.openUntitled).toHaveBeenCalledTimes(1);
  });

  it('复制:无标题的路径为资源名 Untitled-1(不是内部标识)', () => {
    setTabs(untitled());
    search('untneedle');
    expect(searchFileCopyPath(useSearchStore.getState().files[0]!)).toBe('Untitled-1');
    expect(searchAllText(useSearchStore.getState().files, '\n')).toBe('Untitled-1\n  1,1: untneedle here');
  });

  it('无标题关闭 / 另存为后其结果移除(VSCode onUntitledDidDispose);根外磁盘文件关闭后结果保留', () => {
    setTabs(untitled(), openDoc('/other/o.ts', 'untneedle\n'));
    search('untneedle');
    expect(useSearchStore.getState().resultCount).toBe(2);
    act(() => useEditorStore.setState((s) => ({ tabs: s.tabs.filter((t) => t.id !== 'untitled:Untitled-1') })));
    expect(useSearchStore.getState().files.map((f) => f.relPath)).toEqual(['/other/o.ts']);
    act(() => useEditorStore.setState({ tabs: [] }));
    expect(useSearchStore.getState().files.map((f) => f.relPath)).toEqual(['/other/o.ts']);
    // 编号再被新建复用:旧结果的绑定已解除,编辑后不加回
    act(() => useEditorStore.setState({ tabs: [untitled()] }));
    act(() => useEditorStore.getState().updateContent('untitled:Untitled-1', 'untneedle again\n'));
    act(() => vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS));
    expect(useSearchStore.getState().resultCount).toBe(1);
  });

  it('无标题 / 根外文件编辑后结果随内容重算', () => {
    setTabs(untitled(), openDoc('/other/o.ts', 'untneedle\n'));
    search('untneedle');
    act(() => useEditorStore.getState().updateContent('untitled:Untitled-1', 'a\nuntneedle untneedle\n'));
    act(() => useEditorStore.getState().updateContent('/other/o.ts', 'none\n'));
    act(() => vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS));
    expect(useSearchStore.getState().files.map((f) => [f.relPath, f.matches.map((m) => [m.line, m.column])])).toEqual([
      [
        'untitled:Untitled-1',
        [
          [2, 1],
          [2, 11],
        ],
      ],
    ]);
  });
});
