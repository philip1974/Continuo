// @vitest-environment jsdom
// BDD: search-editor / 5 打开与标题:命令(三语、命令面板)、新建 / 在编辑器中打开结果、默认上下文行数设置、标题随查询、
// 未保存的不脏且走另存为、不进会话快照、F4 交给活动搜索编辑器
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  focusNextSearchResult: vi.fn(() => Promise.resolve()),
  // 非 null:命令作用的编辑器组(触发窗口的组,真实实现要 dock api;见 commandEditorGroupId)
  commandGroup: null as string | null,
}));
vi.mock('@/panels/Search/search-store', async (orig) => ({
  ...(await orig<typeof import('@/panels/Search/search-store')>()),
  focusNextSearchResult: h.focusNextSearchResult,
}));
vi.mock('@/panels/Editor/editor-groups-actions', async (orig) => {
  const m = await orig<typeof import('@/panels/Editor/editor-groups-actions')>();
  return { ...m, commandEditorGroupId: () => h.commandGroup ?? m.commandEditorGroupId() };
});

import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { useSearchStore, __resetSearchForTest } from '@/panels/Search/search-store';
import { editorTabTitle, suggestedUntitledFileName } from '@/panels/Editor/untitled';
import { collectEditorSnapshot } from '@/lib/persist/explorer-persist';
import { setLocale } from '@/i18n';
import { useSettingsValuesStore } from '@/plugins/settings/values-store';
import { SEARCH_EDITOR_DEFAULT_CONTEXT_LINES } from '@/plugins/settings/core-setting-specs';
import {
  openNewSearchEditor,
  openSearchResultsInEditor,
  registerSearchEditorHandle,
  takeInitialSearch,
} from '@/panels/SearchEditor/search-editor-open';
import { isSearchEditorTabPath, parseSerializedSearchEditor, serializeSearchEditor } from '@/panels/SearchEditor/search-editor-serialization';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';
import { isUntitledPath } from '../../../electron/shared/untitled';
import { LOCALE_DICTS } from '../../../electron/shared/i18n-interpolate';
import { getCommandDocument, runInCommandDocument, trackPopoutDocuments } from '@/shell/dock/popout-documents';

