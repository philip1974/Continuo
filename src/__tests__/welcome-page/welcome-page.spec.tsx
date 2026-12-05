// @vitest-environment jsdom
// BDD: welcome-page —— 欢迎页 tab、启动判断(workbench.startupEditor)、「帮助: 欢迎」、布局不持久化。见 ./README.md。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SerializedDockview } from 'dockview-react';
import { notifyLocaleChange, setLocale, t } from '@/i18n';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';
import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { bootCorePlugins, shutdownCorePlugins } from '../../core-plugins';
import { coApp } from '../../plugins/co-app';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { useKeybindingsStore } from '../../plugins/keybindings/keybindings-store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useEditorStore, type EditorTab } from '../../stores/editor.store';
import { markDockLayoutRestored, setDockApi } from '../../shell/dock/dock-api-ref';
import { stripTerminalPanelsFromLayout } from '../../shell/dock/strip-terminal-layout';
import {
  OPEN_WELCOME_COMMAND_ID,
  WELCOME_PANEL_ID,
  WELCOME_PANEL_TYPE,
  runStartupEditor,
  shouldOpenWelcomeOnStartup,
  type StartupEditorInput,
} from '../../panels/Welcome/startup-editor';
import { OPEN_DOCUMENTATION_COMMAND_ID, OPEN_FILE_COMMAND_ID, WelcomePage } from '../../panels/Welcome/WelcomePage';
import { onExplorerRequest } from '../../panels/Explorer/explorer-requests';

const STARTUP_EDITOR = 'workbench.startupEditor';

function setPlatform(value: string): void {
  Object.defineProperty(navigator, 'platform', { value, configurable: true });
}
let platformDesc: PropertyDescriptor | undefined;

/** 注册一组桩命令(测试结束 dispose)。 */
function registerStubs(specs: readonly { id: string; hotkey?: string }[]): { fns: Record<string, ReturnType<typeof vi.fn>>; dispose: () => void } {
  const fns: Record<string, ReturnType<typeof vi.fn>> = {};
  const regs = specs.map((s) => {
    const fn = vi.fn();
    fns[s.id] = fn;
    return coApp.commands.register({ id: s.id, title: s.id, ...(s.hotkey ? { hotkey: s.hotkey } : {}), fn });
  });
  return { fns, dispose: () => regs.forEach((r) => r.dispose()) };
}

function keycaps(el: HTMLElement): string[] {
  return [...el.querySelectorAll('kbd')].map((k) => k.textContent ?? '');
}

beforeEach(() => {
  platformDesc = Object.getOwnPropertyDescriptor(navigator, 'platform');
  setPlatform('MacIntel');
  act(() => {
    setLocale('zh');
    notifyLocaleChange();
  });
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useKeybindingsStore.setState({ overrides: {} });
  useSettingsValuesStore.setState({ values: {} });
  useEditorStore.setState({ tabs: [], activeTabId: null });
  window.sessionStorage.clear();
});

afterEach(async () => {
  cleanup();
  await shutdownCorePlugins();
  setDockApi(null);
  _resetLmApiForTest();
  delete (window as { api?: unknown }).api;
  delete (window as { __continuoE2ESkipWelcome?: boolean }).__continuoE2ESkipWelcome;
  if (platformDesc) Object.defineProperty(navigator, 'platform', platformDesc);
  vi.restoreAllMocks();
});

// ── 启动判断 ─────────────────────────────────────────────────────────────────────────────────────────────

