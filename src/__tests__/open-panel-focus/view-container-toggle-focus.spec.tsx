// @vitest-environment jsdom
// BDD:「显示资源管理器」⇧⌘E /「运行和调试」⇧⌘D 在该视图已显示且焦点在它里面时再按 → 焦点回活动编辑器组
//(VSCode viewsService registerOpenViewContainerAction:侧栏视图容器可见且侧栏有焦点 → editorGroupService.activeGroup.focus(),
// 否则打开并聚焦视图;连按在视图与编辑器间切换)。见同目录 README 第 4 条。
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act } from '@testing-library/react';
import { DockviewComponent, type DockviewApi } from 'dockview-react';
import { markDockLayoutRestored, setDockApi } from '@/shell/dock/dock-api-ref';
import { dockCommandSpecs } from '@/shell/dock/dock-panel-actions';
import { explorerCommandSpecs, SHOW_EXPLORER_COMMAND } from '@/panels/Explorer/explorer-commands';
import { coApp } from '@/plugins/co-app';
import { PanelRegistry } from '@/plugins/registries/PanelRegistry';
import { useLayoutUiStore } from '@/stores/layout-ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useEditorStore } from '@/stores/editor.store';
import { requestExplorer } from '@/panels/Explorer/explorer-requests';
import { noteSidebarFocus } from '@/shell/focus-parts';
import { focusEditorGroup } from '@/panels/Editor/editor-groups-actions';
import { toggleTerminal } from '@/shell/dock/toggle-terminal';
import { runInCommandDocument } from '@/shell/dock/popout-documents';
import { registerConflictDiffMineView } from '@/panels/Editor/conflict-diff-mine-view';
import type { EditorView } from '@codemirror/view';
import { createDock as createFixtureDock, openFakePopout } from '../dock-terminal-vscode-focus/dock-fixtures';

vi.mock('@/notifications/notify', () => ({ notify: { error: vi.fn() } }));
vi.mock('@/panels/Explorer/explorer-requests', () => ({ requestExplorer: vi.fn() }));
// 编辑器区面板 = 设置页;终端 / 调试是视图(真实判定按内置插件的注册所有者,本测试不启动内置插件)
vi.mock('@/panels/Welcome/startup-editor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/panels/Welcome/startup-editor')>()),
  isEditorAreaPanelType: (type: string) => type === 'settings' || type === 'conflict-diff',
}));

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** 面板内容替身:编辑器组(空组根)、调试 / 设置(按钮)、终端(输入区)。 */
function contentFor(name: string): HTMLElement {
  const el = document.createElement('div');
  if (name === 'editor') {
    const root = document.createElement('div');
    root.tabIndex = -1;
    root.setAttribute('data-editor-panel-root', '');
    el.appendChild(root);
  } else if (name === 'terminal') {
    el.appendChild(document.createElement('textarea'));
  } else {
    el.appendChild(document.createElement('button'));
  }
  return el;
}

function createDock(): DockviewApi {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const dock = new DockviewComponent(container, {
    createComponent: (o) => ({ element: contentFor(o.name), init: () => {} }),
  });
  setDockApi(dock.api);
  markDockLayoutRestored(dock.api);
  return dock.api;
}

/** 侧栏(资源管理器树 + 大纲分区)替身。 */
function sidebar(): { tree: HTMLElement; outline: HTMLElement } {
  const aside = document.createElement('aside');
  aside.setAttribute('data-workbench-part', 'sidebar');
  const tree = aside.appendChild(document.createElement('button'));
  const outline = aside.appendChild(document.createElement('button'));
  document.body.appendChild(aside);
  return { tree, outline };
}

const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
const editorRoot = (api: DockviewApi) =>
  api.getPanel('editor')!.view.content.element.querySelector('[data-editor-panel-root]');
const runCommand = (id: string) => {
  const spec = [...explorerCommandSpecs('mac'), ...dockCommandSpecs()].find((s) => s.id === id)!;
  void spec.fn();
};

