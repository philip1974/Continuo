// @vitest-environment jsdom
// BDD: macos-native-integration 第 4 条(renderer)—— 主窗代理图标 = 标题栏显示的磁盘文件(无标题 / 没有 → '');popout 子窗 =
// 子窗自己的活动编辑器;标题 ⌘ 点击 / 右键请求路径菜单,普通点击不请求。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { DockviewComponent, type DockviewApi } from 'dockview-react';

const h = vi.hoisted(() => ({
  setRepresentedFilename: vi.fn(async () => ({ ok: true as const, data: undefined })),
  showTitlePathMenu: vi.fn(async () => ({ ok: true as const, data: true })),
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    window: {
      getZoomFactor: () => 1,
      isFullScreen: async () => ({ ok: true as const, data: false }),
      onFullScreenChange: () => () => {},
      setRepresentedFilename: h.setRepresentedFilename,
      showTitlePathMenu: h.showTitlePathMenu,
    },
  },
}));

import { TitleBar } from '@/shell/TitleBar';
import { representedFilenameOf } from '@/shell/window-title';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { trackPopoutDocuments } from '@/shell/dock/popout-documents';
import { trackPopoutWindowTitles } from '@/shell/dock/popout-window-titles';
import { trackEditorGroups } from '@/shell/dock/editor-groups-dock-sync';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { CONFLICT_DIFF_PANEL_TYPE, conflictDiffPanelId } from '@/panels/Editor/conflict-diff-constants';

const setPlatform = (value: string) => Object.defineProperty(navigator, 'platform', { value, configurable: true });
const lastRepresented = () => (h.setRepresentedFilename.mock.calls.at(-1) as unknown[] | undefined)?.[0];
const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
const disposers: { dispose(): void }[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  setPlatform('MacIntel');
  useWorkspaceStore.setState({ root: '/w' });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});
afterEach(() => {
  cleanup();
  for (const d of disposers.splice(0)) d.dispose();
  act(() => setDockApi(null));
  vi.unstubAllGlobals();
  setPlatform('');
  document.body.innerHTML = '';
});

describe('representedFilenameOf', () => {
  it('磁盘文件 → 原路径;无标题 / 没有 / 非绝对路径 → ""', () => {
    expect(representedFilenameOf('/w/a.ts')).toBe('/w/a.ts');
    expect(representedFilenameOf('untitled:Untitled-1')).toBe('');
    expect(representedFilenameOf(null)).toBe('');
    expect(representedFilenameOf('relative.ts')).toBe('');
  });
});