describe('启动判断 shouldOpenWelcomeOnStartup', () => {
  const base: StartupEditorInput = {
    startupEditor: 'welcomePage',
    skip: false,
    reloaded: false,
    editorTabCount: 0,
    panelComponents: ['editor'],
  };

  it('默认 welcomePage、没有恢复出编辑器 → 打开', () => {
    expect(shouldOpenWelcomeOnStartup(base)).toBe(true);
    expect(shouldOpenWelcomeOnStartup({ ...base, panelComponents: [] })).toBe(true);
  });

  it('只有视图类面板(终端 / 搜索 / 运行和调试 / 输出)不算编辑器 → 仍打开', () => {
    bootCorePlugins();
    expect(shouldOpenWelcomeOnStartup({ ...base, panelComponents: ['editor', 'terminal'] })).toBe(true);
    expect(shouldOpenWelcomeOnStartup({ ...base, panelComponents: ['search'] })).toBe(true);
    expect(shouldOpenWelcomeOnStartup({ ...base, panelComponents: ['editor', 'search', 'debug', 'output', 'terminal'] })).toBe(true);
  });

  it('设置为 none → 不打开', () => {
    expect(shouldOpenWelcomeOnStartup({ ...base, startupEditor: 'none' })).toBe(false);
  });

  it('恢复出编辑器 tab / 设置页 / 保存冲突对比 / 插件面板 / 已有欢迎页 → 不打开', () => {
    bootCorePlugins();
    const plugin = coApp.panels.register({ type: 'acme.panel', title: 'Acme', factory: () => null });
    expect(shouldOpenWelcomeOnStartup({ ...base, panelComponents: ['editor', 'search', 'acme.panel'] })).toBe(false);
    plugin.dispose();
    expect(shouldOpenWelcomeOnStartup({ ...base, panelComponents: ['search', 'conflict-diff'] })).toBe(false);
    expect(shouldOpenWelcomeOnStartup({ ...base, editorTabCount: 1 })).toBe(false);
    expect(shouldOpenWelcomeOnStartup({ ...base, panelComponents: ['editor', 'settings'] })).toBe(false);
    expect(shouldOpenWelcomeOnStartup({ ...base, panelComponents: ['editor', 'some-plugin.panel'] })).toBe(false);
    expect(shouldOpenWelcomeOnStartup({ ...base, panelComponents: ['editor', WELCOME_PANEL_TYPE] })).toBe(false);
  });

  it('重新加载的窗口 / E2E 跳过 → 不打开', () => {
    expect(shouldOpenWelcomeOnStartup({ ...base, reloaded: true })).toBe(false);
    expect(shouldOpenWelcomeOnStartup({ ...base, skip: true })).toBe(false);
  });
});

/** 伪 dock api:panels 为给定组件类型的面板(欢迎页 id 固定);addPanel 记录调用(含 inactive)。 */
function fakeDock(components: readonly string[], opts: { welcomeActive?: boolean } = {}) {
  const added: { id: string; component: string; inactive?: boolean }[] = [];
  const group = { activePanel: undefined as unknown };
  const panels = components.map((c, i) => ({
    id: c === WELCOME_PANEL_TYPE ? WELCOME_PANEL_ID : `${c}-${i}`,
    view: { contentComponent: c },
    group,
  }));
  const welcome = panels.find((p) => p.id === WELCOME_PANEL_ID);
  group.activePanel = opts.welcomeActive === false ? panels.find((p) => p !== welcome) : (welcome ?? panels[0]);
  const api = {
    panels,
    groups: [],
    activeGroup: undefined,
    activePanel: undefined,
    getPanel: vi.fn((id: string) => panels.find((p) => p.id === id)),
    addPanel: vi.fn((o: { id: string; component: string; inactive?: boolean }) => {
      added.push({ id: o.id, component: o.component, ...(o.inactive ? { inactive: true } : {}) });
      const panel = { id: o.id, view: { contentComponent: o.component }, group };
      panels.push(panel);
      if (!o.inactive) group.activePanel = panel;
      return { id: o.id, api: { setActive: vi.fn() }, view: { content: { element: document.createElement('div') } } };
    }),
  };
  return { api, added };
}

/** 窗口重新加载:页面真正卸载(beforeunload 后 pagehide,本窗口当前 dock 记录状态),渲染进程会话(sessionStorage)保留。 */
function unloadForReload(): void {
  window.dispatchEvent(new Event('beforeunload'));
  window.dispatchEvent(new Event('pagehide'));
  setDockApi(null);
}

