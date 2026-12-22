// @vitest-environment jsdom
// 状态栏缩进项、缩进选择器、5 个命令(使用空格 / Tab 缩进、检测、转换)。行为见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { runScopeHandlers, type EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';

vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { StatusBar } from '../../shell/StatusBar';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, liveEditorViewOf, useEditorStore, type EditorTab } from '../../stores/editor.store';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { useEncodingPickerStore } from '../../plugins/editor-encoding/store';
import { acceptEncodingPick, dismissEncodingPick } from '../../plugins/editor-encoding/encoding-actions';
import { registerEditorFocus } from '../../panels/Editor/editor-focus-registry';
import { encodingPickItems } from '../../plugins/editor-encoding/encoding-picks';
import {
  convertIndentation,
  detectIndentation,
  indentationCommandSpecs,
  openIndentationPicker,
  openIndentSizePicker,
} from '../../plugins/editor-encoding/indentation-actions';
import {
  convertIndentationText,
  installIndentationSync,
  setTabIndentation,
  tabIndentationOf,
  useIndentationStore,
} from '../../panels/Editor/editor-indentation';
import { setLocale } from '../../i18n';

function setTab(tab: Partial<EditorTab> & { filePath: string; content: string }) {
  useEditorStore.setState({
    tabs: [{ id: tab.filePath, originalContent: tab.content, dirty: false, ...tab }],
    activeTabId: tab.filePath,
  });
}

const indentItem = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('[data-statusbar-indentation]');

beforeEach(() => {
  _resetLmApiForTest();
  Object.defineProperty(window, 'api', { value: {}, writable: true, configurable: true });
  captureLmApi();
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useEncodingPickerStore.getState().close();
  useSettingsValuesStore.setState({ values: {} });
  useIndentationStore.setState({ byTab: new Map() });
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
  setLocale('en');
});
afterEach(() => {
  useEditorStore.setState({ tabs: [] });
  cleanup();
  delete (window as { api?: unknown }).api;
});