beforeEach(() => {
  (coApp as { panels: PanelRegistry }).panels = new PanelRegistry();
  coApp.panels.register({ type: 'debug', title: 'Run and Debug', factory: () => null });
  coApp.panels.register({ type: 'terminal', title: 'Terminal', multiInstance: true, factory: () => null });
  coApp.panels.register({ type: 'settings', title: 'Settings', editorArea: true, factory: () => null });
  useLayoutUiStore.setState({ sidebarOpen: true });
  useWorkspaceStore.setState({ root: '/ws' });
  useEditorStore.setState({ activeGroupId: 'editor' });
  vi.mocked(requestExplorer).mockClear();
});
afterEach(() => {
  setDockApi(null);
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('显示资源管理器(⇧⌘E)', () => {
  it('焦点在资源管理器树里 → 焦点回活动编辑器组,侧栏不收起、不再请求聚焦树', async () => {
    const api = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const { tree } = sidebar();
    tree.focus();
    runCommand(SHOW_EXPLORER_COMMAND.id);
    await flush();
    expect(document.activeElement).toBe(editorRoot(api));
    expect(useLayoutUiStore.getState().sidebarOpen).toBe(true);
    expect(requestExplorer).not.toHaveBeenCalled();
  });

  it('焦点在侧栏的大纲里(VSCode 大纲在资源管理器视图容器)→ 同样回编辑器', async () => {
    const api = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const { outline } = sidebar();
    outline.focus();
    runCommand(SHOW_EXPLORER_COMMAND.id);
    await flush();
    expect(document.activeElement).toBe(editorRoot(api));
  });

  it('焦点不在侧栏(在编辑器)→ 照常聚焦资源管理器树', async () => {
    const api = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    sidebar();
    (editorRoot(api) as HTMLElement).focus();
    runCommand(SHOW_EXPLORER_COMMAND.id);
    expect(requestExplorer).toHaveBeenCalledWith({ kind: 'focusTree', root: '/ws', origin: editorRoot(api) });
  });

  /** 带视图标记的侧栏(资源管理器 + 大纲,同 ExplorerSidebar);hidden = 侧栏保活隐藏(⌘B 后)。 */
  function sidebarViews(hidden = false) {
    const aside = document.createElement('aside');
    aside.setAttribute('data-workbench-part', 'sidebar');
    aside.hidden = hidden;
    aside.innerHTML = `<div data-sidebar-view="explorer"><div role="tree"><div role="treeitem" tabindex="0">a</div></div></div>
      <section data-sidebar-view="outline"><div role="tree" tabindex="0"></div></section>`;
    document.body.appendChild(aside);
    const explorer = aside.querySelector<HTMLElement>('[data-sidebar-view="explorer"]')!;
    const outlineTree = aside.querySelector<HTMLElement>('section [role="tree"]')!;
    // 模块级「上次获焦的视图」不串到后面的用例
    onTestFinished(() => noteSidebarFocus(explorer));
    outlineTree.focus();
    noteSidebarFocus(outlineTree);
    return { aside, outlineTree };
  }

  it('焦点不在侧栏、上次获焦的侧栏视图是大纲 → 回到大纲,不请求聚焦文件树(VSCode ViewPaneContainer.focus 优先 lastFocusedPane)', async () => {
    const api = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const { outlineTree } = sidebarViews();
    (editorRoot(api) as HTMLElement).focus();
    runCommand(SHOW_EXPLORER_COMMAND.id);
    await flush();
    expect(document.activeElement).toBe(outlineTree);
    expect(requestExplorer).not.toHaveBeenCalled();
  });

  it('侧栏隐藏、上次获焦的是大纲 → 显示侧栏,渲染出来后回到大纲', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    const api = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const { aside, outlineTree } = sidebarViews();
    (editorRoot(api) as HTMLElement).focus();
    aside.hidden = true;
    useLayoutUiStore.setState({ sidebarOpen: false });
    runCommand(SHOW_EXPLORER_COMMAND.id);
    expect(useLayoutUiStore.getState().sidebarOpen).toBe(true);
    aside.hidden = false;
    for (const f of frames.splice(0)) f(0);
    expect(document.activeElement).toBe(outlineTree);
    expect(requestExplorer).not.toHaveBeenCalled();
  });

  it('上次获焦的大纲已收起 → 照常聚焦文件树', async () => {
    const api = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const { outlineTree } = sidebarViews();
    (editorRoot(api) as HTMLElement).focus();
    outlineTree.remove();
    runCommand(SHOW_EXPLORER_COMMAND.id);
    expect(requestExplorer).toHaveBeenCalledWith({ kind: 'focusTree', root: '/ws', origin: editorRoot(api) });
  });

  it('编辑器组被同 dock 组的终端挡住 → 露出编辑器组并聚焦', async () => {
    const api = createDock();
    const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    api.addPanel({ id: 'term', component: 'terminal', title: 'zsh' });
    const { tree } = sidebar();
    tree.focus();
    runCommand(SHOW_EXPLORER_COMMAND.id);
    await flush();
    expect(editor.api.isVisible).toBe(true);
    expect(document.activeElement).toBe(editorRoot(api));
  });

  it('编辑器组被同 dock 组的设置页(编辑器区面板)挡住 → 焦点给设置页,不露出后面的编辑器组', async () => {
    const api = createDock();
    const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const settings = api.addPanel({ id: 'settings', component: 'settings', title: 'Settings' });
    const { tree } = sidebar();
    tree.focus();
    runCommand(SHOW_EXPLORER_COMMAND.id);
    await flush();
    expect(editor.api.isVisible).toBe(false);
    expect(settings.view.content.element.contains(document.activeElement)).toBe(true);
  });
});

// 第 271 轮:⌘1–⌘8(VSCode focusFirstEditorGroup → group.focus())与 ⌃` 从终端返回(toggleTerminal 隐藏后回活动编辑器)同一落点:
// 编辑器组被同 dock 组的编辑器区面板(设置页)挡住 → 焦点给它(它就是 VSCode 组的活动编辑器),不把编辑器组翻到前面压住设置页。
describe('⌘1 聚焦编辑器组 / ⌃` 从终端返回:编辑器组被设置页挡住', () => {
  it('⌘1 → 设置页仍在前并获焦,编辑器组不露出', async () => {
    const api = createDock();
    const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const settings = api.addPanel({ id: 'settings', component: 'settings', title: 'Settings' });
    const { tree } = sidebar();
    tree.focus();
    focusEditorGroup(1);
    await flush();
    expect(editor.api.isVisible).toBe(false);
    expect(settings.view.content.element.contains(document.activeElement)).toBe(true);
  });

  it('⌘1:编辑器组只被终端挡住 → 露出编辑器组并聚焦', async () => {
    const api = createDock();
    const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    api.addPanel({ id: 'term', component: 'terminal', title: 'zsh' });
    focusEditorGroup(1);
    await flush();
    expect(editor.api.isVisible).toBe(true);
    expect(document.activeElement).toBe(editorRoot(api));
  });

  it('⌃`:焦点在终端(另一 dock 组)→ 回到设置页(编辑器组仍在其后)', async () => {
    const api = createDock();
    const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const settings = api.addPanel({ id: 'settings', component: 'settings', title: 'Settings' });
    const term = api.addPanel({ id: 'term', component: 'terminal', title: 'zsh', position: { referencePanel: 'settings', direction: 'below' } });
    term.view.content.element.querySelector('textarea')!.focus();
    await runInCommandDocument(document, toggleTerminal);
    await flush();
    expect(editor.api.isVisible).toBe(false);
    expect(settings.api.isActive).toBe(true);
    expect(settings.view.content.element.contains(document.activeElement)).toBe(true);
  });
});

describe('运行和调试(⇧⌘D)', () => {
  function dockWithDebug() {
    const api = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const debug = api.addPanel({ id: 'debug', component: 'debug', title: 'Run and Debug', position: { direction: 'left' } });
    return { api, debug };
  }

  it('调试视图显示且焦点在里面 → 焦点回活动编辑器组,调试视图仍显示', async () => {
    const { api, debug } = dockWithDebug();
    debug.view.content.element.querySelector('button')!.focus();
    runCommand('workbench.view.debug');
    await flush();
    expect(document.activeElement).toBe(editorRoot(api));
    expect(debug.api.isVisible).toBe(true);
  });

  it('调试视图显示但焦点在编辑器 → 聚焦调试视图', async () => {
    const { api, debug } = dockWithDebug();
    api.getPanel('editor')!.api.setActive();
    (editorRoot(api) as HTMLElement).focus();
    runCommand('workbench.view.debug');
    await flush();
    expect(debug.view.content.element.contains(document.activeElement)).toBe(true);
  });

  // 第 271 轮 C:多实例时焦点在第二个调试面板 → 同样回编辑器(此前只看第一个调试面板,跳去聚焦它)
  it('焦点在第二个调试面板里 → 焦点回编辑器,不跳到第一个调试面板', async () => {
    const { api, debug } = dockWithDebug();
    const debug2 = api.addPanel({ id: 'debug-2', component: 'debug', title: 'Run and Debug', position: { referencePanel: 'editor', direction: 'below' } });
    debug2.view.content.element.querySelector('button')!.focus();
    runCommand('workbench.view.debug');
    await flush();
    expect(document.activeElement).toBe(editorRoot(api));
    expect(debug.view.content.element.contains(document.activeElement)).toBe(false);
  });
});

// 第 271 轮 A:差异 tab 挡住编辑器组时焦点进「你的版本」(VSCode TextDiffEditor.focus() 聚焦 modified),不是左侧只读磁盘版本
describe('编辑器组被冲突比较差异 tab 挡住', () => {
  function dockWithDiff() {
    const api = createDock();
    const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const diff = api.addPanel({ id: 'conflict-diff:/ws/a.ts', component: 'conflict-diff', title: 'a.ts', params: { tabId: '/ws/a.ts', groupId: 'editor' } });
    // 差异内容替身:左侧(第一个可聚焦)= 磁盘版本,右侧 = 你的版本(登记为 mine 视图)
    const disk = document.createElement('textarea');
    disk.readOnly = true;
    const mine = document.createElement('textarea');
    diff.view.content.element.replaceChildren(disk, mine);
    const off = registerConflictDiffMineView('/ws/a.ts', { focus: () => mine.focus() } as unknown as EditorView);
    onTestFinished(off);
    return { api, editor, diff, mine };
  }

  it('⇧⌘E 回编辑器 → 焦点在差异右侧「你的版本」', async () => {
    const { editor, mine } = dockWithDiff();
    const { tree } = sidebar();
    tree.focus();
    runCommand(SHOW_EXPLORER_COMMAND.id);
    await flush();
    expect(editor.api.isVisible).toBe(false);
    expect(document.activeElement).toBe(mine);
  });

  it('⌘1 → 同样聚焦「你的版本」', async () => {
    const { mine } = dockWithDiff();
    focusEditorGroup(1);
    await flush();
    expect(document.activeElement).toBe(mine);
  });
});

// 第 271 轮 B:按触发窗口取编辑器组(VSCode 按活动窗口的编辑器部件),活动编辑器组在 popout 子窗时主窗 ⇧⌘E 回主窗的组
describe('活动编辑器组在 popout 子窗', () => {
  it('主窗树里 ⇧⌘E → 激活主窗的编辑器组,不把焦点请求发到子窗的组', async () => {
    const dock = createFixtureDock();
    const api = dock.api as DockviewApi;
    setDockApi(api);
    markDockLayoutRestored(api);
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    api.addPanel({ id: 'editor:2', component: 'editor', title: 'Editor 2', position: { referencePanel: 'editor', direction: 'right' } });
    await openFakePopout(dock, 'editor:2');
    api.getPanel('editor:2')!.api.setActive();
    useEditorStore.setState({ activeGroupId: 'editor:2' });
    const { tree } = sidebar();
    tree.focus();
    runCommand(SHOW_EXPLORER_COMMAND.id);
    await flush();
    expect(api.activePanel?.id).toBe('editor');
  });
});