describe('启动时 runStartupEditor', () => {
  it('布局恢复后、没有编辑器 → 打开欢迎页;同一窗口重新加载后不再打开', () => {
    const first = fakeDock(['editor']);
    setDockApi(first.api as never, { layoutPending: true });
    runStartupEditor();
    expect(first.added).toEqual([]); // 布局尚未恢复:排队
    markDockLayoutRestored(first.api as never);
    expect(first.added).toEqual([{ id: WELCOME_PANEL_ID, component: WELCOME_PANEL_TYPE }]);

    // 关掉欢迎页后重新加载(sessionStorage 保留,卸载前记下了状态)→ 不做启动判断
    setDockApi(fakeDock(['editor']).api as never);
    unloadForReload();
    const reloaded = fakeDock(['editor']);
    setDockApi(reloaded.api as never);
    runStartupEditor();
    expect(reloaded.added).toEqual([]);
  });

  it('渲染进程崩溃后「重新打开」(sessionStorage 还在、没经过 beforeunload)→ 按新启动判断:没有编辑器 → 打开;有恢复的编辑器 → 不打开', () => {
    const first = fakeDock(['editor']);
    setDockApi(first.api as never);
    runStartupEditor();
    expect(first.added).toEqual([{ id: WELCOME_PANEL_ID, component: WELCOME_PANEL_TYPE }]);

    // 崩溃:不派发 beforeunload
    setDockApi(null);
    const crashed = fakeDock(['editor']);
    setDockApi(crashed.api as never);
    runStartupEditor();
    expect(crashed.added).toEqual([{ id: WELCOME_PANEL_ID, component: WELCOME_PANEL_TYPE }]);

    // 再次崩溃,这次恢复出了编辑器 tab → 同 VSCode 启动页规则不打开
    setDockApi(null);
    useEditorStore.setState({ tabs: [{ id: '/p/a.ts', filePath: '/p/a.ts' } as EditorTab], activeTabId: '/p/a.ts' });
    const crashedWithEditor = fakeDock(['editor']);
    setDockApi(crashedWithEditor.api as never);
    runStartupEditor();
    expect(crashedWithEditor.added).toEqual([]);
  });

  it('跨文档导航被拦下(beforeunload 已跑、页面没卸载、没有 pagehide)→ 不留「重新加载」记录,之后崩溃「重新打开」仍按新启动判断', () => {
    const first = fakeDock(['editor']);
    setDockApi(first.api as never);
    runStartupEditor();
    expect(first.added).toEqual([{ id: WELCOME_PANEL_ID, component: WELCOME_PANEL_TYPE }]);

    // 关掉欢迎页后,导航被 will-frame-navigate 守卫拦下:只有 beforeunload
    setDockApi(fakeDock(['editor']).api as never);
    window.dispatchEvent(new Event('beforeunload'));

    // 崩溃(不经 pagehide)后「重新打开」:没有编辑器 → 打开
    setDockApi(null);
    const crashed = fakeDock(['editor']);
    setDockApi(crashed.api as never);
    runStartupEditor();
    expect(crashed.added).toEqual([{ id: WELCOME_PANEL_ID, component: WELCOME_PANEL_TYPE }]);
  });

  it('欢迎页开着时重新加载窗口 → 重载后仍在;重载前已关闭 → 不出现;重启(会话清空)照常判断', () => {
    const first = fakeDock(['editor']);
    setDockApi(first.api as never);
    runStartupEditor();
    expect(first.added).toEqual([{ id: WELCOME_PANEL_ID, component: WELCOME_PANEL_TYPE }]);

    // 欢迎页开着(且是活动 tab),即便设置为 none 也照样恢复(恢复不是启动判断)
    useSettingsValuesStore.setState({ values: { [STARTUP_EDITOR]: 'none' } });
    unloadForReload();
    const reloaded = fakeDock(['editor']);
    setDockApi(reloaded.api as never);
    runStartupEditor();
    expect(reloaded.added).toEqual([{ id: WELCOME_PANEL_ID, component: WELCOME_PANEL_TYPE }]);

    // 读后即删:没有卸载前记录的再次加载(如渲染进程崩溃后重新打开)不凭旧记录恢复,按新启动判断(此时设置为 none → 不打开)
    setDockApi(null);
    const crashed = fakeDock(['editor']);
    setDockApi(crashed.api as never);
    runStartupEditor();
    expect(crashed.added).toEqual([]);

    // 欢迎页已关(dock 里没有)→ 重载后不出现
    unloadForReload();
    const closed = fakeDock(['editor']);
    setDockApi(closed.api as never);
    runStartupEditor();
    expect(closed.added).toEqual([]);

    // 重启:sessionStorage 为空 → 按设置判断(none → 不打开;welcomePage → 打开)
    useSettingsValuesStore.setState({ values: {} });
    setDockApi(null);
    window.sessionStorage.clear();
    const restarted = fakeDock(['editor']);
    setDockApi(restarted.api as never);
    runStartupEditor();
    expect(restarted.added).toEqual([{ id: WELCOME_PANEL_ID, component: WELCOME_PANEL_TYPE }]);
  });

  it('重新加载前欢迎页开着但不是活动 tab → 重载后加在后台,不抢活动 tab', () => {
    setDockApi(fakeDock(['editor', WELCOME_PANEL_TYPE], { welcomeActive: false }).api as never);
    unloadForReload();
    const reloaded = fakeDock(['editor']);
    setDockApi(reloaded.api as never);
    runStartupEditor();
    expect(reloaded.added).toEqual([{ id: WELCOME_PANEL_ID, component: WELCOME_PANEL_TYPE, inactive: true }]);
  });

  it('dock 晚于会话恢复就绪 → 等 dock 出现后判断', () => {
    setDockApi(null);
    runStartupEditor();
    const dock = fakeDock(['editor']);
    setDockApi(dock.api as never);
    expect(dock.added).toHaveLength(1);
  });

  it('有恢复的编辑器 tab → 不打开', () => {
    useEditorStore.setState({ tabs: [{ id: '/p/a.ts', filePath: '/p/a.ts' } as EditorTab], activeTabId: '/p/a.ts' });
    const dock = fakeDock(['editor']);
    setDockApi(dock.api as never);
    runStartupEditor();
    expect(dock.added).toEqual([]);
  });

  it('设置为 none → 不打开', () => {
    useSettingsValuesStore.setState({ values: { [STARTUP_EDITOR]: 'none' } });
    const dock = fakeDock(['editor']);
    setDockApi(dock.api as never);
    runStartupEditor();
    expect(dock.added).toEqual([]);
  });

  it('E2E 跳过标志 → 不打开', () => {
    (window as { __continuoE2ESkipWelcome?: boolean }).__continuoE2ESkipWelcome = true;
    const dock = fakeDock(['editor']);
    setDockApi(dock.api as never);
    runStartupEditor();
    expect(dock.added).toEqual([]);
  });
});

