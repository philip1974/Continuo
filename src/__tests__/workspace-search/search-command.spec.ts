// @vitest-environment jsdom
// BDD: workspace-search / 1 入口:命令「在文件中查找」⇧⌘F(无默认键冲突)、打开单例 search 面板(侧栏落点,见 1a)、编辑器单行选区带入
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EditorState } from '@codemirror/state';
import { EditorView, highlightSpecialChars } from '@codemirror/view';
import { SearchQuery, openSearchPanel, setSearchQuery } from '@codemirror/search';
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';

const h = vi.hoisted(() => ({
  openOrFocusSidePanel: vi.fn(),
  revealPanelOfTypeWithoutFocus: vi.fn(),
  openFileInEditorOrNotify: vi.fn(async () => true),
  dockPanels: null as Record<string, { group: object }> | null,
}));
vi.mock('@/shell/dock/dock-api-ref', async (orig) => ({
  ...(await orig<typeof import('@/shell/dock/dock-api-ref')>()),
  openOrFocusSidePanel: h.openOrFocusSidePanel,
  getDockApi: () => (h.dockPanels === null ? null : { getPanel: (id: string) => h.dockPanels![id] }),
}));
vi.mock('@/shell/dock/dock-panel-actions', async (orig) => ({
  ...(await orig<typeof import('@/shell/dock/dock-panel-actions')>()),
  revealPanelOfTypeWithoutFocus: h.revealPanelOfTypeWithoutFocus,
}));
vi.mock('@/plugins/open-file-in-editor-or-notify', () => ({ openFileInEditorOrNotify: h.openFileInEditorOrNotify }));

import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { isCommandAvailable } from '@/plugins/registries/CommandRegistry';
import { __resetSearchForTest, useSearchStore } from '@/panels/Search/search-store';
import { TerminalSearchBar } from '@/panels/Terminal/TerminalSearchBar';
import { codeEditorFind } from '@/panels/Editor/codemirror-find';
import type { SearchApi } from '@/panels/Terminal/useTerminal';
import { runInCommandDocument } from '@/shell/dock/popout-documents';
import { useEditorStore } from '@/stores/editor.store';

const FIND_IN_FILES = 'workbench.action.findInFiles';