describe('状态栏缩进项', () => {
  it('显示「Spaces: 4」/「Tab Size: 4」(zh 全角冒号「空格：4」),三语;位于编码项之前', () => {
    setTab({ filePath: '/w/a.py', content: 'x' });
    setTabIndentation('/w/a.py', { tabSize: 4, insertSpaces: true });
    const { container } = render(<StatusBar />);
    expect(indentItem(container)?.textContent).toBe('Spaces: 4');
    expect(indentItem(container)?.title).toBe('Select Indentation');
    const enc = container.querySelector('[data-statusbar-encoding]')!;
    expect(indentItem(container)!.compareDocumentPosition(enc) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => setTabIndentation('/w/a.py', { tabSize: 8, insertSpaces: false }));
    expect(indentItem(container)?.textContent).toBe('Tab Size: 8');
    // setLocale 不广播(界面语言切换走设置);重新渲染取新语言
    const again = () => {
      cleanup();
      return render(<StatusBar />).container;
    };
    setLocale('zh');
    expect(indentItem(again())?.textContent).toBe('制表符长度：8');
    setTabIndentation('/w/a.py', { tabSize: 2, insertSpaces: true });
    expect(indentItem(again())?.textContent).toBe('空格：2');
    setLocale('ko');
    expect(indentItem(again())?.textContent).toBe('공백: 2');
    setTabIndentation('/w/a.py', { tabSize: 4, insertSpaces: false });
    expect(indentItem(again())?.textContent).toBe('탭 크기: 4');
  });

  it('代码编辑器打开文档 → 显示推断出的缩进', () => {
    const path = '/w/b.py';
    useEditorStore.getState().openTab(createTab(path, 'def f():\n\treturn 1\n'));
    render(<CodeEditor tabId={path} value={'def f():\n\treturn 1\n'} fileName="b.py" />);
    const { container } = render(<StatusBar />);
    expect(indentItem(container)?.textContent).toBe('Tab Size: 4');
  });

  it('Markdown 编辑模式(Milkdown)/ 图片 tab / 未确定缩进 → 不显示', () => {
    setTab({ filePath: '/w/n.md', content: '# a' });
    setTabIndentation('/w/n.md', { tabSize: 4, insertSpaces: true });
    act(() => useEditorStore.setState({ mode: 'edit' }));
    let c = render(<StatusBar />).container;
    expect(indentItem(c)).toBeNull();
    act(() => useEditorStore.setState({ mode: 'source' }));
    expect(indentItem(c)?.textContent).toBe('Spaces: 4');
    cleanup();
    setTab({ filePath: '/w/p.png', content: '1:2:3' });
    setTabIndentation('/w/p.png', { tabSize: 4, insertSpaces: true });
    c = render(<StatusBar />).container;
    expect(indentItem(c)).toBeNull();
    cleanup();
    setTab({ filePath: '/w/q.txt', content: '' });
    c = render(<StatusBar />).container;
    expect(indentItem(c)).toBeNull();
  });

  it('点击 → 动作选择器;使用空格缩进 → 选宽度(选中当前)→ 对当前文档生效', () => {
    setTab({ filePath: '/w/a.py', content: 'x' });
    setTabIndentation('/w/a.py', { tabSize: 4, insertSpaces: false });
    const { container } = render(<StatusBar />);
    act(() => fireEvent.click(indentItem(container)!));
    const req = useEncodingPickerStore.getState().request!;
    // 记下状态栏所显示的组(选定后聚焦该组里的编辑器,第一百七十五轮)
    expect(req).toEqual({ kind: 'indent', tabId: '/w/a.py', groupId: useEditorStore.getState().activeGroupId });
    expect(encodingPickItems(req).items.map((i) => i.id)).toEqual([
      'editor.action.indentUsingSpaces',
      'editor.action.indentUsingTabs',
      'editor.action.detectIndentation',
      'editor.action.indentationToSpaces',
      'editor.action.indentationToTabs',
    ]);
    act(() => acceptEncodingPick(req, 'editor.action.indentUsingSpaces'));
    const sizeReq = useEncodingPickerStore.getState();
    expect(sizeReq).toMatchObject({
      isOpen: true,
      request: { kind: 'indent-size', tabId: '/w/a.py', insertSpaces: true },
      selectedIndex: 3,
    });
    act(() => acceptEncodingPick(sizeReq.request!, '2'));
    expect(useEncodingPickerStore.getState().isOpen).toBe(false);
    expect(tabIndentationOf('/w/a.py')).toEqual({ tabSize: 2, insertSpaces: true });
    expect(indentItem(container)?.textContent).toBe('Spaces: 2');
  });

  // 第一百七十四轮 B 组:此前选定后焦点停在状态栏按钮外(VSCode showIndentationPicker 每项 run 先 activeTextEditorControl.focus())
  it('选定动作 / 宽度后在下一帧聚焦该 tab 的编辑器;进入选宽度的一步不聚焦', async () => {
    const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
    setTab({ filePath: '/w/a.py', content: 'x' });
    setTabIndentation('/w/a.py', { tabSize: 4, insertSpaces: false });
    const focus = vi.fn();
    const unregister = registerEditorFocus('/w/a.py', focus, useEditorStore.getState().activeGroupId);
    try {
      const req = { kind: 'indent', tabId: '/w/a.py' } as const;
      acceptEncodingPick(req, 'editor.action.indentUsingSpaces');
      await nextFrame();
      expect(focus).not.toHaveBeenCalled();
      acceptEncodingPick(useEncodingPickerStore.getState().request!, '2');
      await nextFrame();
      expect(focus).toHaveBeenCalledTimes(1);
      for (const id of ['editor.action.detectIndentation', 'editor.action.indentationToTabs']) {
        acceptEncodingPick(req, id);
        await nextFrame();
      }
      expect(focus).toHaveBeenCalledTimes(3);
    } finally {
      unregister();
    }
  });

  // 第一百七十五轮:VSCode showIndentationPicker 选「使用空格 / Tab 缩进」时先 focus 编辑器再开宽度选择,宽度选择取消焦点回编辑器;
  // 此前取消焦点回状态栏按钮。第一步取消 / 命令面板直接打开的宽度选择取消 → 焦点还给打开前的元素(不聚焦)。
  it('由第一步进入的宽度选择取消 → 聚焦编辑器;第一步取消 / 命令直接打开的宽度选择取消 → 不聚焦', async () => {
    const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
    setTab({ filePath: '/w/a.py', content: 'x' });
    setTabIndentation('/w/a.py', { tabSize: 4, insertSpaces: false });
    const focus = vi.fn();
    const unregister = registerEditorFocus('/w/a.py', focus, useEditorStore.getState().activeGroupId);
    try {
      openIndentationPicker('/w/a.py');
      dismissEncodingPick();
      await nextFrame();
      openIndentSizePicker(true, '/w/a.py');
      dismissEncodingPick();
      await nextFrame();
      expect(focus).not.toHaveBeenCalled();
      openIndentationPicker('/w/a.py');
      acceptEncodingPick(useEncodingPickerStore.getState().request!, 'editor.action.indentUsingTabs');
      expect(useEncodingPickerStore.getState().request?.kind).toBe('indent-size');
      dismissEncodingPick();
      expect(useEncodingPickerStore.getState().isOpen).toBe(false);
      await nextFrame();
      expect(focus).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });

  // 第一百七十五轮:状态栏发起的选择聚焦状态栏所显示的组(活动组可能在 popout 子窗,那里也开着同一文件)
  it('状态栏发起(带所显示的组):活动组在别处时选定后仍聚焦状态栏所显示的组', async () => {
    const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
    setTab({ filePath: '/w/a.py', content: 'x' });
    setTabIndentation('/w/a.py', { tabSize: 4, insertSpaces: false });
    const shown = useEditorStore.getState().activeGroupId;
    const focus = vi.fn();
    const popoutFocus = vi.fn();
    const unregister = registerEditorFocus('/w/a.py', focus, shown);
    const unregisterPopout = registerEditorFocus('/w/a.py', popoutFocus, 'editor:2');
    useEditorStore.setState({ activeGroupId: 'editor:2' });
    try {
      openIndentationPicker('/w/a.py', shown);
      acceptEncodingPick(useEncodingPickerStore.getState().request!, 'editor.action.detectIndentation');
      await nextFrame();
      openIndentationPicker('/w/a.py', shown);
      acceptEncodingPick(useEncodingPickerStore.getState().request!, 'editor.action.indentUsingSpaces');
      acceptEncodingPick(useEncodingPickerStore.getState().request!, '2');
      await nextFrame();
      expect(focus).toHaveBeenCalledTimes(2);
      expect(popoutFocus).not.toHaveBeenCalled();
    } finally {
      useEditorStore.setState({ activeGroupId: shown });
      unregister();
      unregisterPopout();
    }
  });

  it('宽度项标注已配置 / 默认 / 当前制表符大小(VSCode 同)', () => {
    const req = { kind: 'indent-size', tabId: '/w/a', insertSpaces: true } as const;
    const d = (cur: number, conf: number) =>
      encodingPickItems(req, { indent: { tabSize: cur, insertSpaces: true }, configuredTabSize: conf }).items.map(
        (i) => i.descriptionKey ?? null,
      );
    expect(d(4, 4)[3]).toBe('encoding_picker.configured_tab_size');
    const mixed = d(2, 4);
    expect(mixed[1]).toBe('encoding_picker.current_tab_size');
    expect(mixed[3]).toBe('encoding_picker.default_tab_size');
    expect(mixed.filter((x) => x !== null)).toHaveLength(2);
    expect(encodingPickItems(req, { indent: { tabSize: 12, insertSpaces: true } }).selectedIndex).toBe(7);
  });
});

describe('命令', () => {
  it('命令 id / 英文标题同 VSCode,有三语标题 key', () => {
    expect(indentationCommandSpecs().map((s) => [s.id, s.title])).toEqual([
      ['editor.action.indentUsingSpaces', 'Indent Using Spaces'],
      ['editor.action.indentUsingTabs', 'Indent Using Tabs'],
      ['editor.action.detectIndentation', 'Detect Indentation from Content'],
      ['editor.action.indentationToSpaces', 'Convert Indentation to Spaces'],
      ['editor.action.indentationToTabs', 'Convert Indentation to Tabs'],
    ]);
    for (const s of indentationCommandSpecs()) expect(s.titleKey).toMatch(/^commands\.editor\./);
  });

  it('从内容中检测:按当前内容重新推断(设置关了检测也推断)', () => {
    useSettingsValuesStore.setState({ values: { 'editor.detectIndentation': false } });
    setTab({ filePath: '/w/a.py', content: 'def f():\n  return 1\n' });
    setTabIndentation('/w/a.py', { tabSize: 4, insertSpaces: false });
    detectIndentation('/w/a.py');
    expect(tabIndentationOf('/w/a.py')).toEqual({ tabSize: 2, insertSpaces: true });
  });

  it('转换缩进(无视图):转空格 / 转 tab,行尾保留,余下不足一级的空格保留', () => {
    expect(convertIndentationText('a\r\n\tb\r\n\t\t  c\r\n', 4, true)).toBe('a\r\n    b\r\n          c\r\n');
    expect(convertIndentationText('a\n    b\n          c\n  \n', 4, false)).toBe('a\n\tb\n\t\t  c\n  \n');
    setTab({ filePath: '/w/m.txt', content: 'a\n\tb\n' });
    setTabIndentation('/w/m.txt', { tabSize: 2, insertSpaces: false });
    convertIndentation(true, '/w/m.txt');
    expect(useEditorStore.getState().tabs[0]!.content).toBe('a\n  b\n');
    expect(tabIndentationOf('/w/m.txt')).toEqual({ tabSize: 2, insertSpaces: true });
  });

  // 第二百六十轮 B 组:Markdown 预览模式下转换缩进直接改写了 store 内容(变脏、无法撤销)。VSCode 缩进命令只作用于文本编辑器
  //(转换的 precondition 含 EditorContextKeys.writable),Markdown 预览不是文本编辑器
  it('Markdown 预览模式:转换 / 检测 / 选宽度 / 状态栏缩进选择器都不执行,文档不变不脏', () => {
    setTab({ filePath: '/w/n.md', content: '# a\n\tb\n' });
    setTabIndentation('/w/n.md', { tabSize: 2, insertSpaces: false });
    act(() => useEditorStore.setState({ mode: 'preview' }));
    convertIndentation(true, '/w/n.md');
    detectIndentation('/w/n.md');
    openIndentSizePicker(true, '/w/n.md');
    openIndentationPicker('/w/n.md');
    expect(useEditorStore.getState().tabs[0]).toMatchObject({ content: '# a\n\tb\n', dirty: false });
    expect(tabIndentationOf('/w/n.md')).toEqual({ tabSize: 2, insertSpaces: false });
    expect(useEncodingPickerStore.getState().isOpen).toBe(false);
    // 源码模式照常转换
    act(() => useEditorStore.setState({ mode: 'source' }));
    convertIndentation(true, '/w/n.md');
    expect(useEditorStore.getState().tabs[0]!.content).toBe('# a\n  b\n');
  });

  // 第二百六十一轮 B 组:搜索编辑器结果区只读,tab 内容含 `# Query` 头部 —— 命令面板转换缩进不得改写它
  it('搜索编辑器:转换 / 检测 / 选宽度 / 缩进选择器都不执行,内容不变不脏', () => {
    const content = '# Query: x\n\n1 result - 1 file\n\na.ts:\n\t1: x';
    setTab({ filePath: 'untitled:Search-1', content });
    convertIndentation(true, 'untitled:Search-1');
    detectIndentation('untitled:Search-1');
    openIndentSizePicker(true, 'untitled:Search-1');
    openIndentationPicker('untitled:Search-1');
    expect(useEditorStore.getState().tabs[0]).toMatchObject({ content, dirty: false });
    expect(tabIndentationOf('untitled:Search-1')).toBeUndefined();
    expect(useEncodingPickerStore.getState().isOpen).toBe(false);
  });

  it('转换缩进(编辑器挂着):一次撤销撤回,之后改用 tab', () => {
    const path = '/w/c.py';
    const original = 'def f():\n    if x:\n        return 1\n';
    useEditorStore.getState().openTab(createTab(path, original));
    render(
      <CodeEditor
        tabId={path}
        value={original}
        fileName="c.py"
        onChange={(v) => useEditorStore.getState().updateContent(path, v)}
      />,
    );
    const view = useEditorStore.getState().viewRefs.get(path) as EditorView;
    view.dispatch({ changes: { from: 0, insert: '#' }, userEvent: 'input.type' });
    act(() => convertIndentation(false, path));
    expect(view.state.doc.toString()).toBe('#def f():\n\tif x:\n\t\treturn 1\n');
    expect(tabIndentationOf(path)).toEqual({ tabSize: 4, insertSpaces: false });
    const isMac = /Mac/.test(navigator.platform);
    act(() => {
      runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'z', metaKey: isMac, ctrlKey: !isMac }), 'editor');
    });
    expect(view.state.doc.toString()).toBe(`#${original}`);
  });

  // 第二百六十一轮 B 组:同一文件拆在两组,转换事务派发到最近登记的视图(别的组)→ 在发起的组 ⌘Z 撤不回。
  // 与更改行尾同口径(reloadUndoGroupOf:活动组优先)
  it('两组:转换记在活动组,活动组 ⌘Z 撤回;另一组 ⌘Z 不碰转换', () => {
    const path = '/w/g.ts';
    const original = 'function f() {\n\treturn 1;\n}\n';
    useEditorStore.setState({
      groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
      activeGroupId: 'editor',
      groupMru: ['editor'],
      viewRefs: new Map(),
    });
    useEditorStore.getState().openTab(createTab(path, original));
    useEditorStore.getState().splitGroup('editor', 'editor:2', path);
    const Group = ({ groupId }: { groupId: string }) => {
      const tab = useEditorStore((s) => s.tabs.find((t) => t.id === path));
      return (
        <EditorGroupIdContext.Provider value={groupId}>
          <CodeEditor
            tabId={path}
            value={tab?.content ?? ''}
            reloadEpoch={tab?.reloadEpoch ?? 0}
            fileName="g.ts"
            onChange={(v) => useEditorStore.getState().updateContent(path, v)}
          />
        </EditorGroupIdContext.Provider>
      );
    };
    render(
      <div>
        <Group groupId="editor" />
        <Group groupId="editor:2" />
      </div>,
    );
    const view1 = liveEditorViewOf(path, 'editor')!;
    const view2 = liveEditorViewOf(path, 'editor:2')!;
    act(() => useEditorStore.getState().setActiveGroup('editor'));
    setTabIndentation(path, { tabSize: 4, insertSpaces: false });
    act(() => convertIndentation(true, path));
    const converted = 'function f() {\n    return 1;\n}\n';
    expect(useEditorStore.getState().tabs.find((t) => t.id === path)!.content).toBe(converted);
    act(() => void undo(view2));
    expect(view1.state.doc.toString()).toBe(converted);
    act(() => void undo(view1));
    expect(useEditorStore.getState().tabs.find((t) => t.id === path)!.content).toBe(original);
  });

  it('设置变化 → 已打开文档重定;文档关闭 → 丢弃记录', () => {
    const off = installIndentationSync();
    try {
      setTab({ filePath: '/w/a.ts', content: 'a\n' });
      setTabIndentation('/w/a.ts', { tabSize: 8, insertSpaces: false });
      act(() => useSettingsValuesStore.setState({ values: { 'editor.tabSize': 3 } }));
      expect(tabIndentationOf('/w/a.ts')).toEqual({ tabSize: 3, insertSpaces: true });
      act(() => useEditorStore.setState({ tabs: [] }));
      expect(tabIndentationOf('/w/a.ts')).toBeUndefined();
    } finally {
      off();
    }
  });

  it.each([
    // 语言默认锁定(YAML 2 空格 / Go tab):全局 tabSize / insertSpaces 变了,这份文档的创建选项不变
    ['/w/a.yaml', 'a:\n  b: 1\n', { 'editor.tabSize': 8 }],
    ['/w/m.go', 'func f() {\n\tx\n}\n', { 'editor.insertSpaces': false }],
    // 只是把默认值显式写入 / 夹取后同值
    ['/w/a.ts', 'a\n', { 'editor.tabSize': 4 }],
    ['/w/a.ts', 'a\n', { 'editor.tabSize': 4.5 }],
  ])('设置变化但 %s 的创建选项不变 → 手选的缩进保留(VSCode「Same indent opts」不动模型)', (filePath, content, values) => {
    const off = installIndentationSync();
    try {
      setTab({ filePath, content });
      setTabIndentation(filePath, { tabSize: 3, insertSpaces: false });
      act(() => useSettingsValuesStore.setState({ values }));
      expect(tabIndentationOf(filePath)).toEqual({ tabSize: 3, insertSpaces: false });
    } finally {
      off();
    }
  });
});