// ── 命令 / 菜单 / 设置项 ─────────────────────────────────────────────────────────────────────────────────

describe('「帮助: 欢迎」与设置项', () => {
  it('命令 workbench.action.openWalkthrough 在命令面板「帮助: 欢迎」,执行 → 打开欢迎页;已开着 → 激活不重复', () => {
    bootCorePlugins();
    const cmd = coApp.commands.get(OPEN_WELCOME_COMMAND_ID)!;
    expect(cmd).toBeDefined();
    expect(t(cmd.categoryKey!)).toBe('帮助');
    expect(t(cmd.titleKey!)).toBe('欢迎');
    expect(coApp.panels.get(WELCOME_PANEL_TYPE)).toBeDefined();

    const dock = fakeDock(['editor']);
    setDockApi(dock.api as never);
    void cmd.fn();
    expect(dock.added).toEqual([{ id: WELCOME_PANEL_ID, component: WELCOME_PANEL_TYPE }]);

    const setActive = vi.fn();
    dock.api.getPanel.mockReturnValue({ id: WELCOME_PANEL_ID, api: { setActive, isActive: false, location: { type: 'grid' } }, group: { api: {} } } as never);
    try {
      void cmd.fn();
    } catch {
      // 伪 api 不完整:只关心没有再 addPanel
    }
    expect(dock.added).toHaveLength(1);
  });

  it('设置 workbench.startupEditor:通用分类,none / welcomePage,默认 welcomePage', () => {
    bootCorePlugins();
    const spec = coApp.settingItems.get(STARTUP_EDITOR)!;
    expect(spec.category).toBe('general');
    expect(spec.default).toBe('welcomePage');
    expect(spec.enum?.map((e) => e.value)).toEqual(['none', 'welcomePage']);
  });
});

