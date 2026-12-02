// @vitest-environment jsdom
// BDD: workspace-search / 1 入口:命令「在文件中查找」⇧⌘F(无默认键冲突)、打开单例 search 面板(侧栏落点,见 1a)、编辑器单行选区带入
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EditorState } from '@codemirror/state';
import { EditorView, highlightSpecialChars } from '@codemirror/view';

const h = vi.hoisted(() => ({ openOrFocusPanel: vi.fn() }));
vi.mock('@/shell/dock/dock-api-ref', async (orig) => ({
  ...(await orig<typeof import('@/shell/dock/dock-api-ref')>()),
  openOrFocusPanel: h.openOrFocusPanel,
}));

import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { isCommandAvailable } from '@/plugins/registries/CommandRegistry';
import { __resetSearchForTest, useSearchStore } from '@/panels/Search/search-store';
import { SIDEBAR_DEFAULT_WIDTH } from '@/stores/layout-ui.store';

const FIND_IN_FILES = 'workbench.action.findInFiles';

beforeEach(() => bootCorePlugins());
afterEach(async () => {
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

  it('执行:打开 / 激活单例 search 面板(新建落在主窗网格最左侧、侧栏默认宽,见 1a)并请求聚焦查询框', async () => {
    const before = useSearchStore.getState().focusRequest;
    await cmd(FIND_IN_FILES)!.fn();
    expect(h.openOrFocusPanel).toHaveBeenCalledWith(
      'search',
      'search',
      'Search',
      'panels.search.title',
      { direction: 'left' },
      SIDEBAR_DEFAULT_WIDTH,
    );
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