const st = () => useEditorStore.getState();
const cmd = (id: string) => coApp.commands.getAll().find((c) => c.id === id);
const configOf = (id: string) => parseSerializedSearchEditor(st().tabs.find((t) => t.id === id)!.content).config;

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: PRIMARY_EDITOR_GROUP_ID, tabIds: [], activeTabId: null }],
    activeGroupId: PRIMARY_EDITOR_GROUP_ID,
    tabMru: new Map(),
    previewTabs: new Map(),
  });
  bootCorePlugins();
});
afterEach(async () => {
  await shutdownCorePlugins();
  __resetSearchForTest();
  useSettingsValuesStore.setState({ values: {} } as never);
  setLocale('en');
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('命令', () => {
  it('新建搜索编辑器 / 在编辑器中打开结果:id 照 VSCode,分类「搜索编辑器」,三语,无默认键', () => {
    for (const [id, key] of [
      ['search.action.openNewEditor', 'commands.search_editor.new.title'],
      ['search.action.openInEditor', 'commands.search_editor.open_in_editor.title'],
    ] as const) {
      const c = cmd(id)!;
      expect(c).toMatchObject({ titleKey: key, categoryKey: 'commands.search_editor.category' });
      expect(c.hotkey).toBeUndefined();
      for (const dict of Object.values(LOCALE_DICTS)) expect((dict as Record<string, string>)[key]).toBeTruthy();
    }
    expect((LOCALE_DICTS.zh as Record<string, string>)['commands.search_editor.new.title']).toBe('新建搜索编辑器');
  });

  it('新建:未保存的搜索编辑器 untitled:Search-N,常驻、激活、不脏;编号取未占用的最小值', async () => {
    await cmd('search.action.openNewEditor')!.fn();
    const id = st().activeTabId!;
    expect(id).toBe('untitled:Search-1');
    expect(isUntitledPath(id) && isSearchEditorTabPath(id)).toBe(true);
    const tab = st().tabs.find((t) => t.id === id)!;
    expect(tab.dirty).toBe(false);
    expect(st().previewTabs?.get(PRIMARY_EDITOR_GROUP_ID)).not.toBe(id);
    expect(openNewSearchEditor()).toBe('untitled:Search-2');
    // 查询为空 → 不在挂载后自动搜索
    expect(takeInitialSearch(id)).toBe(false);
  });

  // 选区取触发命令的窗口(popout 子窗触发 → 子窗编辑器选区,不读主窗编辑器选区;VSCode 取获焦窗口的活动编辑器)。第 151 轮
  it('新建:命令文档是 popout 子窗 → 查询取子窗编辑器选区,不取主窗', async () => {
    const focusSelection = (doc: Document, text: string, from: number, to: number) => {
      const editor = doc.createElement('div');
      editor.className = 'cm-editor';
      const content = doc.createElement('div');
      content.contentEditable = 'true';
      content.tabIndex = 0;
      content.textContent = text;
      editor.append(content);
      doc.body.append(editor);
      content.focus();
      const range = doc.createRange();
      range.setStart(content.firstChild!, from);
      range.setEnd(content.firstChild!, to);
      doc.getSelection()!.removeAllRanges();
      doc.getSelection()!.addRange(range);
    };
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const child = frame.contentDocument!;
    focusSelection(child, 'const childword = 1', 6, 15);
    focusSelection(document, 'const mainword = 1', 6, 14);
    await runInCommandDocument(child, () => cmd('search.action.openNewEditor')!.fn());
    expect(configOf(st().activeTabId!).query).toBe('childword');
    document.body.innerHTML = '';
  });

  it('上下文行数默认取设置 search.searchEditor.defaultNumberOfContextLines(默认 1)', () => {
    expect(SEARCH_EDITOR_DEFAULT_CONTEXT_LINES.default).toBe(1);
    const a = openNewSearchEditor({ query: 'x' })!;
    expect(configOf(a).contextLines).toBe(1);
    expect(takeInitialSearch(a)).toBe(true); // 带查询 → 挂载后立即搜索(只取一次)
    expect(takeInitialSearch(a)).toBe(false);
    useSettingsValuesStore.setState({ values: { [SEARCH_EDITOR_DEFAULT_CONTEXT_LINES.id]: 3 } } as never);
    expect(configOf(openNewSearchEditor({ query: 'x' })!).contextLines).toBe(3);
  });

  it('在编辑器中打开结果:带上搜索视图的查询与选项;查询为空不打开', async () => {
    await cmd('search.action.openInEditor')!.fn();
    expect(st().tabs).toHaveLength(0);
    useSearchStore.setState({
      pattern: 'needle',
      isRegex: true,
      matchCase: true,
      wholeWord: false,
      include: 'src',
      exclude: '',
      useExcludesAndIgnoreFiles: false,
    });
    await cmd('search.action.openInEditor')!.fn();
    const id = st().activeTabId!;
    expect(configOf(id)).toMatchObject({
      query: 'needle',
      isRegexp: true,
      isCaseSensitive: true,
      matchWholeWord: false,
      filesToInclude: 'src',
      useExcludeSettingsAndIgnoreFiles: false,
      showIncludesExcludes: true,
      contextLines: 1,
    });
    expect(takeInitialSearch(id)).toBe(true);
    expect(openSearchResultsInEditor({ ...useSearchStore.getState(), pattern: '' })).toBeNull();
  });
});

describe('标题与保存', () => {
  it('未保存:「Search: 查询」(≥ 12 字符截成 9 + ...),无查询「Search」;随查询更新(chrome 变化);三语', () => {
    const id = openNewSearchEditor()!;
    expect(editorTabTitle(id)).toBe('Search');
    const v0 = st().chromeVersion;
    st().updateContent(id, serializeSearchEditor({ query: '  short  ' }, ''));
    expect(st().chromeVersion).toBeGreaterThan(v0);
    expect(editorTabTitle(id)).toBe('Search: short');
    st().updateContent(id, serializeSearchEditor({ query: 'abcdefghijkl' }, ''));
    expect(editorTabTitle(id)).toBe('Search: abcdefghi...');
    setLocale('zh');
    expect(editorTabTitle(id)).toBe('搜索：abcdefghi...');
    setLocale('ko');
    expect(editorTabTitle(id)).toBe('검색: abcdefghi...');
  });

  it('.code-search 文件:「Search: 文件名」(去扩展名),也是搜索编辑器', () => {
    expect(isSearchEditorTabPath('/w/todo.code-search')).toBe(true);
    expect(isSearchEditorTabPath('/w/todo.code-search.txt')).toBe(false);
    expect(editorTabTitle('/w/my search.code-search')).toBe('Search: my search');
  });

  it('另存为建议文件名:查询里连续的非 \\w / 空格 / - / _ 字符换成一个 _,空 → Search,扩展名 .code-search', () => {
    const id = 'untitled:Search-1';
    expect(suggestedUntitledFileName(id, serializeSearchEditor({ query: 'foo(bar)/baz q-1' }, ''))).toBe('foo_bar_baz q-1.code-search');
    expect(suggestedUntitledFileName(id, serializeSearchEditor({ query: '' }, ''))).toBe('Search.code-search');
    // 普通无标题文件不受影响
    expect(suggestedUntitledFileName('untitled:Untitled-1', 'hello')).toBe('hello.txt');
  });

  it('未保存的搜索编辑器不进会话快照;.code-search 文件 tab 照常进', () => {
    openNewSearchEditor();
    st().openTab(createTab('/w/a.code-search', serializeSearchEditor({ query: 'q' }, '')));
    const snap = collectEditorSnapshot(st().tabs, st().activeTabId);
    expect(snap.openFilePaths).toEqual(['/w/a.code-search']);
  });
});

describe('F4 / ⇧F4', () => {
  it('活动编辑器是搜索编辑器 → 交给它;否则交给搜索视图', async () => {
    const next = vi.fn();
    const id = openNewSearchEditor()!;
    const off = registerSearchEditorHandle(id, PRIMARY_EDITOR_GROUP_ID, { focusNextResult: next, resultView: () => null });
    await cmd('search.action.focusNextSearchResult')!.fn();
    await cmd('search.action.focusPreviousSearchResult')!.fn();
    expect(next.mock.calls).toEqual([[false], [true]]);
    expect(h.focusNextSearchResult).not.toHaveBeenCalled();
    off();
    st().openTab(createTab('/w/a.ts', 'x'));
    // 搜索视图有结果才作用于它(VSCode precondition HasSearchResults)
    const m = { line: 1, column: 1, length: 1, preview: 'x', previewStart: 0, previewLength: 1 };
    useSearchStore.setState({ files: [{ path: '/w/a.ts', relPath: 'a.ts', matches: [m] }], resultCount: 1 });
    await cmd('search.action.focusNextSearchResult')!.fn();
    expect(h.focusNextSearchResult).toHaveBeenCalledWith(1);
  });

  // 第 330 轮 B2:F4 / ⇧F4 在 popout 子窗分发(POPOUT_HOTKEY_COMMAND_IDS),作用于触发窗口的编辑器组(不是全局活动组)
  it('子窗触发 → 子窗编辑器组里的搜索编辑器;子窗里不是搜索编辑器 → 无操作(搜索视图在主窗,不在主窗画东西)', async () => {
    const next = vi.fn();
    const sid = openNewSearchEditor()!;
    st().openTab(createTab('/w/a.ts', 'x'));
    const aId = st().activeTabId!;
    useEditorStore.setState({
      groups: [
        { id: PRIMARY_EDITOR_GROUP_ID, tabIds: [aId], activeTabId: aId },
        { id: 'editor-2', tabIds: [sid], activeTabId: sid },
      ],
      activeGroupId: PRIMARY_EDITOR_GROUP_ID,
    });
    const off = registerSearchEditorHandle(sid, 'editor-2', { focusNextResult: next, resultView: () => null });
    const m = { line: 1, column: 1, length: 1, preview: 'x', previewStart: 0, previewLength: 1 };
    useSearchStore.setState({ files: [{ path: '/w/a.ts', relPath: 'a.ts', matches: [m] }], resultCount: 1 });
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const child = frame.contentDocument!;
    try {
      h.commandGroup = 'editor-2';
      await runInCommandDocument(child, () => cmd('search.action.focusNextSearchResult')!.fn());
      await runInCommandDocument(child, () => cmd('search.action.focusPreviousSearchResult')!.fn());
      expect(next.mock.calls).toEqual([[false], [true]]);
      h.commandGroup = 'editor-3';
      await runInCommandDocument(child, () => cmd('search.action.focusNextSearchResult')!.fn());
      expect(h.focusNextSearchResult).not.toHaveBeenCalled();
      // 主窗触发:主窗组不是搜索编辑器 → 照旧作用于搜索视图
      h.commandGroup = null;
      await cmd('search.action.focusNextSearchResult')!.fn();
      expect(h.focusNextSearchResult).toHaveBeenCalledWith(1);
      expect(next).toHaveBeenCalledTimes(2);
    } finally {
      h.commandGroup = null;
      off();
      frame.remove();
    }
  });

  // 第 331 轮 A1:不在热键分发中(子窗命令面板 F1 / ⇧⌘P、插件 / 宿主调用)但子窗获焦 → 不走子窗分发的「无操作」,照旧作用于
  // 活动编辑器组的搜索编辑器或搜索视图(VSCode 辅助窗口命令面板执行会在主窗露出搜索视图并选中下一个匹配)。此前因
  // getCommandDocument 退回获焦子窗而直接 return
  it('子窗获焦但不在热键分发中 → 照旧作用于活动组的搜索编辑器 / 搜索视图', async () => {
    const next = vi.fn();
    const sid = openNewSearchEditor()!;
    st().openTab(createTab('/w/a.ts', 'x'));
    const aId = st().activeTabId!;
    useEditorStore.setState({
      groups: [
        { id: PRIMARY_EDITOR_GROUP_ID, tabIds: [aId], activeTabId: aId },
        { id: 'editor-2', tabIds: [sid], activeTabId: sid },
      ],
      activeGroupId: 'editor-2',
    });
    const off = registerSearchEditorHandle(sid, 'editor-2', { focusNextResult: next, resultView: () => null });
    const m = { line: 1, column: 1, length: 1, preview: 'x', previewStart: 0, previewLength: 1 };
    useSearchStore.setState({ files: [{ path: '/w/a.ts', relPath: 'a.ts', matches: [m] }], resultCount: 1 });
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const child = frame.contentDocument!;
    vi.spyOn(child, 'hasFocus').mockReturnValue(true);
    const sub = () => ({ dispose: () => undefined });
    const group = { api: { location: { type: 'popout', getWindow: () => frame.contentWindow }, onDidLocationChange: sub } };
    const tracker = trackPopoutDocuments({ groups: [group], onDidAddGroup: sub, onDidRemoveGroup: sub } as never);
    try {
      expect(getCommandDocument()).toBe(child);
      // 子窗编辑器组(全局活动组)是搜索编辑器 → 交给它
      await cmd('search.action.focusNextSearchResult')!.fn();
      expect(next.mock.calls).toEqual([[false]]);
      // 活动组不是搜索编辑器 → 搜索视图选下一个匹配
      useEditorStore.setState({ activeGroupId: PRIMARY_EDITOR_GROUP_ID });
      await cmd('search.action.focusPreviousSearchResult')!.fn();
      expect(h.focusNextSearchResult).toHaveBeenCalledWith(-1);
    } finally {
      tracker.dispose();
      off();
      frame.remove();
    }
  });
});