// ── 布局持久化 ───────────────────────────────────────────────────────────────────────────────────────────

describe('欢迎页不进持久化布局', () => {
  it('写盘前剥离欢迎页(编辑器保留、活动面板回退到编辑器)', () => {
    const layout = {
      grid: {
        root: { type: 'branch', data: [{ type: 'leaf', data: { id: '1', views: ['editor', WELCOME_PANEL_ID], activeView: WELCOME_PANEL_ID }, size: 700 }], size: 800 },
        width: 1400,
        height: 800,
        orientation: 'HORIZONTAL',
      },
      panels: { editor: { contentComponent: 'editor' }, [WELCOME_PANEL_ID]: { contentComponent: WELCOME_PANEL_TYPE } },
    } as unknown as SerializedDockview;
    const out = stripTerminalPanelsFromLayout(layout) as unknown as {
      panels: Record<string, unknown>;
      grid: { root: { data: { data: { views: string[]; activeView: string } }[] } };
    };
    expect(Object.keys(out.panels)).toEqual(['editor']);
    expect(out.grid.root.data[0]!.data.views).toEqual(['editor']);
    expect(out.grid.root.data[0]!.data.activeView).toBe('editor');
  });
});

// ── 欢迎页内容 ───────────────────────────────────────────────────────────────────────────────────────────

describe('欢迎页 · 开始', () => {
  it('新建文本文件 / 打开文件… / 打开文件夹… 执行对应命令并显示快捷键;命令未注册的项不列', () => {
    const stubs = registerStubs([
      { id: 'workbench.action.files.newUntitledFile', hotkey: 'mod+n' },
      { id: 'workbench.action.files.openFolder', hotkey: 'mod+o' },
    ]);
    try {
      const { container } = render(<WelcomePage />);
      expect(container.querySelector('[data-welcome-start="open-file"]')).toBeNull();
      const newFile = container.querySelector<HTMLElement>('[data-welcome-start="new-file"]')!;
      expect(newFile.textContent).toContain(t('welcome.start.new_file'));
      expect(keycaps(newFile)).toEqual(['⌘', 'N']);
      fireEvent.click(newFile);
      expect(stubs.fns['workbench.action.files.newUntitledFile']).toHaveBeenCalledTimes(1);
      fireEvent.click(container.querySelector('[data-welcome-start="open-folder"]')!);
      expect(stubs.fns['workbench.action.files.openFolder']).toHaveBeenCalledTimes(1);

      // 打开文件命令晚注册 → 补上
      let late!: ReturnType<typeof registerStubs>;
      act(() => {
        late = registerStubs([{ id: OPEN_FILE_COMMAND_ID }]);
      });
      try {
        const openFile = container.querySelector<HTMLElement>('[data-welcome-start="open-file"]')!;
        expect(openFile.textContent).toContain(t('welcome.start.open_file'));
        fireEvent.click(openFile);
        expect(late.fns[OPEN_FILE_COMMAND_ID]).toHaveBeenCalledTimes(1);
      } finally {
        late.dispose();
      }
    } finally {
      stubs.dispose();
    }
  });

  it('文字被截断时悬停可见全文:名称上有 title = 全文;按钮本身不加 title(可访问名已含名称 + 快捷键,不重复朗读)', () => {
    const stubs = registerStubs([
      { id: 'workbench.action.files.newUntitledFile', hotkey: 'mod+n' },
      { id: 'workbench.action.files.openFolder', hotkey: 'mod+o' },
    ]);
    try {
      const { container } = render(<WelcomePage />);
      for (const [key, label] of [
        ['new-file', t('welcome.start.new_file')],
        ['open-folder', t('welcome.start.open_folder')],
      ] as const) {
        const btn = container.querySelector<HTMLElement>(`[data-welcome-start="${key}"]`)!;
        expect(btn.querySelector('.truncate')?.getAttribute('title'), key).toBe(label);
        expect(btn.hasAttribute('title'), key).toBe(false);
      }
    } finally {
      stubs.dispose();
    }
  });

  it('快捷键改绑后跟随、解绑后不显示', () => {
    const stubs = registerStubs([{ id: 'workbench.action.files.openFolder', hotkey: 'mod+o' }]);
    try {
      const { container } = render(<WelcomePage />);
      const btn = () => container.querySelector<HTMLElement>('[data-welcome-start="open-folder"]')!;
      act(() => useKeybindingsStore.setState({ overrides: { 'workbench.action.files.openFolder': 'mod+shift+o' } }));
      expect(keycaps(btn())).toEqual(['⇧', '⌘', 'O']);
      act(() => useKeybindingsStore.setState({ overrides: { 'workbench.action.files.openFolder': '' } }));
      expect(keycaps(btn())).toEqual([]);
    } finally {
      stubs.dispose();
    }
  });
});