beforeEach(() => bootCorePlugins());
afterEach(async () => {
  cleanup();
  await shutdownCorePlugins();
  __resetSearchForTest();
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

const cmd = (id: string) => coApp.commands.getAll().find((c) => c.id === id);

describe('命令「在文件中查找」', () => {
  it('注册:默认键 mod+shift+f、三语标题、出现在命令面板(有 title / category)', () => {
    const c = cmd(FIND_IN_FILES)!;
    expect(c).toMatchObject({
      hotkey: 'mod+shift+f',
      titleKey: 'commands.search.find_in_files.title',
      categoryKey: 'commands.search.category',
    });
    expect(c.title.length).toBeGreaterThan(0);
  });

  it('默认键不与其它命令 / 应用菜单冲突', () => {
    const same = coApp.commands.getAll().filter((c) => c.hotkey?.toLowerCase() === 'mod+shift+f');
    expect(same.map((c) => c.id)).toEqual([FIND_IN_FILES]);
    const menu = ['index.ts', 'app-menu.ts']
      .map((f) => readFileSync(path.resolve(__dirname, '../../../electron/main', f), 'utf8'))
      .join('\n');
    expect(menu).not.toMatch(/accelerator: '(Shift\+CmdOrCtrl|CmdOrCtrl\+Shift)\+F'/);
  });

  it('执行:打开 / 激活单例 search 面板(新建落在侧栏组 / 主窗网格最左侧,见 1a)并请求聚焦查询框', async () => {
    const before = useSearchStore.getState().focusRequest;
    await cmd(FIND_IN_FILES)!.fn();
    expect(h.openOrFocusSidePanel).toHaveBeenCalledWith('search', 'Search', 'panels.search.title');
    expect(useSearchStore.getState().focusRequest).toBe(before + 1);
  });

  function focusEditorWithSelection(text: string, from: number, to: number) {
    const editor = document.createElement('div');
    editor.className = 'cm-editor';
    const content = document.createElement('div');
    content.contentEditable = 'true';
    content.tabIndex = 0; // jsdom 不把 contenteditable 当可聚焦元素
    content.textContent = text;
    editor.append(content);
    document.body.append(editor);
    content.focus();
    const range = document.createRange();
    range.setStart(content.firstChild!, from);
    range.setEnd(content.firstChild!, to);
    const sel = document.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  }

  it('焦点在编辑器且有单行选区 → 选区文本带入查询框', async () => {
    useSearchStore.getState().setPattern('old');
    focusEditorWithSelection('const hello = 1', 6, 11);
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState().pattern).toBe('hello');
  });

  // VSCode getSelectionTextFromEditor 从 model 取选区文本:CodeMirror 编辑器按 state 的主选区取文档文本,不读 DOM 显示文字
  //(折叠占位 `…`、不可见字符占位 `•` 不带入;选区跨折叠 = 实际多行 → 不带入)。第 149 轮
  function focusCodeMirror(doc: string, from: number, to: number): EditorView {
    const view = new EditorView({
      state: EditorState.create({ doc, selection: { anchor: from, head: to }, extensions: [highlightSpecialChars()] }),
      parent: document.body,
    });
    view.contentDOM.tabIndex = 0;
    view.contentDOM.focus();
    // DOM 选区盖住整个显示内容(真机上折叠行 / 特殊字符占位的显示文字与文档文本不同)
    const range = document.createRange();
    range.selectNodeContents(view.contentDOM.querySelector('.cm-line')!);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    return view;
  }

  it('CodeMirror:带入文档文本而非 DOM 显示文字;state 选区跨多行 → 保留上次查询', async () => {
    useSearchStore.getState().setPattern('old');
    const zw = focusCodeMirror('ab​cd', 0, 5);
    expect(document.getSelection()!.toString()).not.toBe('ab​cd');
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState().pattern).toBe('ab​cd');
    zw.destroy();
    useSearchStore.getState().setPattern('old');
    const multi = focusCodeMirror('function alpha() {\n  x\n}', 0, 24);
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState().pattern).toBe('old');
    multi.destroy();
  });

  // VSCode SearchView.updateTextFromFindWidgetOrSelection:焦点在编辑器查找控件的查找框 → updateTextFromFindWidget:
  // 查找框里没有选中文字(只有光标)→ 不带入;否则带入查找控件的查找词(不转义)并同步区分大小写 / 全字匹配 / 正则。
  // 替换框不算(isFindInputFocused 只认查找框)→ 照常取编辑器选区。第 150 轮
  function codeMirrorWithFindPanel(): EditorView {
    const view = new EditorView({
      state: EditorState.create({
        doc: 'const FOOBAR = 1;\nconst x = fooBAR;',
        selection: { anchor: 6, head: 9 }, // 边输入边跳转留下的选区「FOO」
        extensions: [codeEditorFind],
      }),
      parent: document.body,
    });
    openSearchPanel(view);
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'foo.a', regexp: true })) });
    return view;
  }
  const findField = (view: EditorView, name: 'search' | 'replace') =>
    view.dom.querySelector<HTMLInputElement>(`.cm-search input[name="${name}"]`)!;

  it('焦点在 CodeMirror 查找框且有选中文字 → 带入查找词并同步三个选项;只有光标 → 保留上次查询', async () => {
    useSearchStore.getState().setPattern('old');
    useSearchStore.getState().toggleOption('wholeWord');
    const view = codeMirrorWithFindPanel();
    const input = findField(view, 'search');
    input.value = 'foo.a';
    input.focus();
    input.setSelectionRange(5, 5);
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState()).toMatchObject({ pattern: 'old', isRegex: false, wholeWord: true });
    input.focus();
    input.select();
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState()).toMatchObject({ pattern: 'foo.a', isRegex: true, matchCase: false, wholeWord: false });
    // 非正则查找词在正则模式下也不转义:选项随查找控件改为非正则
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'a.b', caseSensitive: true, wholeWord: true })) });
    input.focus();
    input.select();
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState()).toMatchObject({ pattern: 'a.b', isRegex: false, matchCase: true, wholeWord: true });
    view.destroy();
  });

  it('焦点在 CodeMirror 替换框 → 照常带入编辑器选区(VSCode isFindInputFocused 只认查找框)', async () => {
    useSearchStore.getState().setPattern('old');
    const view = codeMirrorWithFindPanel();
    const replace = findField(view, 'replace');
    replace.value = 'r';
    replace.focus();
    replace.select();
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState().pattern).toBe('FOO');
    view.destroy();
  });

  it('焦点在 Markdown 查找条的查找框:同 CodeMirror 查找框(有选中文字带入查找词与选项,只有光标不带入)', async () => {
    useSearchStore.getState().setPattern('old');
    const api: SearchApi = {
      isOpen: true,
      term: 'foo.a',
      options: { regex: true, caseSensitive: true, wholeWord: false },
      result: { index: -1, count: 0 },
      focusRequest: 1,
      open: vi.fn(),
      close: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      setTerm: vi.fn(),
      setOptions: vi.fn(),
      clearActiveDecoration: vi.fn(),
    };
    const { getByLabelText, unmount } = render(
      createElement(TerminalSearchBar, { searchApi: api, onClose: vi.fn(), label: 'Find', seedsFindInFiles: true }),
    );
    const input = getByLabelText('Find') as HTMLInputElement;
    input.focus();
    input.setSelectionRange(5, 5);
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState().pattern).toBe('old');
    input.select();
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState()).toMatchObject({ pattern: 'foo.a', isRegex: true, matchCase: true, wholeWord: false });
    unmount();
  });

  // VSCode 取获焦窗口的活动编辑器(dom.getActiveWindow):popout 子窗经菜单 / 按键触发(runInCommandDocument 标明子窗文档)→ 带入
  // 子窗编辑器选区,不读主窗残留焦点所在的查找框、不改搜索视图的选项。第 151 轮
  it('命令文档是 popout 子窗 → 取子窗编辑器选区;主窗查找框的查找词与选项不带入', async () => {
    const view = codeMirrorWithFindPanel();
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'mainword', regexp: true })) });
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const child = frame.contentDocument!;
    const editor = child.createElement('div');
    editor.className = 'cm-editor';
    const content = child.createElement('div');
    content.contentEditable = 'true';
    content.tabIndex = 0;
    content.textContent = 'const childword = 1';
    editor.append(content);
    child.body.append(editor);
    content.focus();
    const range = child.createRange();
    range.setStart(content.firstChild!, 6);
    range.setEnd(content.firstChild!, 15);
    child.getSelection()!.removeAllRanges();
    child.getSelection()!.addRange(range);
    const input = findField(view, 'search');
    input.value = 'mainword';
    input.focus();
    input.select();
    expect(document.activeElement).toBe(input);
    expect(child.activeElement).toBe(content);
    useSearchStore.getState().setPattern('old');
    await runInCommandDocument(child, () => cmd(FIND_IN_FILES)!.fn());
    expect(useSearchStore.getState()).toMatchObject({ pattern: 'childword', isRegex: false });
    view.destroy();
  });

  it('多行选区 / 无选区 / 焦点不在编辑器 → 保留上次查询', async () => {
    useSearchStore.getState().setPattern('old');
    focusEditorWithSelection('a\nb', 0, 3);
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState().pattern).toBe('old');
    focusEditorWithSelection('abc', 1, 1);
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState().pattern).toBe('old');
    const input = document.createElement('input');
    input.value = 'xyz';
    document.body.append(input);
    input.focus();
    input.select();
    await cmd(FIND_IN_FILES)!.fn();
    expect(useSearchStore.getState().pattern).toBe('old');
  });
});