describe('主窗标题栏', () => {
  it('活动编辑器的磁盘文件 → 设为代理文件;切到无标题文件 → 清除', async () => {
    useEditorStore.setState({ tabs: [createTab('/w/a.ts', 'x')], activeTabId: '/w/a.ts' });
    render(<TitleBar />);
    await flush();
    expect(lastRepresented()).toBe('/w/a.ts');
    act(() => {
      useEditorStore.setState({
        tabs: [createTab('/w/a.ts', 'x'), createTab('untitled:Untitled-1', '')],
        activeTabId: 'untitled:Untitled-1',
      });
    });
    await flush();
    expect(lastRepresented()).toBe('');
  });

  it('标题 ⌘ 点击 / 右键 → 请求路径菜单;普通点击不请求', async () => {
    useEditorStore.setState({ tabs: [createTab('/w/a.ts', 'x')], activeTabId: '/w/a.ts' });
    const { container } = render(<TitleBar />);
    const title = container.querySelector('[data-title-text]')!;
    fireEvent.mouseDown(title, { button: 0 });
    await flush();
    expect(h.showTitlePathMenu).not.toHaveBeenCalled();
    fireEvent.mouseDown(title, { button: 0, metaKey: true });
    await flush();
    expect(h.showTitlePathMenu).toHaveBeenCalledTimes(1);
    fireEvent.contextMenu(title);
    await flush();
    expect(h.showTitlePathMenu).toHaveBeenCalledTimes(2);
  });

  // 第 284 轮 B 组:VSCode 窗口标题 / 代理图标按差异编辑器的修改侧文件(EditorResourceAccessor PRIMARY);此前差异 tab 活动时清掉代理文件
  it('保存冲突差异 tab 活动 → 代理文件为它比较的文件,⌘ 点击标题照常请求路径菜单;切到终端 → 清除', async () => {
    useEditorStore.setState({ tabs: [createTab('/w/a.ts', 'x')], activeTabId: '/w/a.ts' });
    vi.stubGlobal('ResizeObserver', NoopResizeObserver);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const api: DockviewApi = new DockviewComponent(host, {
      createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
    }).api;
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    api.addPanel({ id: 'terminal-1', component: 'terminal', title: 'zsh' });
    const diff = api.addPanel({ id: conflictDiffPanelId('/w/a.ts'), component: CONFLICT_DIFF_PANEL_TYPE, title: 'Diff' });
    act(() => setDockApi(api));
    const { container } = render(<TitleBar />);
    act(() => diff.api.setActive());
    await flush();
    expect(lastRepresented()).toBe('/w/a.ts');
    fireEvent.mouseDown(container.querySelector('[data-title-text]')!, { button: 0, metaKey: true });
    await flush();
    expect(h.showTitlePathMenu).toHaveBeenCalledTimes(1);
    act(() => api.getPanel('terminal-1')!.api.setActive());
    await flush();
    expect(lastRepresented()).toBe('');
  });

  it('非 macOS(原生标题栏)不设代理文件', async () => {
    setPlatform('Win32');
    useEditorStore.setState({ tabs: [createTab('/w/a.ts', 'x')], activeTabId: '/w/a.ts' });
    render(<TitleBar />);
    await flush();
    expect(h.setRepresentedFilename).not.toHaveBeenCalled();
  });
});

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('popout 子窗', () => {
  it('子窗代理文件 = 子窗自己的活动编辑器(带 popoutName),只在变化时推送', async () => {
    const A = '/w/main-file.ts';
    const B = '/w/child-file.ts';
    useEditorStore.setState({
      tabs: [createTab(A, 'a\n'), createTab(B, 'b\n')],
      groups: [
        { id: 'editor', tabIds: [A], activeTabId: A },
        { id: 'editor:2', tabIds: [B], activeTabId: B },
      ],
      activeGroupId: 'editor',
      activeTabId: A,
    });
    vi.stubGlobal('ResizeObserver', NoopResizeObserver);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const api: DockviewApi = new DockviewComponent(container, {
      createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
    }).api;
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const child = api.addPanel({ id: 'editor:2', component: 'editor', title: 'Editor', position: { direction: 'right' } });
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const win = frame.contentWindow!;
    win.name = 'dock-popout-1';
    disposers.push(trackPopoutDocuments(api), trackEditorGroups(api));
    act(() => {
      (child.group as unknown as { model: { location: unknown } }).model.location = {
        type: 'popout',
        getWindow: () => win,
      };
      setDockApi(api);
    });
    disposers.push(trackPopoutWindowTitles(api));
    await flush();
    const popoutCalls = () => h.setRepresentedFilename.mock.calls.filter((c) => (c as unknown[])[1] !== undefined);
    expect(popoutCalls()).toEqual([[B, { popoutName: 'dock-popout-1' }]]);
    // 与代理文件无关的变化不重复推送
    act(() => useWorkspaceStore.setState({ root: '/w2' }));
    await flush();
    expect(popoutCalls()).toHaveLength(1);
  });

  it('子窗活动的是保存冲突差异 tab → 代理文件为它比较的文件(同主窗)', async () => {
    const A = '/w/a.ts';
    useEditorStore.setState({ tabs: [createTab(A, 'a\n')], activeTabId: A });
    vi.stubGlobal('ResizeObserver', NoopResizeObserver);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const api: DockviewApi = new DockviewComponent(container, {
      createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
    }).api;
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    const child = api.addPanel({
      id: conflictDiffPanelId(A),
      component: CONFLICT_DIFF_PANEL_TYPE,
      title: 'Diff',
      position: { direction: 'right' },
    });
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const win = frame.contentWindow!;
    win.name = 'dock-popout-2';
    disposers.push(trackPopoutDocuments(api));
    act(() => {
      (child.group as unknown as { model: { location: unknown } }).model.location = {
        type: 'popout',
        getWindow: () => win,
      };
      setDockApi(api);
    });
    disposers.push(trackPopoutWindowTitles(api));
    await flush();
    const popoutCalls = () => h.setRepresentedFilename.mock.calls.filter((c) => (c as unknown[])[1] !== undefined);
    expect(popoutCalls()).toEqual([[A, { popoutName: 'dock-popout-2' }]]);
  });
});