describe('欢迎页 · 最近', () => {
  it('列出除当前文件夹外的最近文件夹(名称 + 父路径);单击在本窗口打开', async () => {
    const listDir = vi.fn().mockResolvedValue({ ok: true, data: [] });
    const getWindowForWorkspace = vi.fn().mockResolvedValue({ ok: true, data: null });
    Object.defineProperty(window, 'api', {
      value: { fs: { listDir }, window: { focusWorkspaceWindow: getWindowForWorkspace } },
      writable: true,
      configurable: true,
    });
    captureLmApi();
    useWorkspaceStore.setState({ root: '/home/u/cur', recentRoots: ['/home/u/cur', '/home/u/alpha', '/work/beta'] });
    const { container } = render(<WelcomePage />);
    const items = [...container.querySelectorAll<HTMLElement>('[data-welcome-recent]')];
    expect(items.map((b) => b.getAttribute('title'))).toEqual(['/home/u/alpha', '/work/beta']);
    expect(items[0]!.getAttribute('aria-label')).toContain('alpha');
    expect(items[0]!.getAttribute('aria-label')).toContain('/home/u');
    fireEvent.click(items[0]!);
    await waitFor(() => expect(listDir).toHaveBeenCalledWith('/home/u/alpha', { withStats: false }));
  });

  // VSCode gettingStarted.ts buildRecentlyOpenedList:filterRecentlyOpened 先排除当前文件夹,再取 limit 5 —— 历史足够时
  // 打开文件夹后仍列 5 个(此前存储上限 5 含当前文件夹,滤掉后只剩 4)
  it('历史足够时最多列 5 个非当前文件夹(先滤当前文件夹再取 5);未打开文件夹时也只列 5 个', () => {
    for (const p of ['/r/1', '/r/2', '/r/3', '/r/4', '/r/5', '/r/6', '/r/7']) useWorkspaceStore.getState().setRoot(p);
    useWorkspaceStore.getState().setRoot('/r/4');
    const { container, unmount } = render(<WelcomePage />);
    const titles = (): (string | null)[] =>
      [...container.querySelectorAll<HTMLElement>('[data-welcome-recent]')].map((b) => b.getAttribute('title'));
    expect(titles()).toEqual(['/r/7', '/r/6', '/r/5', '/r/3', '/r/2']);
    unmount();
    act(() => useWorkspaceStore.setState({ root: null }));
    const second = render(<WelcomePage />);
    expect(second.container.querySelectorAll('[data-welcome-recent]')).toHaveLength(5);
  });

  // 打开后当前文件夹被滤出列表、被点的入口卸载:焦点须交给新 root 的文件树(同「打开文件夹…」),不掉到 body
  it('单击 / Enter 打开最近文件夹后,把焦点交给新 root 的文件树(focusTree 请求)', async () => {
    const listDir = vi.fn().mockResolvedValue({ ok: true, data: [] });
    const focusWorkspaceWindow = vi.fn().mockResolvedValue({ ok: true, data: false });
    Object.defineProperty(window, 'api', {
      value: { fs: { listDir }, window: { focusWorkspaceWindow } },
      writable: true,
      configurable: true,
    });
    captureLmApi();
    const handled: unknown[] = [];
    const off = onExplorerRequest((r) => {
      handled.push(r);
      return true;
    });
    try {
      useWorkspaceStore.setState({ root: null, recentRoots: ['/home/u/gamma'] });
      const { container } = render(<WelcomePage />);
      const item = container.querySelector<HTMLElement>('[data-welcome-recent]')!;
      item.focus();
      fireEvent.click(item);
      await waitFor(() => expect(useWorkspaceStore.getState().root).toBe('/home/u/gamma'));
      // 下一帧(入口卸载后)判断并交出
      await waitFor(() =>
        expect(handled).toContainEqual(expect.objectContaining({ kind: 'focusTree', root: '/home/u/gamma' })),
      );
    } finally {
      off();
    }
  });

  // 同侧栏空态(empty-workspace):点已不存在的目录、确认从列表删除后,焦点留在列表 —— 原位置的下一项,没有则上一项;
  // 删空 → 「打开文件夹…」。此前被删入口卸载,焦点落到欢迎页根。
  describe('点已不存在的最近文件夹、确认删除后的焦点', () => {
    function installMissing(missing: string): void {
      const listDir = vi.fn((p: string) =>
        Promise.resolve(p === missing ? { ok: false, code: 'FS_NOT_FOUND', message: 'gone' } : { ok: true, data: [] }),
      );
      Object.defineProperty(window, 'api', { value: { fs: { listDir } }, writable: true, configurable: true });
      captureLmApi();
    }
    async function removeViaPrompt(container: HTMLElement, path: string): Promise<void> {
      const item = [...container.querySelectorAll<HTMLElement>('[data-welcome-recent]')].find((b) => b.title === path)!;
      item.focus();
      fireEvent.click(item);
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(screen.getByRole('button', { name: /^(删除|Remove)$/ }));
      await waitFor(() => expect(dialog.isConnected).toBe(false));
    }
    const focusedRecent = (): string | null => (document.activeElement as HTMLElement | null)?.getAttribute('title') ?? null;

    it('中间项 → 焦点移到原位置的下一项(当前文件夹不列,按显示的列表算位置)', async () => {
      installMissing('/x/gone');
      useWorkspaceStore.setState({ root: '/home/u/cur', recentRoots: ['/home/u/cur', '/x/a', '/x/gone', '/x/b', '/x/c'] });
      const { container } = render(<WelcomePage />);
      await removeViaPrompt(container, '/x/gone');
      expect(useWorkspaceStore.getState().recentRoots).toEqual(['/home/u/cur', '/x/a', '/x/b', '/x/c']);
      await waitFor(() => expect(focusedRecent()).toBe('/x/b'));
    });

    it('最后一项 → 上一项;删空 → 「打开文件夹…」', async () => {
      const stubs = registerStubs([{ id: 'workbench.action.files.openFolder' }]);
      try {
        installMissing('/x/gone');
        useWorkspaceStore.setState({ root: null, recentRoots: ['/x/a', '/x/gone'] });
        const { container } = render(<WelcomePage />);
        await removeViaPrompt(container, '/x/gone');
        await waitFor(() => expect(focusedRecent()).toBe('/x/a'));

        installMissing('/x/a');
        await removeViaPrompt(container, '/x/a');
        await waitFor(() =>
          expect(document.activeElement).toBe(container.querySelector('[data-welcome-start="open-folder"]')),
        );
      } finally {
        stubs.dispose();
      }
    });
  });

  it('「更多…」执行打开最近的文件夹命令(带快捷键);没有最近文件夹 → 提示,无「更多…」', () => {
    const stubs = registerStubs([{ id: 'workbench.action.openRecent', hotkey: 'ctrl+r' }]);
    try {
      useWorkspaceStore.setState({ root: null, recentRoots: ['/a/x'] });
      const { container, rerender } = render(<WelcomePage />);
      const more = container.querySelector<HTMLElement>('[data-welcome-more-recent]')!;
      expect(more.textContent).toContain(t('welcome.recent.more'));
      expect(keycaps(more)).toEqual(['⌃', 'R']);
      fireEvent.click(more);
      expect(stubs.fns['workbench.action.openRecent']).toHaveBeenCalledTimes(1);

      act(() => useWorkspaceStore.setState({ root: '/a/x', recentRoots: ['/a/x'] }));
      rerender(<WelcomePage />);
      expect(container.querySelector('[data-welcome-recent]')).toBeNull();
      expect(container.querySelector('[data-welcome-more-recent]')).toBeNull();
      expect(container.textContent).toContain(t('welcome.recent.empty'));
    } finally {
      stubs.dispose();
    }
  });
});

