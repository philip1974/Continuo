// @vitest-environment jsdom
// BDD: app-menu-bar 第 6 条 —— 应用菜单「编辑 → 撤销 / 重做」按焦点分派(VSCode UndoCommand / RedoCommand 多实现,资源管理器
// 实现优先,其余按 EditorOrNativeTextInputCommand):鼠标点击 → 发给目标主窗;renderer 里文件树聚焦且有文件操作 → 撤销 / 重做文件操作,
// 编辑器正文聚焦 → 编辑器自己的撤销栈,输入框 / 文本域 → 请 main 做原生撤销(作用于获焦窗口,popout 子窗获焦 → 该子窗),其它 → 活动
// 编辑器;renderer 未处理的 ⌘Z / ⇧⌘Z 同样分派(trackUndoRedoKey);按键触发菜单(输入框里)/ 无可用主窗 / DevTools 获焦 → 直接原生;
// macOS 上无获焦窗口 / 焦点在原生面板(保存 / 打开对话框)→ Menu.sendActionToFirstResponder。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electronMock = vi.hoisted(() => {
  class FakeBrowserWindow {
    url = 'file:///renderer/index.html';
    readonly webContents = {
      send: vi.fn(),
      getURL: () => this.url,
      opener: null as object | null,
      undo: vi.fn(),
      redo: vi.fn(),
      selectAll: vi.fn(),
      isDestroyed: () => false,
      // 页面(本窗口 webContents)是否获焦:原生面板(保存 / 打开对话框)获焦时为 false
      isFocused: () => state.focused === this.webContents,
      isDevToolsFocused: () => this.devToolsFocused,
    };
    devToolsFocused = false;
    constructor() {
      owner.set(this.webContents, this);
    }
    isDestroyed(): boolean {
      return false;
    }
  }
  const owner = new WeakMap<object, FakeBrowserWindow>();
  // focused:获焦的 webContents;focusedWindow:获焦的 BrowserWindow(未设 → 获焦 webContents 所属窗口)
  const state = { focused: null as object | null, focusedWindow: null as FakeBrowserWindow | null };
  const sendActionToFirstResponder = vi.fn();
  return { FakeBrowserWindow, owner, state, sendActionToFirstResponder };
});

vi.mock('electron', () => ({
  BrowserWindow: Object.assign(electronMock.FakeBrowserWindow, {
    fromWebContents: (wc: object) => electronMock.owner.get(wc) ?? null,
    getFocusedWindow: () =>
      electronMock.state.focusedWindow ??
      (electronMock.state.focused ? (electronMock.owner.get(electronMock.state.focused) ?? null) : null),
  }),
  Menu: { sendActionToFirstResponder: electronMock.sendActionToFirstResponder },
  webContents: { fromFrame: () => undefined, getFocusedWebContents: () => electronMock.state.focused },
}));

const coApiMock = vi.hoisted(() => ({ viewAction: vi.fn(async () => ({ ok: true, data: undefined })) }));
vi.mock('@/lib/co-api', () => ({ coApi: { window: coApiMock } }));

// 有 Modal 打开(移动确认框等):测试直接置位,其余照真实实现
const modalMock = vi.hoisted(() => ({ open: false }));
vi.mock('@/design/Modal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/design/Modal')>();
  return { ...actual, hasOpenModalIn: (doc: Document, besides?: number) => modalMock.open || actual.hasOpenModalIn(doc, besides) };
});

import { history } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { WINDOW_CHANNELS } from '../../../electron/shared/window-channels';
import { runEditUndoRedo as mainRunEditUndoRedo } from '../../../electron/main/lib/menu-command';
import { runEditUndoRedo, trackUndoRedoKey } from '@/shell/menu-commands';
import { EXPLORER_FILE_TREE_ATTR } from '@/panels/Explorer/tree-keyboard';
import { onExplorerRequest, __resetExplorerRequestsForTest, type ExplorerRequest } from '@/panels/Explorer/explorer-requests';
import { __resetFileUndoForTest, recordFileOp } from '@/panels/Explorer/file-undo';
import { registerEditorFocus } from '@/panels/Editor/editor-focus-registry';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { trackPopoutDocuments } from '@/shell/dock/popout-documents';
import type { DockviewApi } from 'dockview-react';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { registerConflictDiffMineView } from '@/panels/Editor/conflict-diff-mine-view';
import { CONFLICT_DIFF_PANEL_TYPE } from '@/panels/Editor/conflict-diff-constants';
import { WELCOME_PANEL_TYPE } from '@/panels/Welcome/welcome-constants';

