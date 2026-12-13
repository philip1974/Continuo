// @vitest-environment jsdom
// BDD:聚焦侧栏(VSCode workbench.action.focusSideBar,⌘0 / Ctrl+0):侧栏隐藏时先显示再聚焦;⌘0 不再重置缩放。
// 见同目录 README 第 10 条。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { isPopoutHotkeyCommand, winningCommandFor } from '@/plugins/command-palette/useCommandHotkeys';
import { terminalYieldedCommandId } from '@/panels/Terminal/terminal-hotkeys';
import { explorerCommandSpecs, focusSideBar, NEW_FILE_COMMAND_ID } from '@/panels/Explorer/explorer-commands';
import { FOCUS_SIDEBAR_COMMAND, noteSidebarFocus } from '@/shell/focus-parts';
import { useLayoutUiStore } from '@/stores/layout-ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { en } from '../../../electron/shared/i18n-locales/en';
import { zh } from '../../../electron/shared/i18n-locales/zh';
import { ko } from '../../../electron/shared/i18n-locales/ko';

const ID = 'workbench.action.focusSideBar';
const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

describe('命令与默认键', () => {
  beforeEach(() => bootCorePlugins());
  afterEach(() => shutdownCorePlugins());

  it('workbench.action.focusSideBar = ⌘0(Ctrl+0),分类「查看」,三语标题', () => {
    expect(FOCUS_SIDEBAR_COMMAND).toEqual({ id: ID, hotkey: 'mod+0' });
    const spec = coApp.commands.get(ID)!;
    expect(spec.hotkey).toBe('mod+0');
    expect(spec.categoryKey).toBe('commands.view.category');
    expect((en as Record<string, string>)[spec.titleKey!]).toBe('Focus into Primary Side Bar');
    expect((zh as Record<string, string>)[spec.titleKey!]).toBe('聚焦到主侧边栏');
    expect((ko as Record<string, string>)[spec.titleKey!]).toEqual(expect.any(String));
  });

  it('⌘0(mac)/ Ctrl+0(Win/Linux)胜出的是聚焦侧栏,不是重置缩放;⌘Numpad0 仍重置缩放', () => {
    const specs = coApp.commands.getAll();
    expect(winningCommandFor(key({ key: '0', code: 'Digit0', metaKey: true }), specs, 'mac', {})?.id).toBe(ID);
    expect(winningCommandFor(key({ key: '0', code: 'Digit0', ctrlKey: true }), specs, 'other', {})?.id).toBe(ID);
    expect(winningCommandFor(key({ key: '0', code: 'Numpad0', metaKey: true }), specs, 'mac', {})?.id).toBe(
      'workbench.action.zoomReset',
    );
  });

  it('终端里 ⌘0 让出给命令;Win/Linux 的 Ctrl+0 照常进 shell(不在 commandsToSkipShell 默认列表)', () => {
    const registry = { getAll: () => coApp.commands.getAll() };
    expect(terminalYieldedCommandId(key({ key: '0', code: 'Digit0', metaKey: true }), 'mac', {}, registry)).toBe(ID);
    expect(terminalYieldedCommandId(key({ key: '0', code: 'Digit0', ctrlKey: true }), 'other', {}, registry)).toBeNull();
  });

  // 第 330 轮 B3:popout 子窗里 ⌘0 也分发(focusSideBar 先激活主窗,同 ⇧⌘E;VSCode 辅助窗口同)
  it('popout 子窗里同样分发', () => {
    expect(isPopoutHotkeyCommand(coApp.commands.get(ID)!)).toBe(true);
  });
});

