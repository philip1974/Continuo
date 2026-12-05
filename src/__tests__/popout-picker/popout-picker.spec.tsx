// @vitest-environment jsdom
// BDD: popout-picker —— 选择器画在触发它的窗口(popout 子窗里打开 → 画进子窗,焦点 / Esc 都在子窗);在主窗打开面板而焦点
// 在子窗 → 激活主窗。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { DockviewComponent, type DockviewApi, type IDockviewPanel } from 'dockview-react';

vi.mock('@/plugins/quick-open/walk-files', () => ({ walkWorkspaceFiles: vi.fn(async () => []) }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { runMenuCommand } from '@/shell/menu-commands';
import { PickerModals } from '@/shell/PickerModals';
import { markDockLayoutRestored, openOrFocusPanelNow, setDockApi, showEditorGroupPanel } from '@/shell/dock/dock-api-ref';
import { withoutWindowActivation } from '@/shell/dock/main-window-focus';
import { registerEditorFocus, requestEditorFocus } from '@/panels/Editor/editor-focus-registry';
import { revealSymbol } from '@/panels/Editor/markdown-symbol-navigation';
import { EditorView } from '@codemirror/view';
import { trackPopoutDocuments } from '@/shell/dock/popout-documents';
import { __resetReconcilerForTest, pruneReconcilerSeenSessions, reconcileTerminalPanels } from '@/shell/dock/DockReconciler';
import { splitTerminalPanel } from '@/shell/dock/terminal-split';
import { panelIdFor } from '@/shell/dock/terminal-panel-id';
import { TERMINAL_PANEL_TYPE } from '@/panels/Terminal/constants';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { TerminalSession } from '@/stores/terminal.store';
import { showExplorer } from '@/panels/Explorer/explorer-commands';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { createScopedAppController } from '@/plugins/scoped-app';
import { useCommandHotkeys } from '@/plugins/command-palette/useCommandHotkeys';
import { useCommandPaletteHotkey } from '@/plugins/command-palette/useCommandPaletteHotkey';
import { useQuickOpenHotkey } from '@/plugins/quick-open/useQuickOpenHotkey';
import { useQuickOpenStore } from '@/plugins/quick-open/store';
import { useCommandPaletteStore } from '@/plugins/command-palette/store';
import { useOpenRecentStore } from '@/plugins/open-recent/store';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';
import { _resetLmApiForTest } from '@/lib/co-api';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { navigationStack, resetNavigationHistory } from '@/panels/Editor/navigation-history';
import { reopenClosedEditor } from '@/panels/Editor/reopen-closed-editor';
import { clearRecentlyClosedEditors, pushRecentlyClosedEditor } from '@/panels/Editor/recently-closed-editors';
import type { EditorFileDeps } from '@/panels/Editor/editor-file-actions';
import { MANAGE_WORKSPACE_TRUST_COMMAND_ID, useManageWorkspaceTrustStore } from '@/shell/workspace-trust/WorkspaceTrust';

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const focusWindow = vi.fn(async () => ({ ok: true, data: undefined }));
const disposers: { dispose(): void }[] = [];

/** 主窗(editor)+ 一个 popout 子窗(iframe 充当子窗 document,组里是 popped)。 */
function withPopout(): { api: DockviewApi; win: Window; popped: IDockviewPanel } {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const dock = new DockviewComponent(container, {
    createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
  });
  setDockApi(dock.api);
  markDockLayoutRestored(dock.api);
  dock.api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
  const popped = dock.api.addPanel({ id: 'popped', component: 'plugin', title: 'P', position: { direction: 'right' } });
  const frame = document.createElement('iframe');
  document.body.appendChild(frame);
  const win = frame.contentWindow!;
  disposers.push(trackPopoutDocuments(dock.api));
  act(() => {
    (popped.group as unknown as { model: { location: unknown } }).model.location = { type: 'popout', getWindow: () => win };
  });
  return { api: dock.api, win, popped };
}

function Harness() {
  useQuickOpenHotkey();
  useCommandPaletteHotkey();
  useCommandHotkeys(coApp.commands);
  return <PickerModals commands={coApp.commands} />;
}

const dialogIn = (doc: Document) => doc.querySelector('[role="dialog"]');
const menu = (id: string, fromPopout: boolean, viaKey = false) =>
  act(() => runMenuCommand(coApp.commands, { id, fromPopout, viaKey }));
const isMac = detectPlatform() === 'mac';
const mod = isMac ? { metaKey: true } : { ctrlKey: true };

beforeAll(() => bootCorePlugins());
afterAll(() => shutdownCorePlugins());

beforeEach(() => {
  focusWindow.mockClear();
  _resetLmApiForTest();
  vi.stubGlobal('api', { window: { focus: focusWindow, setMenuKeybindings: vi.fn(async () => ({ ok: true })) } });
  for (const store of [useQuickOpenStore, useCommandPaletteStore, useOpenRecentStore, useManageWorkspaceTrustStore]) store.getState().close();
});

afterEach(() => {
  cleanup();
  for (const d of disposers.splice(0)) d.dispose();
  setDockApi(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('1. 选择器画在触发它的窗口', () => {
  it.each([
    ['workbench.action.quickOpen', ''],
    ['workbench.action.gotoLine', ':'],
    ['workbench.action.showCommands', ''],
    ['workbench.action.openRecent', ''],
  ])('子窗获焦时经菜单执行 %s → 画在子窗,焦点在子窗的输入框,Esc 在子窗关闭', async (id, query) => {
    const { win } = withPopout();
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    render(<Harness />);
    menu(id, true);
    const dialog = await waitFor(() => {
      const d = dialogIn(win.document);
      expect(d).not.toBeNull();
      return d!;
    });
    expect(dialogIn(document)).toBeNull();
    await waitFor(() => expect(dialog.contains(win.document.activeElement)).toBe(true));
    expect((win.document.activeElement as HTMLInputElement).value).toBe(query);
    // 选择器画在子窗:不需要激活主窗
    expect(focusWindow).not.toHaveBeenCalled();
    fireEvent.keyDown(win.document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(dialogIn(win.document)).toBeNull());
  });

  it('主窗触发(fromPopout=false)→ 画在主窗', async () => {
    withPopout();
    render(<Harness />);
    menu('workbench.action.quickOpen', false);
    await waitFor(() => expect(dialogIn(document)).not.toBeNull());
  });

  it('热键:子窗里 ⌘P / ⇧⌘P / F1 / ⌃G 打开在子窗;同一窗口再按 ⌘P 保持打开', async () => {
    const { win } = withPopout();
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    render(<Harness />);
    const press = (init: KeyboardEventInit) => act(() => void fireEvent.keyDown(win.document.body, init));

    press({ key: 'p', ...mod });
    await waitFor(() => expect(dialogIn(win.document)).not.toBeNull());
    expect(useQuickOpenStore.getState().hostDocument).toBe(win.document);
    press({ key: 'p', ...mod });
    expect(useQuickOpenStore.getState()).toMatchObject({ isOpen: true, hostDocument: win.document });
    act(() => useQuickOpenStore.getState().close());
    await waitFor(() => expect(dialogIn(win.document)).toBeNull());

    press({ key: 'P', shiftKey: true, ...mod });
    await waitFor(() => expect(useCommandPaletteStore.getState().isOpen).toBe(true));
    expect(useCommandPaletteStore.getState().hostDocument).toBe(win.document);
    act(() => useCommandPaletteStore.getState().close());

    press({ key: 'F1' });
    await waitFor(() => expect(useCommandPaletteStore.getState().isOpen).toBe(true));
    expect(useCommandPaletteStore.getState().hostDocument).toBe(win.document);
    act(() => useCommandPaletteStore.getState().close());

    press({ key: 'g', ctrlKey: true });
    await waitFor(() => expect(useQuickOpenStore.getState().isOpen).toBe(true));
    expect(useQuickOpenStore.getState().query).toBe(':');
    expect(useQuickOpenStore.getState().hostDocument).toBe(win.document);
    expect(dialogIn(document)).toBeNull();
  });

  it.runIf(isMac)('热键:子窗里 ⌃R(mac)打开最近在子窗', async () => {
    const { win } = withPopout();
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    render(<Harness />);
    act(() => void fireEvent.keyDown(win.document.body, { key: 'r', ctrlKey: true }));
    await waitFor(() => expect(dialogIn(win.document)).not.toBeNull());
    expect(useOpenRecentStore.getState().hostDocument).toBe(win.document);
  });

  it('已在主窗开着,在子窗按 ⌘P → 移到子窗(不关闭)', async () => {
    const { win } = withPopout();
    render(<Harness />);
    menu('workbench.action.quickOpen', false);
    await waitFor(() => expect(dialogIn(document)).not.toBeNull());
    act(() => void fireEvent.keyDown(win.document.body, { key: 'p', ...mod }));
    await waitFor(() => expect(dialogIn(win.document)).not.toBeNull());
    expect(dialogIn(document)).toBeNull();
    expect(useQuickOpenStore.getState().isOpen).toBe(true);
  });

  // 第 168 轮 B 组审计:此前对话框固定挂在主窗,焦点留在子窗
  it('子窗获焦时执行「管理工作区信任」→ 对话框画在子窗(焦点在其中);「信任」的原生对话框挂在该子窗;Esc 在子窗关闭', async () => {
    const { win } = withPopout();
    win.name = 'popout-trust';
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    const requestTrust = vi.fn(async (_input?: unknown) => ({ ok: true, data: false }));
    const trustInfo = { root: '/w', trusted: false, trustedBy: [], canUntrust: false, folders: [], persistBlocked: false };
    vi.stubGlobal('api', {
      window: { focus: focusWindow, setMenuKeybindings: vi.fn(async () => ({ ok: true })) },
      workspaceTrust: { getInfo: vi.fn(async () => ({ ok: true, data: trustInfo })), requestTrust, removeFolder: vi.fn() },
    });
    _resetLmApiForTest();
    render(<Harness />);
    await act(async () => {
      await coApp.commands.execute(MANAGE_WORKSPACE_TRUST_COMMAND_ID);
    });
    const dialog = await waitFor(() => {
      const d = dialogIn(win.document);
      expect(d).not.toBeNull();
      return d!;
    });
    expect(dialogIn(document)).toBeNull();
    expect(dialog.contains(win.document.activeElement)).toBe(true);
    expect(focusWindow).not.toHaveBeenCalled();
    const trust = await waitFor(() => {
      const b = [...dialog.querySelectorAll('button')].find((x) => x.textContent === '信任');
      expect(b).toBeDefined();
      return b!;
    });
    fireEvent.click(trust);
    await waitFor(() => expect(requestTrust).toHaveBeenCalledWith({ popoutName: 'popout-trust' }));
    fireEvent.keyDown(win.document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(dialogIn(win.document)).toBeNull());
  });

  it('选择器所在子窗关闭 → 选择器关闭(不退回主窗)', async () => {
    const { win, popped } = withPopout();
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    render(<Harness />);
    menu('workbench.action.showCommands', true);
    await waitFor(() => expect(dialogIn(win.document)).not.toBeNull());
    act(() => {
      (popped.group as unknown as { model: { location: unknown } }).model.location = { type: 'grid' };
    });
    await waitFor(() => expect(useCommandPaletteStore.getState().isOpen).toBe(false));
    expect(dialogIn(document)).toBeNull();
  });
});

describe('2. 在主窗打开面板 / 视图而焦点在子窗 → 激活主窗', () => {
  it('新建的面板落在主窗(⌘, / ⇧⌘F / 显示输出…)→ 请求激活主窗;主窗本就获焦 → 不请求', () => {
    const { api, win } = withPopout();
    const hasFocus = vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    openOrFocusPanelNow(api, 'settings', 'settings', 'Settings');
    expect(api.getPanel('settings')!.api.location.type).not.toBe('popout');
    expect(focusWindow).toHaveBeenCalledTimes(1);

    hasFocus.mockReturnValue(false);
    openOrFocusPanelNow(api, 'search', 'search', 'Search');
    expect(focusWindow).toHaveBeenCalledTimes(1);
  });

  it('已存在于主窗的面板被重新显示 → 激活主窗;面板在子窗 → 不激活主窗(聚焦子窗)', () => {
    const { api, win } = withPopout();
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    const focusPopout = vi.spyOn(win, 'focus').mockImplementation(() => undefined);
    openOrFocusPanelNow(api, 'editor', 'editor', 'Editor');
    expect(focusWindow).toHaveBeenCalledTimes(1);
    openOrFocusPanelNow(api, 'popped', 'plugin', 'P');
    expect(focusWindow).toHaveBeenCalledTimes(1);
    expect(focusPopout).toHaveBeenCalled();
  });

  it('子窗「⋯」菜单在子窗组里新建 → 不激活主窗', () => {
    const { api, win, popped } = withPopout();
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    openOrFocusPanelNow(api, 'output', 'output', 'Output', undefined, { referenceGroup: popped.group, direction: 'within' });
    expect(api.getPanel('output')!.api.location.type).toBe('popout');
    expect(focusWindow).not.toHaveBeenCalled();
  });

  it('用户新建的终端落在主窗 → 激活主窗', () => {
    const { api, win } = withPopout();
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    reconcileTerminalPanels(api, {
      previousSessions: [],
      nextSessions: [{ id: 's1', title: 'zsh', originHint: 'user', createdAt: 1, status: 'running' } as never],
    } as never);
    expect(focusWindow).toHaveBeenCalledTimes(1);
  });

  it('agent 新建的终端(不抢焦点)→ 不激活主窗', () => {
    const { api, win } = withPopout();
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    reconcileTerminalPanels(api, {
      previousSessions: [],
      nextSessions: [{ id: 's2', title: 'zsh', originHint: 'agent', createdAt: 1, status: 'running' } as never],
    } as never);
    expect(focusWindow).not.toHaveBeenCalled();
  });

  it('显示资源管理器(侧栏在主窗)→ 激活主窗', () => {
    const { win } = withPopout();
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    showExplorer();
    expect(focusWindow).toHaveBeenCalledTimes(1);
  });

  it('选择器画在主窗而焦点在子窗 → 激活主窗', async () => {
    const { win } = withPopout();
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    render(<Harness />);
    menu('workbench.action.quickOpen', false);
    await waitFor(() => expect(dialogIn(document)).not.toBeNull());
    expect(focusWindow).toHaveBeenCalledTimes(1);
  });
});

// 第 125 轮 B 组审计:renderer 的 window.focus() 不激活原生窗口(Electron 45),子窗里的目标拿到 DOM 焦点而系统焦点留在主窗,
// 接着按的键落进主窗。VSCode editorPart.activateGroup → hostService.moveTop / editorGroupView hostService.focus 都经主进程。
describe('3. 把焦点交给 popout 子窗里的目标 → 经 window:focus 激活该子窗', () => {
  /** 主窗获焦、子窗未获焦(用户在主窗操作)。 */
  function mainFocused(win: Window): void {
    win.name = 'popout-1';
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(false);
  }

  it('重新显示已在子窗里的面板(⌘, / 显示输出…)→ 激活该子窗', () => {
    const { api, win } = withPopout();
    mainFocused(win);
    openOrFocusPanelNow(api, 'popped', 'plugin', 'P');
    expect(focusWindow).toHaveBeenCalledTimes(1);
    expect(focusWindow).toHaveBeenCalledWith({ popoutName: 'popout-1' });
  });

  it('子窗已获焦 / 本应用没有任何窗口获焦(用户在别的应用里)→ 不请求', () => {
    const { api, win } = withPopout();
    win.name = 'popout-1';
    const mainHas = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const popoutHas = vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    openOrFocusPanelNow(api, 'popped', 'plugin', 'P');
    popoutHas.mockReturnValue(false);
    mainHas.mockReturnValue(false);
    openOrFocusPanelNow(api, 'popped', 'plugin', 'P');
    expect(focusWindow).not.toHaveBeenCalled();
  });

  it('打开文件把焦点交给子窗里的编辑器组(双击资源管理器 / Quick Open …)→ 聚焦编辑器并激活子窗;只显示不聚焦(单击预览)→ 不激活', async () => {
    const { win, popped } = withPopout();
    mainFocused(win);
    const root = win.document.createElement('div');
    root.setAttribute('data-editor-panel-root', '');
    root.setAttribute('data-editor-group-id', 'g-popout');
    win.document.body.appendChild(root);
    showEditorGroupPanel(popped);
    expect(focusWindow).not.toHaveBeenCalled();

    const focus = vi.fn();
    const off = registerEditorFocus('/a.md', focus, 'g-popout');
    requestEditorFocus('/a.md', 'g-popout');
    await waitFor(() => expect(focus).toHaveBeenCalledTimes(1));
    expect(focusWindow).toHaveBeenCalledWith({ popoutName: 'popout-1' });
    off();
  });

  it('大纲双击 / Enter 定位到子窗里编辑器的标题(focus)→ 激活子窗;只定位不聚焦 → 不激活', async () => {
    const { win } = withPopout();
    mainFocused(win);
    const view = new EditorView({ doc: '# A\n\n## B\n', parent: win.document.body });
    const target = { kind: 'codemirror' as const, view, groupId: 'g-popout', tabId: '/a.md', filePath: '/a.md', content: '' };
    const symbol = { name: 'B', level: 2, line: 3, endLine: 3, ordinal: 1 } as never;
    const outline = { select: 'start', reveal: 'nearTopIfOutside', outline: { roots: [symbol], flat: [symbol] } } as const;
    expect(await revealSymbol(target, symbol, { focus: false, record: false, ...outline })).toBe(true);
    expect(focusWindow).not.toHaveBeenCalled();
    expect(await revealSymbol(target, symbol, { focus: true, record: false, ...outline })).toBe(true);
    expect(focusWindow).toHaveBeenCalledWith({ popoutName: 'popout-1' });
    view.destroy();
  });
});

// 第 126 轮 A1 复审:插件 setTimeout 里 app.output.show(),输出面板在子窗 → 主窗正在打字时子窗被顶到前台。VSCode 扩展调用不切
// 原生窗口(hostService.focus / moveTop 只在用户发起的编辑器组激活路径);Continuo 约定插件 / agent 不抢窗口。
describe('4. 程序来源(插件)显示面板 → 照常显示,不激活窗口', () => {
  /** 输出面板在子窗;主窗获焦。 */
  function outputInPopout(): { api: DockviewApi; win: Window } {
    const { api, win, popped } = withPopout();
    api.addPanel({ id: 'output', component: 'output', title: 'Output', position: { referenceGroup: popped.group, direction: 'within' } });
    win.name = 'popout-1';
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(win.document, 'hasFocus').mockReturnValue(false);
    vi.spyOn(win, 'focus').mockImplementation(() => undefined);
    return { api, win };
  }
  const plugin = () => createScopedAppController(coApp, 'com.e2e.show', null, 'tok', [], 'Show').app;

  it('插件 app.output.show() → 输出面板成为活动面板,不激活子窗;用户「显示输出」命令 → 激活子窗', async () => {
    const { api } = outputInPopout();
    api.getPanel('popped')!.api.setActive();
    plugin().output.show();
    await waitFor(() => expect(api.activePanel?.id).toBe('output'));
    expect(focusWindow).not.toHaveBeenCalled();

    api.getPanel('popped')!.api.setActive();
    await coApp.commands.execute('workbench.view.output');
    expect(focusWindow).toHaveBeenCalledWith({ popoutName: 'popout-1' });
  });

  it('插件 commands.execute / commands.get(..).fn() 执行「显示输出」、app.dock.openPanel(面板在子窗)→ 不激活子窗', async () => {
    const { api, popped } = (() => {
      const r = outputInPopout();
      return { api: r.api, popped: r.api.getPanel('popped')! };
    })();
    const app = plugin();
    await app.commands.execute('workbench.view.output');
    popped.api.setActive();
    await app.commands.get('workbench.view.output')!.fn();
    expect(api.activePanel?.id).toBe('output');
    const reg = app.panels.register({ type: 'com.e2e.show.panel', title: 'Pp', factory: () => null });
    api.addPanel({ id: 'com.e2e.show.panel', component: 'com.e2e.show.panel', title: 'Pp', position: { referenceGroup: popped.group, direction: 'within' } });
    popped.api.setActive();
    app.dock.openPanel('com.e2e.show.panel');
    expect(api.activePanel?.id).toBe('com.e2e.show.panel');
    expect(focusWindow).not.toHaveBeenCalled();
    reg.dispose();
  });

  it('插件在布局恢复前 show(排队)→ 恢复后执行时同样不激活;子窗获焦时显示主窗里的输出面板 → 不激活主窗', async () => {
    const { api, win } = outputInPopout();
    setDockApi(api, { layoutPending: true });
    plugin().output.show();
    markDockLayoutRestored(api);
    await waitFor(() => expect(api.activePanel?.id).toBe('output'));
    expect(focusWindow).not.toHaveBeenCalled();

    // 输出面板移回主窗、焦点在子窗:插件 show 不把主窗拉到前台(用户命令照旧激活主窗,见第 2 条)
    api.getPanel('output')!.api.moveTo({ group: api.getPanel('editor')!.group, position: 'center' });
    vi.mocked(document.hasFocus).mockReturnValue(false);
    vi.mocked(win.document.hasFocus).mockReturnValue(true);
    plugin().output.show();
    await Promise.resolve();
    expect(focusWindow).not.toHaveBeenCalled();
    await coApp.commands.execute('workbench.view.output');
    expect(focusWindow).toHaveBeenCalledTimes(1);
    expect(focusWindow).toHaveBeenCalledWith();
  });

  // VSCode 扩展 showTextDocument / 执行打开编辑器的命令 → openEditor → editorPart.activateGroup → hostService.moveTop(编辑器组所在
  // 窗口,只移到最上层、系统焦点窗口不变);视图(outputChannel.show / openView)不动窗口(上面几条)。
  it('程序来源聚焦另一窗口里的编辑器(插件打开文件)→ 编辑器照常聚焦,其窗口只移到最上层(moveTop),不激活;两个方向都是', async () => {
    const { win } = withPopout();
    win.name = 'popout-1';
    const mainHas = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const popoutHas = vi.spyOn(win.document, 'hasFocus').mockReturnValue(false);
    const root = (doc: Document, groupId: string) => {
      const el = doc.createElement('div');
      el.setAttribute('data-editor-panel-root', '');
      el.setAttribute('data-editor-group-id', groupId);
      doc.body.appendChild(el);
    };
    root(win.document, 'g-popout');
    root(document, 'g-main');

    // 主窗获焦,插件打开的文件落进子窗组 → 子窗 moveTop
    const popoutFocus = vi.fn();
    const offPopout = registerEditorFocus('/a.ts', popoutFocus, 'g-popout');
    withoutWindowActivation(() => requestEditorFocus('/a.ts', 'g-popout'));
    await waitFor(() => expect(popoutFocus).toHaveBeenCalledTimes(1));
    expect(focusWindow).toHaveBeenCalledTimes(1);
    expect(focusWindow).toHaveBeenCalledWith({ popoutName: 'popout-1', mode: 'moveTop' });

    // 子窗获焦,落进主窗组 → 主窗 moveTop
    mainHas.mockReturnValue(false);
    popoutHas.mockReturnValue(true);
    const mainFocus = vi.fn();
    const offMain = registerEditorFocus('/b.ts', mainFocus, 'g-main');
    withoutWindowActivation(() => requestEditorFocus('/b.ts', 'g-main'));
    await waitFor(() => expect(mainFocus).toHaveBeenCalledTimes(1));
    expect(focusWindow).toHaveBeenCalledTimes(2);
    expect(focusWindow).toHaveBeenLastCalledWith({ mode: 'moveTop' });

    // 目标窗口本就获焦 → 不请求
    withoutWindowActivation(() => requestEditorFocus('/a.ts', 'g-popout'));
    await waitFor(() => expect(popoutFocus).toHaveBeenCalledTimes(2));
    expect(focusWindow).toHaveBeenCalledTimes(2);
    offPopout();
    offMain();
  });

  // 第 127 轮 A1 复审:withoutWindowActivation 只覆盖同步段 —— 插件执行的异步宿主命令(后退 / 重新打开已关闭的编辑器)在 await
  // 之后聚焦编辑器时已不在程序来源里,按用户来源激活了编辑器所在的子窗(用户在主窗打的字落进子窗)。入口同步段记下焦点意图。
  describe('插件执行的异步宿主命令:await 之后聚焦另一窗口里的编辑器 → 只移到最上层;用户执行 → 激活', () => {
    const [A, B, C] = ['/w/a.ts', '/w/b.ts', '/w/c.ts'] as const;
    const at = { line: 1, column: 1, startLine: 1 };
    const userActivated = { popoutName: 'popout-1' };
    const pluginRaised = { popoutName: 'popout-1', mode: 'moveTop' };

    /** 主窗(获焦)的编辑器组 editor 开着 A;子窗的编辑器组 g-popout 开着 B(CodeMirror 视图挂在子窗)。 */
    function editorsInBothWindows(): { view: EditorView; offs: (() => void)[] } {
      const { win } = withPopout();
      // jsdom 没有(CodeMirror 量坐标)
      Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
      win.name = 'popout-1';
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      vi.spyOn(win.document, 'hasFocus').mockReturnValue(false);
      const root = win.document.createElement('div');
      root.setAttribute('data-editor-panel-root', '');
      root.setAttribute('data-editor-group-id', 'g-popout');
      win.document.body.appendChild(root);
      useEditorStore.setState({
        tabs: [createTab(A, 'a\n'), createTab(B, 'b\n')],
        groups: [
          { id: 'editor', tabIds: [A], activeTabId: A },
          { id: 'g-popout', tabIds: [B], activeTabId: B },
        ],
        activeGroupId: 'editor',
        activeTabId: A,
        viewRefs: new Map(),
      });
      const view = new EditorView({ doc: 'b\n', parent: root });
      useEditorStore.getState().registerView(B, view, 'g-popout');
      return { view, offs: [() => useEditorStore.getState().unregisterView(B, view), () => view.destroy()] };
    }

    /** 栈:子窗的 B → 主窗的 A(当前);主窗活动。 */
    function historyFromPopoutToMain(): void {
      useEditorStore.getState().setActiveGroup('editor');
      resetNavigationHistory();
      navigationStack().notify({ groupId: 'g-popout', path: B, selection: at });
      navigationStack().notify({ groupId: 'editor', path: A, selection: at });
    }

    afterEach(() => {
      resetNavigationHistory();
      clearRecentlyClosedEditors();
    });

    it('插件 commands.execute 后退(上一位置在子窗编辑器)→ 编辑器聚焦,子窗只 moveTop 不激活;用户执行同一命令 → 激活子窗', async () => {
      const { offs } = editorsInBothWindows();
      const focusB = vi.fn();
      offs.push(registerEditorFocus(B, focusB, 'g-popout'));
      historyFromPopoutToMain();
      await plugin().commands.execute('workbench.action.navigateBack');
      await waitFor(() => expect(focusB).toHaveBeenCalledTimes(1));
      expect(useEditorStore.getState().activeGroupId).toBe('g-popout');
      expect(focusWindow).toHaveBeenCalledWith(pluginRaised);
      expect(focusWindow).not.toHaveBeenCalledWith(userActivated);

      focusWindow.mockClear();
      historyFromPopoutToMain();
      await coApp.commands.execute('workbench.action.navigateBack');
      await waitFor(() => expect(focusB).toHaveBeenCalledTimes(2));
      expect(focusWindow).toHaveBeenCalledWith(userActivated);
      for (const off of offs) off();
    });

    it('插件执行重新打开已关闭的编辑器(读盘后落回子窗的原组)→ 子窗只 moveTop 不激活;用户执行 → 激活子窗', async () => {
      const { offs } = editorsInBothWindows();
      const focusC = vi.fn();
      offs.push(registerEditorFocus(C, focusC, 'g-popout'));
      const disk = {
        fs: { readFile: vi.fn(async () => ({ ok: true as const, data: 'c\n' })), writeFile: vi.fn() },
      } as unknown as EditorFileDeps;
      const closedInPopout = () => {
        useEditorStore.getState().setActiveGroup('editor');
        pushRecentlyClosedEditor({ path: C, groupId: 'g-popout', index: 1, viewState: undefined });
      };

      closedInPopout();
      // scoped-app 执行宿主命令即 withoutWindowActivation(() => spec.fn())
      expect(await withoutWindowActivation(() => reopenClosedEditor(disk))).toBe(true);
      await waitFor(() => expect(focusC).toHaveBeenCalledTimes(1));
      expect(focusWindow).toHaveBeenCalledWith(pluginRaised);
      expect(focusWindow).not.toHaveBeenCalledWith(userActivated);

      focusWindow.mockClear();
      useEditorStore.getState().closeTab(C, 'g-popout');
      clearRecentlyClosedEditors();
      closedInPopout();
      expect(await reopenClosedEditor(disk)).toBe(true);
      await waitFor(() => expect(focusC).toHaveBeenCalledTimes(2));
      expect(focusWindow).toHaveBeenCalledWith(userActivated);
      for (const off of offs) off();
    });
  });

  // 第 141 轮 A1:插件执行「新建终端」等,create 应答与会话推送都在 await 之后,新终端加入时已不在 withoutWindowActivation 里,
  // 按用户来源激活了主窗(主窗最小化时还原并抢焦点)。来源在命令入口同步段记下,随创建带到 DockReconciler。
  // VSCode 扩展 createTerminal / terminal.show 不调 hostService.focus。
  describe('插件执行的终端命令:新终端在主窗照常加入并获焦,不激活主窗;用户执行 → 激活主窗', () => {
    beforeEach(() => __resetReconcilerForTest());
    afterEach(() => __resetReconcilerForTest());
    /** 第 n 个新终端的会话 id(与本文件其它用例的 id 不重:reconciler 只为首次出现的会话兜底聚焦)。 */
    const idOf = (n: number) => `pt${n}`;

    /** 子窗获焦;第 n 次 create 应答 idOf(n),会话推送早于(push-first)/ 晚于(reply-first)应答到达。 */
    function terminalsFromPopout(order: 'push-first' | 'reply-first'): { api: DockviewApi } {
      const { api, win } = withPopout();
      vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
      useWorkspaceStore.setState({ root: '/w', rootRestored: true });
      let sessions: TerminalSession[] = [];
      let created = 0;
      const push = (id: string, createdAt: number) => {
        const next = [...sessions, { id, title: 'zsh', cwd: '/w', originHint: 'user', createdAt, exitCode: null, ownerWindowId: 1 } as TerminalSession];
        reconcileTerminalPanels(api, { previousSessions: sessions, nextSessions: next });
        sessions = next;
      };
      const create = vi.fn(async () => {
        created += 1;
        const n = created;
        if (order === 'push-first') push(idOf(n), n);
        else setTimeout(() => push(idOf(n), n), 0);
        return { ok: true, data: { id: idOf(n) } };
      });
      vi.stubGlobal('api', {
        window: { focus: focusWindow, setMenuKeybindings: vi.fn(async () => ({ ok: true })) },
        terminal: { create, cwd: vi.fn(async () => ({ ok: true, data: { cwd: '/w' } })) },
      });
      _resetLmApiForTest();
      return { api };
    }
    /** 第 n 个新终端加入主窗并成为活动面板。 */
    const activeTerminal = async (api: DockviewApi, n: number) => {
      await waitFor(() => expect(api.activePanel?.id).toBe(panelIdFor(idOf(n))));
      expect(api.activePanel!.api.location.type).not.toBe('popout');
    };

    it.each(['push-first', 'reply-first'] as const)('插件 commands.execute 新建终端(%s)→ 新终端获焦,不激活主窗;用户执行 → 激活', async (order) => {
      const { api } = terminalsFromPopout(order);
      await plugin().commands.execute('terminal.new');
      await activeTerminal(api, 1);
      expect(focusWindow).not.toHaveBeenCalled();

      await coApp.commands.execute('terminal.new');
      await activeTerminal(api, 2);
      expect(focusWindow).toHaveBeenCalledTimes(1);
      expect(focusWindow).toHaveBeenCalledWith();
    });

    it('插件拆分主窗里的终端(读父终端目录的 await 之后才新建)→ 新终端获焦,不激活主窗;用户拆分 → 激活', async () => {
      const { api } = terminalsFromPopout('push-first');
      api.addPanel({ id: 'terminal-p', component: TERMINAL_PANEL_TYPE, title: 'zsh', params: { sessionId: 'p' }, position: { referencePanel: 'editor', direction: 'within' } });
      await withoutWindowActivation(() => splitTerminalPanel('terminal-p'));
      await activeTerminal(api, 1);
      expect(focusWindow).not.toHaveBeenCalled();

      await splitTerminalPanel('terminal-p');
      await activeTerminal(api, 2);
      expect(focusWindow).toHaveBeenCalledTimes(1);
    });
  });

  // 第 142 轮 A2:插件并发新建多个终端(Promise.all 两次 commands.execute('terminal.new') / 并发「运行所选文本」)。登记此前只有一个
  // 槽位,后一次登记覆盖前一次:推送先到时第 2 个推送无登记可认领、应答先到时第 1 个应答见槽位已换成别的登记而丢掉自己的 id → 其中
  // 一个终端按用户来源激活主窗。VSCode 扩展 createTerminal 任何并发都不激活。
  describe('插件并发新建多个终端:推送 / 应答任意先后,都不激活主窗', () => {
    beforeEach(() => __resetReconcilerForTest());
    afterEach(() => __resetReconcilerForTest());
    const idOf = (n: number) => `pc${n}`;

    /**
     * 子窗获焦;create 的应答与会话推送由用例按步骤放行:`P<n>` 推送第 n 个会话,`R<n>` 第 n 个 create 成功应答,`F<n>` 第 n 个
     * create 失败(取消,静默;第 n 个会话已推送过时先推送删除它的快照,同 main 回滚)。每步之后让出事件循环,应答后的落定先跑完。
     */
    function controlledCreates() {
      const { api, win } = withPopout();
      vi.spyOn(win.document, 'hasFocus').mockReturnValue(true);
      useWorkspaceStore.setState({ root: '/w', rootRestored: true });
      let sessions: TerminalSession[] = [];
      const replies: ((r: unknown) => void)[] = [];
      const create = vi.fn(() => new Promise((resolve) => replies.push(resolve)));
      vi.stubGlobal('api', {
        window: { focus: focusWindow, setMenuKeybindings: vi.fn(async () => ({ ok: true })) },
        terminal: { create },
      });
      _resetLmApiForTest();
      /** 权威快照到达:同 TerminalSessionsSync,先剪除记录再 reconcile。 */
      const snapshot = (next: TerminalSession[]) => {
        act(() => {
          pruneReconcilerSeenSessions(next, []);
          reconcileTerminalPanels(api, { previousSessions: sessions, nextSessions: next });
        });
        sessions = next;
      };
      const step = async (s: string) => {
        const n = Number(s.slice(1));
        if (s[0] === 'P') {
          snapshot([...sessions, { id: idOf(n), title: 'zsh', cwd: '/w', originHint: 'user', createdAt: n, exitCode: null, ownerWindowId: 1 } as TerminalSession]);
        } else {
          // 已推送后失败(PTY 启动失败回滚 / 创建期间 tab 被关):main 先删会话并推送快照,再回失败应答
          if (s[0] === 'F' && sessions.some((x) => x.id === idOf(n))) snapshot(sessions.filter((x) => x.id !== idOf(n)));
          replies[n - 1]!(s[0] === 'R' ? { ok: true, data: { id: idOf(n) } } : { ok: false, code: 'TERMINAL_CREATE_CANCELLED' });
        }
        await act(() => new Promise((r) => setTimeout(r, 0)));
      };
      /** 并发发起 count 次新建(第三方插件 / 用户),等它们都调到 create;返回全部完成的 promise(包一层,免得 await 时被展开)。 */
      const start = async (count: number, from: 'plugin' | 'user' = 'plugin') => {
        const before = create.mock.calls.length;
        const execute = from === 'plugin' ? plugin().commands.execute : coApp.commands.execute.bind(coApp.commands);
        const all = Promise.all(Array.from({ length: count }, () => execute('terminal.new')));
        await waitFor(() => expect(create).toHaveBeenCalledTimes(before + count));
        return { all };
      };
      /** 并发发起 count 次新建,按步骤放行。 */
      const run = async (count: number, steps: readonly string[], from: 'plugin' | 'user' = 'plugin') => {
        const { all } = await start(count, from);
        for (const s of steps) await step(s);
        await all;
      };
      const panelCount = () => api.panels.filter((p) => p.id.startsWith(panelIdFor('pc'))).length;
      return { start, step, run, panelCount };
    }

    const permutations = (xs: readonly string[]): string[][] =>
      xs.length <= 1 ? [[...xs]] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest]));

    it.each(permutations(['P1', 'P2', 'R1', 'R2']).map((p) => [p.join(' ')]))('×2,%s → 两个终端都加入主窗,不激活主窗', async (order) => {
      const { run, panelCount } = controlledCreates();
      await run(2, order.split(' '));
      expect(panelCount()).toBe(2);
      expect(focusWindow).not.toHaveBeenCalled();
    });

    it.each([
      ['推送先到', 'P1 P2 P3 R1 R2 R3'],
      ['应答先到', 'R1 R2 R3 P1 P2 P3'],
      ['交错', 'P2 R1 P3 R3 P1 R2'],
      ['逆序', 'P3 R3 P2 R2 P1 R1'],
    ])('×3,%s(%s)→ 不激活主窗', async (_label, order) => {
      const { run, panelCount } = controlledCreates();
      await run(3, order.split(' '));
      expect(panelCount()).toBe(3);
      expect(focusWindow).not.toHaveBeenCalled();
    });

    it.each(permutations(['F1', 'P2', 'R2']).map((p) => [p.join(' ')]))('一个失败一个成功(%s)→ 成功的不激活;不留残余登记:之后用户新建照旧激活', async (order) => {
      const { run, panelCount } = controlledCreates();
      await run(2, order.split(' '));
      expect(panelCount()).toBe(1);
      expect(focusWindow).not.toHaveBeenCalled();

      await run(1, ['P3', 'R3'], 'user');
      expect(focusWindow).toHaveBeenCalledTimes(1);
    });

    // 第 143 轮 A1:推送之后才失败(main 先登记并推送、再启动 PTY;启动失败回滚 / 创建期间 tab 被关)的失败应答不带 id,先行认领此前
    // 留在集合里 → 另一个插件新建未落定期间后到的终端认领不到而激活主窗。main 删除会话后的快照撤销该认领。
    const pushThenFail = (orders: string[][]) => orders.filter((p) => p.indexOf('P1') < p.indexOf('F1')).map((p) => [p.join(' ')]);

    it.each(pushThenFail(permutations(['P1', 'F1', 'P2', 'R2'])))('一个推送后失败一个成功(%s)→ 成功的不激活;之后用户新建照旧激活', async (order) => {
      const { run, panelCount } = controlledCreates();
      await run(2, order.split(' '));
      expect(panelCount()).toBe(1);
      expect(focusWindow).not.toHaveBeenCalled();

      await run(1, ['P3', 'R3'], 'user');
      expect(focusWindow).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['P1 P2 P3 F2 R1 R3'],
      ['P2 F2 P1 P3 R3 R1'],
      ['P1 F1 P2 R2 P3 R3'],
      ['P3 P1 F1 R3 P2 R2'],
      ['P1 P2 F1 F2 P3 R3'],
    ])('×3,其一或其二推送后失败(%s)→ 成功的不激活;之后用户新建照旧激活', async (order) => {
      const { run, panelCount } = controlledCreates();
      const steps = order.split(' ');
      await run(3, steps);
      expect(panelCount()).toBe(steps.filter((s) => s[0] === 'R').length);
      expect(focusWindow).not.toHaveBeenCalled();

      await run(1, ['P4', 'R4'], 'user');
      expect(focusWindow).toHaveBeenCalledTimes(1);
    });

    it('用户并发新建两个 → 激活主窗(两次都按用户来源)', async () => {
      const { run } = controlledCreates();
      await run(2, ['P1', 'R2', 'P2', 'R1'], 'user');
      expect(focusWindow).toHaveBeenCalledTimes(2);
    });

    it('插件新建进行中用户终端先到(已知局限:被当作插件的)→ 插件新建失败后登记清空,之后用户新建照旧激活', async () => {
      const { start, step, run } = controlledCreates();
      const pluginCreate = await start(1);
      await run(1, ['P2', 'R2'], 'user');
      await step('F1');
      await pluginCreate.all;
      focusWindow.mockClear();

      await run(1, ['P3', 'R3'], 'user');
      expect(focusWindow).toHaveBeenCalledTimes(1);
    });
  });
});