describe('main:点击 / 按键', () => {
  beforeEach(() => {
    electronMock.state.focused = null;
    electronMock.state.focusedWindow = null;
    electronMock.sendActionToFirstResponder.mockClear();
  });

  it('鼠标点击 → 发 EDIT_UNDO_REDO 给主窗,不做原生撤销', () => {
    const win = new electronMock.FakeBrowserWindow();
    electronMock.state.focused = win.webContents;
    mainRunEditUndoRedo(win as never, 'undo', false);
    expect(win.webContents.send).toHaveBeenCalledWith(WINDOW_CHANNELS.EDIT_UNDO_REDO, { op: 'undo', fromPopout: false });
    expect(win.webContents.undo).not.toHaveBeenCalled();
  });

  it('按键触发(renderer 没处理的 ⌘Z)→ 获焦 webContents 原生撤销 / 重做(同原 role 项),不发给 renderer', () => {
    const win = new electronMock.FakeBrowserWindow();
    electronMock.state.focused = win.webContents;
    mainRunEditUndoRedo(win as never, 'redo', true);
    expect(win.webContents.redo).toHaveBeenCalledTimes(1);
    expect(win.webContents.send).not.toHaveBeenCalled();
  });

  it('DevTools 获焦(webContents 不属于任何窗口)→ 原生撤销作用于 DevTools', () => {
    const win = new electronMock.FakeBrowserWindow();
    const devtools = { undo: vi.fn(), redo: vi.fn(), isDestroyed: () => false };
    electronMock.state.focused = devtools;
    electronMock.state.focusedWindow = win;
    win.devToolsFocused = true;
    mainRunEditUndoRedo(win as never, 'undo', false);
    expect(devtools.undo).toHaveBeenCalledTimes(1);
    expect(win.webContents.send).not.toHaveBeenCalled();
    expect(electronMock.sendActionToFirstResponder).not.toHaveBeenCalled();
  });

  // VSCode menubar.ts makeContextAwareClickHandler 的 inNoWindow(仅 macOS):无获焦窗口,或焦点不在页面(原生保存 / 打开对话框的
  // 文本框)→ Menu.sendActionToFirstResponder('undo:' / 'redo:' / 'selectAll:'),鼠标点击与按键触发都一样
  it('macOS:窗口获焦但页面未获焦(原生对话框)→ sendActionToFirstResponder,不发给 renderer、不做 webContents 原生', () => {
    const win = new electronMock.FakeBrowserWindow();
    electronMock.state.focusedWindow = win;
    for (const op of ['undo', 'redo', 'selectAll'] as const) {
      for (const viaKey of [false, true]) {
        electronMock.sendActionToFirstResponder.mockClear();
        mainRunEditUndoRedo(win as never, op, viaKey, true);
        expect(electronMock.sendActionToFirstResponder).toHaveBeenCalledExactlyOnceWith(`${op}:`);
      }
    }
    expect(win.webContents.send).not.toHaveBeenCalled();
    expect(win.webContents.undo).not.toHaveBeenCalled();
    expect(win.webContents.redo).not.toHaveBeenCalled();
    expect(win.webContents.selectAll).not.toHaveBeenCalled();
  });

  it('macOS:没有获焦窗口 → sendActionToFirstResponder', () => {
    mainRunEditUndoRedo(undefined, 'selectAll', false, true);
    expect(electronMock.sendActionToFirstResponder).toHaveBeenCalledExactlyOnceWith('selectAll:');
  });

  it('macOS:页面获焦 → 照常(点击发给 renderer,按键原生),不调 sendActionToFirstResponder', () => {
    const win = new electronMock.FakeBrowserWindow();
    electronMock.state.focused = win.webContents;
    mainRunEditUndoRedo(win as never, 'selectAll', false, true);
    expect(win.webContents.send).toHaveBeenCalledWith(WINDOW_CHANNELS.EDIT_UNDO_REDO, { op: 'selectAll', fromPopout: false });
    mainRunEditUndoRedo(win as never, 'undo', true, true);
    expect(win.webContents.undo).toHaveBeenCalledTimes(1);
    expect(electronMock.sendActionToFirstResponder).not.toHaveBeenCalled();
  });

  it('非 macOS:页面未获焦也不调 sendActionToFirstResponder(保持现行分派)', () => {
    const win = new electronMock.FakeBrowserWindow();
    electronMock.state.focusedWindow = win;
    mainRunEditUndoRedo(win as never, 'selectAll', false, false);
    expect(win.webContents.send).toHaveBeenCalledWith(WINDOW_CHANNELS.EDIT_UNDO_REDO, { op: 'selectAll', fromPopout: false });
    mainRunEditUndoRedo(undefined, 'undo', true, false);
    expect(electronMock.sendActionToFirstResponder).not.toHaveBeenCalled();
  });

  it('全选:鼠标点击 → 发给主窗按焦点分派;按键触发 / DevTools 获焦 → 原生 selectAll(VSCode editor.action.selectAll 的 inDevTools)', () => {
    const win = new electronMock.FakeBrowserWindow();
    electronMock.state.focused = win.webContents;
    mainRunEditUndoRedo(win as never, 'selectAll', false);
    expect(win.webContents.send).toHaveBeenCalledWith(WINDOW_CHANNELS.EDIT_UNDO_REDO, { op: 'selectAll', fromPopout: false });
    expect(win.webContents.selectAll).not.toHaveBeenCalled();
    mainRunEditUndoRedo(win as never, 'selectAll', true);
    expect(win.webContents.selectAll).toHaveBeenCalledTimes(1);
    const devtools = { selectAll: vi.fn(), isDestroyed: () => false };
    electronMock.state.focused = devtools;
    electronMock.state.focusedWindow = win;
    win.devToolsFocused = true;
    mainRunEditUndoRedo(win as never, 'selectAll', false);
    expect(devtools.selectAll).toHaveBeenCalledTimes(1);
    expect(win.webContents.send).toHaveBeenCalledTimes(1);
  });
});