describe('欢迎页 · Agent 终端与 MCP', () => {
  it('说明文字 +「复制 MCP 配置」按钮(可访问名固定)+ 结果 live region;文档命令注册后出现「文档」并执行它', () => {
    const { container } = render(<WelcomePage />);
    expect(container.textContent).toContain(t('welcome.agents.title'));
    expect(container.textContent).toContain(t('welcome.agents.body'));
    const copy = container.querySelector<HTMLElement>('[data-welcome-copy-mcp]')!;
    expect(copy.getAttribute('aria-label')).toBe(t('statusbar.mcp.copy'));
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    // 不点复制:真实环境会写系统剪贴板
    expect(container.querySelector('[data-welcome-docs]')).toBeNull();
    let stubs!: ReturnType<typeof registerStubs>;
    act(() => {
      stubs = registerStubs([{ id: OPEN_DOCUMENTATION_COMMAND_ID }]);
    });
    try {
      fireEvent.click(container.querySelector('[data-welcome-docs]')!);
      expect(stubs.fns[OPEN_DOCUMENTATION_COMMAND_ID]).toHaveBeenCalledTimes(1);
    } finally {
      stubs.dispose();
    }
  });
});

describe('欢迎页 · 启动时显示欢迎页', () => {
  it('开关与设置双向同步:默认勾选;取消 → none;再勾选 → 删掉覆盖;设置页改值 → 开关跟随;点标签同样切换', () => {
    bootCorePlugins();
    render(<WelcomePage />);
    const sw = screen.getByRole('switch', { name: t('welcome.show_on_startup') });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    expect(useSettingsValuesStore.getState().values[STARTUP_EDITOR]).toBe('none');
    expect(sw.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByText(t('welcome.show_on_startup')));
    expect(Object.hasOwn(useSettingsValuesStore.getState().values, STARTUP_EDITOR)).toBe(false);
    expect(sw.getAttribute('aria-checked')).toBe('true');
    act(() => useSettingsValuesStore.getState().setValue(STARTUP_EDITOR, 'none'));
    expect(sw.getAttribute('aria-checked')).toBe('false');
  });
});