describe('行为', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('侧栏已显示 → 聚焦其中的文件树当前项', () => {
    useLayoutUiStore.setState({ sidebarOpen: true });
    document.body.innerHTML = `<aside data-workbench-part="sidebar"><button>new</button>
      <div role="treeitem" tabindex="-1">a</div><div role="treeitem" tabindex="0" data-x="row">b</div></aside>`;
    focusSideBar();
    expect(document.activeElement).toBe(document.querySelector('[data-x="row"]'));
  });

  /** 侧栏两个视图:资源管理器(文件树)+ 大纲(expanded=false 时只有标题栏,同 OutlineSection 收起不挂载内容)。 */
  function sidebarWithOutline(opts: { outlineExpanded?: boolean; outlineRows?: boolean } = {}) {
    const { outlineExpanded = true, outlineRows = true } = opts;
    const body = outlineExpanded ? outlineBody(outlineRows ? 'rows' : 'no-rows') : '';
    document.body.innerHTML = `<aside data-workbench-part="sidebar">
      <div data-sidebar-view="explorer"><button data-x="new">new</button>
        <div role="tree"><div role="treeitem" tabindex="0" data-x="row">a</div></div></div>
      <section data-sidebar-view="outline"><button data-x="outline-header">Outline</button>${body}</section></aside>`;
    useLayoutUiStore.setState({ sidebarOpen: true });
  }
  /** 大纲正文:有行 / 无行(过滤无匹配)/ 解析中(同 OutlineBody loading:没有过滤框,树无行 tabindex=-1 且 aria-busy)。 */
  function outlineBody(state: 'rows' | 'no-rows' | 'loading'): string {
    if (state === 'loading') return '<div role="tree" tabindex="-1" aria-busy="true" data-x="outline-tree"></div>';
    return `<input data-x="outline-filter"><div role="tree" tabindex="${state === 'rows' ? 0 : -1}" data-x="outline-tree"></div>`;
  }
  /** 同一个大纲分区里换正文(React 重渲染:分区元素不变)。 */
  const setOutlineBody = (state: 'rows' | 'no-rows' | 'loading') => {
    const section = document.querySelector('[data-sidebar-view="outline"]')!;
    section.innerHTML = `<button data-x="outline-header">Outline</button>${outlineBody(state)}`;
  };
  const x = (name: string) => document.querySelector<HTMLElement>(`[data-x="${name}"]`)!;
  const focusIn = (name: string) => {
    x(name).focus();
    noteSidebarFocus(x(name));
  };

  it('上次获焦的是大纲 → ⌘0 回到大纲树,不落到文件树(VSCode viewPaneContainer.focus 优先 lastFocusedPane)', () => {
    sidebarWithOutline();
    focusIn('outline-tree');
    document.body.focus();
    focusSideBar();
    expect(document.activeElement).toBe(x('outline-tree'));
  });

  it('大纲没有可显示的行(过滤无匹配)→ 落到大纲过滤框', () => {
    sidebarWithOutline({ outlineRows: false });
    focusIn('outline-filter');
    document.body.focus();
    focusSideBar();
    expect(document.activeElement).toBe(x('outline-filter'));
  });

  it('大纲已收起 → 回退文件树,之后也不再回到大纲(VSCode 收起视图清掉 lastFocusedPane)', () => {
    sidebarWithOutline();
    focusIn('outline-tree');
    sidebarWithOutline({ outlineExpanded: false });
    focusSideBar();
    expect(document.activeElement).toBe(x('row'));
    sidebarWithOutline();
    document.body.focus();
    focusSideBar();
    expect(document.activeElement).toBe(x('row'));
  });

  it('之后焦点回到资源管理器(含其标题栏按钮)→ ⌘0 落到文件树当前项', () => {
    sidebarWithOutline();
    focusIn('outline-tree');
    focusIn('new');
    document.body.focus();
    focusSideBar();
    expect(document.activeElement).toBe(x('row'));
  });

  it('侧栏隐藏 → 先显示,渲染出来后聚焦(无工作区:「打开文件夹」)', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    useWorkspaceStore.setState({ root: null });
    useLayoutUiStore.setState({ sidebarOpen: false });
    focusSideBar();
    expect(useLayoutUiStore.getState().sidebarOpen).toBe(true);
    document.body.innerHTML = '<aside data-workbench-part="sidebar"><button data-x="open">Open Folder</button></aside>';
    for (const f of frames.splice(0)) f(0);
    expect(document.activeElement).toBe(document.querySelector('[data-x="open"]'));
  });

  it('侧栏隐藏、上次获焦的是大纲 → ⌘0 显示后回到大纲(同侧栏显示时;VSCode 隐藏侧栏不清 lastFocusedPane)', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    useWorkspaceStore.setState({ root: '/ws' });
    sidebarWithOutline();
    focusIn('outline-tree');
    x('outline-tree').blur();
    const aside = document.querySelector<HTMLElement>('[data-workbench-part="sidebar"]')!;
    aside.hidden = true;
    useLayoutUiStore.setState({ sidebarOpen: false });
    focusSideBar();
    expect(useLayoutUiStore.getState().sidebarOpen).toBe(true);
    aside.hidden = false;
    for (const f of frames.splice(0)) f(0);
    expect(document.activeElement).toBe(x('outline-tree'));
  });

  it('侧栏隐藏期间换了活动文档、上次获焦的是大纲 → ⌘0 显示后大纲还在解析:落到大纲(待解析完聚焦树),不清记录、不回退文件树', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    useWorkspaceStore.setState({ root: '/ws' });
    sidebarWithOutline();
    focusIn('outline-tree');
    useLayoutUiStore.setState({ sidebarOpen: false });
    document.body.focus();
    focusSideBar();
    setOutlineBody('loading');
    for (const f of frames.splice(0)) f(0);
    expect(document.activeElement).toBe(x('outline-tree'));
    // 解析完(树有行)→ 再按 ⌘0 仍回大纲(记录没被清掉)
    setOutlineBody('rows');
    document.body.focus();
    focusSideBar();
    expect(document.activeElement).toBe(x('outline-tree'));
  });

  it('新建文件(无工作区)→ 落到资源管理器的「打开文件夹」,不回到上次获焦的大纲(VSCode explorer.newFile 聚焦资源管理器视图)', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    useWorkspaceStore.setState({ root: null });
    sidebarWithOutline();
    x('row').remove();
    focusIn('outline-tree');
    document.body.focus();
    explorerCommandSpecs('mac').find((s) => s.id === NEW_FILE_COMMAND_ID)!.fn();
    for (const f of frames.splice(0)) f(0);
    expect(document.activeElement).toBe(x('new'));
  });
});