describe('renderer:按焦点分派', () => {
  const requests: ExplorerRequest[] = [];
  let off: () => void = () => {};
  beforeEach(() => {
    __resetExplorerRequestsForTest();
    requests.length = 0;
    off = onExplorerRequest((r) => {
      requests.push(r);
      return true;
    });
    coApiMock.viewAction.mockClear();
    __resetFileUndoForTest();
    useWorkspaceStore.setState({ root: '/ws' });
    useEditorStore.setState({
      tabs: [],
      activeTabId: null,
      groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
      activeGroupId: 'editor',
      viewRefs: new Map(),
    });
    document.body.innerHTML = `
      <div ${EXPLORER_FILE_TREE_ATTR} role="tree" tabindex="0">
        <div role="treeitem" tabindex="0" id="row">a.ts</div>
        <div role="treeitem"><input id="rename" /></div>
      </div>
      <div role="tab" tabindex="0" id="tab">a.ts</div>
      <input id="other" />`;
  });
  afterEach(() => {
    off();
    for (const dispose of cleanups.splice(0)) dispose();
    document.body.innerHTML = '';
    modalMock.open = false;
  });

  const cleanups: (() => void)[] = [];
  /** 活动编辑器:编辑器组的活动 tab 是挂载着的代码编辑器(已输入 typed,焦点不在它里面)。 */
  function mountActiveEditor(typed = 'let a = 1;'): EditorView {
    const parent = document.createElement('div');
    document.body.append(parent);
    const view = new EditorView({ state: EditorState.create({ doc: '', extensions: [history()] }), parent });
    view.dispatch({ changes: { from: 0, insert: typed }, userEvent: 'input.type' });
    useEditorStore.getState().openTab(createTab('/ws/a.ts', ''), { groupId: 'editor' });
    const tabId = useEditorStore.getState().activeTabId!;
    useEditorStore.getState().registerView(tabId, view, 'editor');
    const offFocus = registerEditorFocus(tabId, () => view.focus(), 'editor');
    cleanups.push(() => {
      offFocus();
      useEditorStore.getState().unregisterView(tabId, view);
      view.destroy();
    });
    return view;
  }
  const flush = async (): Promise<void> => {
    await Promise.resolve();
    await Promise.resolve();
  };

  it('文件树的行聚焦且有可撤销的文件操作 → 撤销文件操作,不做原生撤销', () => {
    recordFileOp('/ws', { kind: 'move', pairs: [{ from: '/ws/a.ts', to: '/ws/b.ts' }] });
    (document.getElementById('row') as HTMLElement).focus();
    runEditUndoRedo({ op: 'undo', fromPopout: false });
    expect(requests).toEqual([{ kind: 'undo' }]);
    expect(coApiMock.viewAction).not.toHaveBeenCalled();
  });

  // VSCode files.contribution.ts:资源管理器实现只在 canUndo / canRedo 时处理,否则交给下一个实现(活动编辑器)
  it('文件树聚焦但没有可撤销 / 重做的文件操作 → 撤销 / 重做活动编辑器(先聚焦它),不碰文件操作、不做原生撤销', async () => {
    const view = mountActiveEditor();
    (document.getElementById('row') as HTMLElement).focus();
    runEditUndoRedo({ op: 'undo', fromPopout: false });
    expect(view.state.doc.toString()).toBe('');
    expect(document.activeElement).toBe(view.contentDOM);
    (document.getElementById('row') as HTMLElement).focus();
    runEditUndoRedo({ op: 'redo', fromPopout: false });
    expect(view.state.doc.toString()).toBe('let a = 1;');
    await flush();
    expect(requests).toEqual([]);
    expect(coApiMock.viewAction).not.toHaveBeenCalled();
  });

  // VSCode EditorOrNativeTextInputCommand 的 generic-dom 实现:焦点不在编辑器、也不在输入框 → 转给活动编辑器
  it('焦点在不可编辑的界面(编辑器 tab、搜索结果树…)→ 撤销活动编辑器,不做原生撤销(不改没有焦点的输入框)', async () => {
    const view = mountActiveEditor();
    (document.getElementById('tab') as HTMLElement).focus();
    runEditUndoRedo({ op: 'undo', fromPopout: false });
    expect(view.state.doc.toString()).toBe('');
    expect(document.activeElement).toBe(view.contentDOM);
    await flush();
    expect(coApiMock.viewAction).not.toHaveBeenCalled();
  });

  it('焦点在不可编辑的界面、没有活动文本编辑器 → 无操作(不做原生撤销,焦点不动)', async () => {
    const tab = document.getElementById('tab') as HTMLElement;
    tab.focus();
    runEditUndoRedo({ op: 'undo', fromPopout: false });
    (document.getElementById('row') as HTMLElement).focus();
    runEditUndoRedo({ op: 'redo', fromPopout: false });
    await flush();
    expect(coApiMock.viewAction).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
  });

  // 第 265 轮:此前活动面板是冲突比较 tab(不属于编辑器组)时撤销落到 store 活动组(别的编辑器组),并把焦点拽过去。
  // VSCode codeEditorService.getActiveCodeEditor 对差异编辑器返回 modified 一侧 → 撤销「你的版本」并聚焦它
  describe('活动 dock 面板是编辑器区面板(不属于编辑器组)', () => {
    function activateDockPanel(contentComponent: string, params?: object): void {
      const panel = { id: `${contentComponent}:/ws/a.ts`, view: { contentComponent }, params, api: { location: { type: 'grid' } } };
      setDockApi({ activePanel: panel, groups: [], panels: [panel] } as unknown as DockviewApi);
      cleanups.push(() => setDockApi(null));
    }
    function mountMineView(typed: string): EditorView {
      const parent = document.createElement('div');
      document.body.append(parent);
      const view = new EditorView({ state: EditorState.create({ doc: '', extensions: [history()] }), parent });
      view.dispatch({ changes: { from: 0, insert: typed }, userEvent: 'input.type' });
      const off = registerConflictDiffMineView('/ws/a.ts', view);
      cleanups.push(() => {
        off();
        view.destroy();
      });
      return view;
    }

    it('冲突比较 tab → 撤销 / 重做「你的版本」并聚焦它;编辑器组的编辑器不动', () => {
      const group = mountActiveEditor('G');
      const mine = mountMineView('M');
      activateDockPanel(CONFLICT_DIFF_PANEL_TYPE, { tabId: '/ws/a.ts', groupId: 'editor' });
      const tab = document.getElementById('tab') as HTMLElement;
      tab.focus();
      runEditUndoRedo({ op: 'undo', fromPopout: false });
      expect(mine.state.doc.toString()).toBe('');
      expect(document.activeElement).toBe(mine.contentDOM);
      expect(group.state.doc.toString()).toBe('G');
      tab.focus();
      runEditUndoRedo({ op: 'redo', fromPopout: false });
      expect(mine.state.doc.toString()).toBe('M');
      expect(document.activeElement).toBe(mine.contentDOM);
    });

    it('欢迎页 / 设置页等其它编辑器区面板 → 无操作(不撤销编辑器组、焦点不动;VSCode 活动编辑器不是代码编辑器)', () => {
      const group = mountActiveEditor('G');
      activateDockPanel(WELCOME_PANEL_TYPE);
      const tab = document.getElementById('tab') as HTMLElement;
      tab.focus();
      runEditUndoRedo({ op: 'undo', fromPopout: false });
      expect(group.state.doc.toString()).toBe('G');
      expect(document.activeElement).toBe(tab);
    });
  });

  describe('按键(冒泡到文档仍没人处理的 ⌘Z / ⇧⌘Z)', () => {
    let tracker: { dispose: () => void } = { dispose: () => undefined };
    beforeEach(() => {
      tracker = trackUndoRedoKey('mac');
    });
    afterEach(() => tracker.dispose());
    const press = (target: Element, init: KeyboardEventInit = {}): KeyboardEvent => {
      const e = new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(e);
      return e;
    };

    it('输入框 / 文本域(含终端)里 → 放行给原生撤销(不 preventDefault)', () => {
      const input = document.getElementById('other') as HTMLElement;
      input.focus();
      expect(press(input).defaultPrevented).toBe(false);
      const ta = document.createElement('textarea');
      document.body.append(ta);
      ta.focus();
      expect(press(ta, { shiftKey: true }).defaultPrevented).toBe(false);
    });

    it('编辑器 tab 等不可编辑处 → preventDefault 并撤销 / 重做活动编辑器', () => {
      const view = mountActiveEditor();
      const tab = document.getElementById('tab') as HTMLElement;
      tab.focus();
      expect(press(tab).defaultPrevented).toBe(true);
      expect(view.state.doc.toString()).toBe('');
      tab.focus();
      expect(press(tab, { shiftKey: true }).defaultPrevented).toBe(true);
      expect(view.state.doc.toString()).toBe('let a = 1;');
    });

    it('没有活动文本编辑器 → 仍 preventDefault(不落到原生撤销),无操作', () => {
      const tab = document.getElementById('tab') as HTMLElement;
      tab.focus();
      expect(press(tab).defaultPrevented).toBe(true);
    });

    it('编辑器正文(ProseMirror)键表没处理的撤销键 → preventDefault,交给 ProseMirror 自己的撤销(不落到原生撤销)', () => {
      const pm = document.createElement('div');
      pm.className = 'ProseMirror';
      pm.contentEditable = 'true';
      pm.innerHTML = '<p tabindex="0" id="para">x</p>';
      document.body.append(pm);
      const seen: string[] = [];
      pm.addEventListener('beforeinput', (e) => seen.push((e as InputEvent).inputType));
      const para = document.getElementById('para') as HTMLElement;
      para.focus();
      expect(press(para).defaultPrevented).toBe(true);
      expect(seen).toEqual(['historyUndo']);
    });

    it('焦点处已处理(preventDefault,如树内有文件操作 / CodeMirror 键表)→ 不再分派', () => {
      const view = mountActiveEditor();
      const tab = document.getElementById('tab') as HTMLElement;
      tab.addEventListener('keydown', (e) => e.preventDefault());
      tab.focus();
      press(tab);
      expect(view.state.doc.toString()).toBe('let a = 1;');
    });

    it('文本类输入框(无 type / search / password / number…)→ 有 Modal 也放行给原生撤销', () => {
      modalMock.open = true;
      for (const type of [null, 'search', 'password', 'number', 'email', 'url', 'tel']) {
        const input = document.createElement('input');
        if (type) input.type = type;
        document.body.append(input);
        input.focus();
        expect(press(input).defaultPrevented).toBe(false);
      }
    });

    // 勾选框 / 单选框 / 按钮等不是文本输入:原生撤销会撤掉别处输入框的文字并把焦点拽出对话框(移动确认框的「不再询问」)
    it('非文本输入(勾选框等)获焦:有 Modal → preventDefault、无操作;没有 Modal → 撤销活动编辑器', async () => {
      const view = mountActiveEditor();
      modalMock.open = true;
      for (const type of ['checkbox', 'radio', 'button', 'range']) {
        const input = document.createElement('input');
        input.type = type;
        document.body.append(input);
        input.focus();
        expect(press(input).defaultPrevented).toBe(true);
        runEditUndoRedo({ op: 'undo', fromPopout: false });
      }
      await flush();
      expect(coApiMock.viewAction).not.toHaveBeenCalled();
      expect(view.state.doc.toString()).toBe('let a = 1;');
      modalMock.open = false;
      const box = document.createElement('input');
      box.type = 'checkbox';
      document.body.append(box);
      box.focus();
      expect(press(box).defaultPrevented).toBe(true);
      expect(view.state.doc.toString()).toBe('');
    });

    // VSCode 一个按键只分派一个命令(用户绑定优先):⌘Z 改绑给别的命令后,撤销兜底不再处理该键,交给热键分发(与注册顺序无关)
    it('⌘Z 绑给了别的命令(用户改键)→ 不处理、不 preventDefault,活动编辑器不撤销;有 Modal 时照旧无操作', () => {
      tracker.dispose();
      const bound = [{ id: 'settings.toggle', title: 'Settings', hotkey: 'mod+z', fn: () => undefined }];
      tracker = trackUndoRedoKey('mac', { getAll: () => bound });
      const view = mountActiveEditor();
      const tab = document.getElementById('tab') as HTMLElement;
      tab.focus();
      expect(press(tab).defaultPrevented).toBe(false);
      expect(view.state.doc.toString()).toBe('let a = 1;');
      // ⇧⌘Z 没有改绑 → 照常由撤销兜底处理
      tab.focus();
      expect(press(tab, { shiftKey: true }).defaultPrevented).toBe(true);
      // 有 Modal:热键分发不执行命令 → 撤销兜底照旧拦下(不落到原生撤销)
      modalMock.open = true;
      tab.focus();
      expect(press(tab).defaultPrevented).toBe(true);
      expect(view.state.doc.toString()).toBe('let a = 1;');
    });

    // popout 子窗的热键分发只执行子窗命令(isPopoutHotkeyCommand):胜出命令不是子窗命令时子窗没人执行它,撤销兜底照常处理,
    // 不能放行(否则落到原生菜单撤销,改掉子窗里没有焦点的输入框)
    it('popout 子窗:⌘Z 绑给了非子窗命令 → 撤销兜底照常处理(preventDefault);绑给子窗命令 → 交给热键分发', () => {
      tracker.dispose();
      const frame = document.createElement('iframe');
      document.body.append(frame);
      const popoutDoc = frame.contentDocument!;
      const noop = { dispose: () => undefined };
      const group = { api: { location: { type: 'popout', getWindow: () => frame.contentWindow }, onDidLocationChange: () => noop } };
      const popouts = trackPopoutDocuments({ groups: [group], onDidAddGroup: () => noop, onDidRemoveGroup: () => noop } as unknown as DockviewApi);
      cleanups.push(() => popouts.dispose());
      let bound = [{ id: 'settings.toggle', title: 'Settings', hotkey: 'mod+z', fn: () => undefined }];
      tracker = trackUndoRedoKey('mac', { getAll: () => bound });
      const tab = popoutDoc.createElement('div');
      tab.setAttribute('role', 'tab');
      tab.tabIndex = 0;
      popoutDoc.body.append(tab);
      tab.focus();
      expect(press(tab).defaultPrevented).toBe(true);
      // 主窗分发全部命令 → 仍交给热键分发
      const mainTab = document.getElementById('tab') as HTMLElement;
      mainTab.focus();
      expect(press(mainTab).defaultPrevented).toBe(false);
      bound = [{ id: 'workbench.action.closeWindow', title: 'Close Window', hotkey: 'mod+z', fn: () => undefined }];
      tab.focus();
      expect(press(tab).defaultPrevented).toBe(false);
    });

    it('文件树聚焦:有文件操作 → 撤销文件操作;没有 → 活动编辑器', () => {
      const view = mountActiveEditor();
      const row = document.getElementById('row') as HTMLElement;
      row.focus();
      expect(press(row).defaultPrevented).toBe(true);
      expect(view.state.doc.toString()).toBe('');
      expect(requests).toEqual([]);
      recordFileOp('/ws', { kind: 'move', pairs: [{ from: '/ws/a.ts', to: '/ws/b.ts' }] });
      row.focus();
      expect(press(row).defaultPrevented).toBe(true);
      expect(requests).toEqual([{ kind: 'undo' }]);
    });
  });

  it('焦点在别处(输入框 / 树里的改名输入框)→ 请 main 原生撤销,不碰文件操作', async () => {
    for (const id of ['other', 'rename']) {
      (document.getElementById(id) as HTMLElement).focus();
      runEditUndoRedo({ op: 'undo', fromPopout: false });
    }
    await Promise.resolve();
    await Promise.resolve();
    expect(requests).toEqual([]);
    expect(coApiMock.viewAction).toHaveBeenCalledTimes(2);
    expect(coApiMock.viewAction).toHaveBeenCalledWith('undo');
  });

  it('代码编辑器正文聚焦 → 用 CodeMirror 自己的撤销栈:命令产生的修改可撤销,撤销后可重做,不做原生撤销', async () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const view = new EditorView({ state: EditorState.create({ doc: 'let a = 1;', extensions: [history()] }), parent });
    try {
      // 命令产生的修改(不经键盘输入,Chromium 原生撤销栈里没有它)
      view.dispatch({ changes: { from: 0, insert: '// ' }, userEvent: 'input' });
      view.contentDOM.focus();
      expect(document.activeElement).toBe(view.contentDOM);
      runEditUndoRedo({ op: 'undo', fromPopout: false });
      expect(view.state.doc.toString()).toBe('let a = 1;');
      runEditUndoRedo({ op: 'redo', fromPopout: false });
      expect(view.state.doc.toString()).toBe('// let a = 1;');
      await Promise.resolve();
      await Promise.resolve();
      expect(coApiMock.viewAction).not.toHaveBeenCalled();
      expect(requests).toEqual([]);
    } finally {
      view.destroy();
    }
  });

  it('Markdown 编辑(ProseMirror 正文,含其中代码块)聚焦 → 在 ProseMirror 根上派发 historyUndo / historyRedo,不做原生撤销', async () => {
    const pm = document.createElement('div');
    pm.className = 'ProseMirror';
    pm.contentEditable = 'true';
    pm.innerHTML = '<p tabindex="0" id="para">x</p>';
    document.body.append(pm);
    const seen: string[] = [];
    pm.addEventListener('beforeinput', (e) => {
      if (e.target === pm) seen.push((e as InputEvent).inputType);
    });
    (document.getElementById('para') as HTMLElement).focus();
    runEditUndoRedo({ op: 'undo', fromPopout: false });
    runEditUndoRedo({ op: 'redo', fromPopout: false });
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual(['historyUndo', 'historyRedo']);
    expect(coApiMock.viewAction).not.toHaveBeenCalled();
  });

  it('编辑器里的输入框(查找框等)聚焦 → 仍是原生撤销', async () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const view = new EditorView({ state: EditorState.create({ doc: 'x', extensions: [history()] }), parent });
    try {
      const find = document.createElement('input');
      view.dom.append(find);
      find.focus();
      runEditUndoRedo({ op: 'undo', fromPopout: false });
      await Promise.resolve();
      await Promise.resolve();
      expect(coApiMock.viewAction).toHaveBeenCalledWith('undo');
    } finally {
      view.destroy();
    }
  });

  it('全选:代码编辑器正文聚焦 → CodeMirror 的 selectAll 选中整篇(含未渲染部分),原选区非空也一样,不做原生全选', async () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const doc = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n');
    const view = new EditorView({ state: EditorState.create({ doc }), parent });
    try {
      view.dispatch({ selection: { anchor: view.state.doc.line(3).from, head: view.state.doc.line(5).to } });
      view.contentDOM.focus();
      runEditUndoRedo({ op: 'selectAll', fromPopout: false });
      expect(view.state.selection.ranges).toHaveLength(1);
      expect(view.state.selection.main.from).toBe(0);
      expect(view.state.selection.main.to).toBe(doc.length);
      await Promise.resolve();
      await Promise.resolve();
      expect(coApiMock.viewAction).not.toHaveBeenCalled();
    } finally {
      view.destroy();
    }
  });

  it('全选:Markdown 只读预览(ProseMirror 不可编辑)聚焦 → 只选中预览内容,不做原生整页全选', async () => {
    const pm = document.createElement('div');
    pm.className = 'ProseMirror';
    pm.setAttribute('contenteditable', 'false');
    pm.tabIndex = 0;
    pm.innerHTML = '<p>preview text</p>';
    const outside = document.createElement('button');
    outside.textContent = 'Preview';
    document.body.append(outside, pm);
    pm.focus();
    runEditUndoRedo({ op: 'selectAll', fromPopout: false });
    expect(document.getSelection()?.toString()).toBe('preview text');
    await Promise.resolve();
    await Promise.resolve();
    expect(coApiMock.viewAction).not.toHaveBeenCalled();
  });

  it('全选:焦点在输入框 / 文件树等其它地方 → 请 main 原生全选(VSCode runDOMCommand),不碰文件操作', async () => {
    for (const id of ['other', 'row']) {
      (document.getElementById(id) as HTMLElement).focus();
      runEditUndoRedo({ op: 'selectAll', fromPopout: false });
    }
    await Promise.resolve();
    await Promise.resolve();
    expect(requests).toEqual([]);
    expect(coApiMock.viewAction).toHaveBeenCalledTimes(2);
    expect(coApiMock.viewAction).toHaveBeenCalledWith('selectAll');
  });

  it('没有工作区 / 畸形 payload → 不撤销文件操作(也不做原生撤销)', async () => {
    recordFileOp('/ws', { kind: 'move', pairs: [{ from: '/ws/a.ts', to: '/ws/b.ts' }] });
    useWorkspaceStore.setState({ root: null });
    (document.getElementById('row') as HTMLElement).focus();
    runEditUndoRedo({ op: 'undo', fromPopout: false });
    runEditUndoRedo({ op: 'rm -rf', fromPopout: false });
    await Promise.resolve();
    await Promise.resolve();
    expect(requests).toEqual([]);
    expect(coApiMock.viewAction).not.toHaveBeenCalled();
  });
});