describe('F4 / ⇧F4', () => {
  it('注册下一个 / 上一个搜索结果命令(VSCode search.action.focusNext/PreviousSearchResult)', () => {
    expect(cmd('search.action.focusNextSearchResult')).toMatchObject({ hotkey: 'f4' });
    expect(cmd('search.action.focusPreviousSearchResult')).toMatchObject({ hotkey: 'shift+f4' });
  });

  // 第 278 轮 B1:VSCode focusNextSearchResult = openSearchView(viewsService)(focus 缺省 → 不聚焦视图)再 selectNextMatch;
  // 搜索视图被同组的调试视图遮住 / 已关掉时也先把它显示出来,匹配照常以预览方式打开并聚焦编辑器
  it('有结果:先显示搜索视图(不夺焦),再以预览方式打开下一个 / 上一个结果', async () => {
    const m = (line: number) => ({ line, column: 1, length: 1, preview: 'a', previewStart: 0, previewLength: 1 });
    useSearchStore.setState({ pattern: 'a', files: [{ path: '/w/a.ts', relPath: 'a.ts', matches: [m(1), m(2)] }], resultCount: 2 });
    for (const [id, line] of [
      ['search.action.focusNextSearchResult', 1],
      ['search.action.focusPreviousSearchResult', 2],
    ] as const) {
      vi.clearAllMocks();
      await cmd(id)!.fn();
      expect(h.revealPanelOfTypeWithoutFocus).toHaveBeenCalledWith('search');
      expect(h.openFileInEditorOrNotify).toHaveBeenCalledWith(['/w/a.ts', { line, column: 1, length: 1 }, { preview: true }, { clampToDocument: true }], 'a.ts', undefined);
      expect(h.revealPanelOfTypeWithoutFocus.mock.invocationCallOrder[0]!).toBeLessThan(h.openFileInEditorOrNotify.mock.invocationCallOrder[0]!);
    }
  });

  it('搜索视图被拖进活动编辑器组所在的 dock 组:不切过去(匹配随即在该组打开),其它组照常露出', async () => {
    const m = { line: 1, column: 1, length: 1, preview: 'a', previewStart: 0, previewLength: 1 };
    useSearchStore.setState({ pattern: 'a', files: [{ path: '/w/a.ts', relPath: 'a.ts', matches: [m] }], resultCount: 1 });
    const editorGroup = {};
    try {
      h.dockPanels = { search: { group: editorGroup }, [useEditorStore.getState().activeGroupId]: { group: editorGroup } };
      await cmd('search.action.focusNextSearchResult')!.fn();
      expect(h.revealPanelOfTypeWithoutFocus).not.toHaveBeenCalled();
      expect(h.openFileInEditorOrNotify).toHaveBeenCalledTimes(1);
      h.dockPanels = { search: { group: {} }, [useEditorStore.getState().activeGroupId]: { group: editorGroup } };
      await cmd('search.action.focusNextSearchResult')!.fn();
      expect(h.revealPanelOfTypeWithoutFocus).toHaveBeenCalledWith('search');
    } finally {
      h.dockPanels = null;
    }
  });

  it('无结果:不显示搜索视图、不打开任何东西(VSCode precondition HasSearchResults)', async () => {
    await cmd('search.action.focusNextSearchResult')!.fn();
    await cmd('search.action.focusPreviousSearchResult')!.fn();
    expect(h.revealPanelOfTypeWithoutFocus).not.toHaveBeenCalled();
    expect(h.openFileInEditorOrNotify).not.toHaveBeenCalled();
  });
});