describe('欢迎页 · 结构与三语', () => {
  it('标题 Continuo;三个分区有标题(region 名);页面根是面板焦点落点', () => {
    const { container } = render(<WelcomePage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Continuo');
    for (const key of ['welcome.start.title', 'welcome.recent.title', 'welcome.agents.title'] as const) {
      expect(screen.getByRole('region', { name: t(key) })).toBeDefined();
    }
    const root = container.querySelector<HTMLElement>('[data-welcome-page]')!;
    expect(root.tabIndex).toBe(-1);
    expect(root.matches('[data-editor-focus-target]')).toBe(true);
  });

  it('文案三语齐全且各不相同(非回退英文)', () => {
    const keys = Object.keys(en).filter((k) => k.startsWith('welcome.') || k.startsWith('settings.general.startup_editor'));
    expect(keys.length).toBeGreaterThan(10);
    for (const k of [...keys, 'panels.welcome.title', 'commands.help.welcome.title', 'commands.help.category', 'menu.help.welcome'] as const) {
      const key = k as keyof typeof en;
      expect(zh[key], k).toBeTruthy();
      expect(ko[key], k).toBeTruthy();
      expect(zh[key], k).not.toBe(en[key]);
      expect(ko[key], k).not.toBe(en[key]);
    }
  });
});
