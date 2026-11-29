// @vitest-environment jsdom
// BDD:聚焦侧栏(VSCode workbench.action.focusSideBar,⌘0 / Ctrl+0):侧栏隐藏时先显示再聚焦;⌘0 不再重置缩放。
// 见同目录 README 第 10 条。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { winningCommandFor } from '@/plugins/command-palette/useCommandHotkeys';
import { terminalYieldedCommandId } from '@/panels/Terminal/terminal-hotkeys';
import { focusSideBar } from '@/panels/Explorer/explorer-commands';
import { FOCUS_SIDEBAR_COMMAND } from '@/shell/focus-parts';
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
});