// 第八十四轮审计 B:VSCode searchActionsTopBar 的四个视图操作(同 id、同可用条件,命令面板只在可用时列出)
describe('视图操作命令:刷新 / 清除搜索结果 / 全部折叠 / 全部展开', () => {
  const avail = (id: string) => isCommandAvailable(cmd(id)!);
  const results = [
    { path: '/w/a.ts', relPath: 'a.ts', matches: [{ line: 1, column: 1, length: 1, preview: 'a', previewStart: 0, previewLength: 1 }] },
  ];

  it('注册:VSCode 同 id、三语标题', () => {
    for (const [id, key] of [
      ['search.action.refreshSearchResults', 'refresh'],
      ['search.action.clearSearchResults', 'clear_results'],
      ['search.action.collapseSearchResults', 'collapse_all'],
      ['search.action.expandSearchResults', 'expand_all'],
    ] as const) {
      expect(cmd(id)).toMatchObject({ titleKey: `commands.search.${key}.title`, categoryKey: 'commands.search.category' });
    }
  });

  it('可用条件:无查询 / 无结果时不可用;有结果时折叠与展开互斥;执行即作用于视图状态', async () => {
    expect(avail('search.action.refreshSearchResults')).toBe(false);
    expect(avail('search.action.clearSearchResults')).toBe(false);
    expect(avail('search.action.collapseSearchResults')).toBe(false);
    expect(avail('search.action.expandSearchResults')).toBe(false);
    useSearchStore.setState({ pattern: 'a', files: results, resultCount: 1 });
    expect(avail('search.action.refreshSearchResults')).toBe(true);
    expect(avail('search.action.clearSearchResults')).toBe(true);
    expect(avail('search.action.collapseSearchResults')).toBe(true);
    expect(avail('search.action.expandSearchResults')).toBe(false);
    await cmd('search.action.collapseSearchResults')!.fn();
    expect([...useSearchStore.getState().collapsed]).toEqual(['/w/a.ts']);
    expect(avail('search.action.collapseSearchResults')).toBe(false);
    expect(avail('search.action.expandSearchResults')).toBe(true);
    await cmd('search.action.expandSearchResults')!.fn();
    expect(useSearchStore.getState().collapsed.size).toBe(0);
    await cmd('search.action.clearSearchResults')!.fn();
    expect(useSearchStore.getState()).toMatchObject({ pattern: '', files: [], status: 'idle' });
  });
});
