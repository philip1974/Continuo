// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, cleanup, act, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// getMgr 配置「假 manager」;UI 经 getUserPluginManager 拿到的是包成可订阅形态的那一个。
const { getMgr } = vi.hoisted(() => ({ getMgr: vi.fn() }));
vi.mock('../../plugins/PluginManager', async () => {
  const { asSubscribableManager } = await import('./fake-user-plugin-manager');
  return {
    getUserPluginManager: () => asSubscribableManager(getMgr()),
    setUserPluginManager: vi.fn(),
  };
});

import { notifyUserPluginListChanged } from './fake-user-plugin-manager';

vi.mock('../../plugins/permissions/co-permission-store', () => ({
  getUserPermissionStore: vi.fn(),
  setUserPermissionStore: vi.fn(),
}));

import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { setLocale as setI18nLocale } from '@/i18n';
import { zh } from '../../../electron/shared/i18n-locales/zh';
import {
  PluginsTabContent,
  collectContributionSamples,
  formatContributionSamples,
  hasPluginId,
  hasPluginVersion,
  pluginsTabRowClassName,
} from '../../plugins/settings/PluginsTabContent';
import { coApp } from '../../plugins/co-app';
import { CommandRegistry } from '../../plugins/registries/CommandRegistry';
import { PanelRegistry } from '../../plugins/registries/PanelRegistry';
import { StatusBarRegistry } from '../../plugins/registries/StatusBarRegistry';
import { RibbonRegistry } from '../../plugins/registries/RibbonRegistry';
import { SettingTabRegistry } from '../../plugins/registries/SettingTabRegistry';
import { EditorActionRegistry } from '../../plugins/registries/EditorActionRegistry';
import { ExplorerDecoratorRegistry } from '../../plugins/registries/ExplorerDecoratorRegistry';
import { SettingItemRegistry } from '../../plugins/registries/SettingItemRegistry';
import { ExplorerContextMenuRegistry } from '../../plugins/registries/ExplorerContextMenuRegistry';
import { getUserPermissionStore } from '../../plugins/permissions/co-permission-store';
import type { InvalidPluginItem, PluginListItem } from '../../plugins/PluginManager';
import { _resetPendingInstallsForTest } from '../../plugins/pending-installs-store';
import { _resetInstallOpsForTest } from '../../plugins/install-ops-store';
import { useSettingsStore } from '../../plugins/settings/store';
import { announcedTexts, resetAnnouncer } from '../_helpers/announced';

const getPerm = getUserPermissionStore as unknown as ReturnType<typeof vi.fn>;

interface FakeManager {
  listAll: () => readonly PluginListItem[];
  listInvalid?: () => readonly InvalidPluginItem[];
  enable?: ReturnType<typeof vi.fn>;
  disable?: ReturnType<typeof vi.fn>;
  reload?: ReturnType<typeof vi.fn>;
  uninstall?: ReturnType<typeof vi.fn>;
}

function plugin(over: Partial<PluginListItem> & { id: string }): PluginListItem {
  const base: PluginListItem = {
    id: over.id,
    manifest: {
      id: over.id,
      name: over.id,
      version: '0.1.0',
      ...(over.manifest ?? {}),
    } as never,
    status: 'disabled',
  } as PluginListItem;
  return { ...base, ...over } as PluginListItem;
}

function installPluginsApi(installFromGit: ReturnType<typeof vi.fn>): void {
  Object.defineProperty(window, 'api', {
    value: { plugins: { installFromGit } },
    writable: true,
    configurable: true,
  });
  captureLmApi();
}

beforeEach(() => {
  resetAnnouncer();
  _resetLmApiForTest();
  // 隔离 registries
  (coApp as { panels: PanelRegistry }).panels = new PanelRegistry();
  (coApp as { commands: CommandRegistry }).commands = new CommandRegistry();
  (coApp as { statusBar: StatusBarRegistry }).statusBar = new StatusBarRegistry();
  (coApp as { ribbon: RibbonRegistry }).ribbon = new RibbonRegistry();
  (coApp as { settingTabs: SettingTabRegistry }).settingTabs = new SettingTabRegistry();
  (coApp as { editorActions: EditorActionRegistry }).editorActions = new EditorActionRegistry();
  (coApp as { explorerDecorators: ExplorerDecoratorRegistry }).explorerDecorators =
    new ExplorerDecoratorRegistry();
  (coApp as { settingItems: SettingItemRegistry }).settingItems = new SettingItemRegistry();
  (coApp as { explorerContextMenu: ExplorerContextMenuRegistry }).explorerContextMenu =
    new ExplorerContextMenuRegistry();
  getMgr.mockReturnValue(null);
  getPerm.mockReturnValue(null);
  _resetPendingInstallsForTest(); // 待重启记录是会话级模块 store,用例间隔离
  _resetInstallOpsForTest(); // 进行中 / 结果消息 / 待确认同为会话级 store
});

afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
  vi.restoreAllMocks();
});

describe('PluginsTabContent — 贡献点统计', () => {
  it('空贡献 samples / permissions fallback 使用稳定空数组', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/plugins/settings/PluginsTabContent.tsx'),
      'utf-8',
    );

    expect(src).toContain('EMPTY_CONTRIBUTION_SAMPLES');
    expect(src).toContain('EMPTY_DECLARED_PERMISSIONS');
    expect(src).not.toContain('samples: []');
    expect(src).not.toContain('permEditTarget?.manifest.permissions ?? []');
  });

  it('列表行 className 不通过数组 join 重建', () => {
    const joinSpy = vi.spyOn(Array.prototype, 'join');

    try {
      // flex-wrap:窄宽时第三方插件行的操作按钮换到下一行(见 settings-narrow-layout)。
      expect(pluginsTabRowClassName(false)).toContain('flex flex-wrap items-start gap-4 px-4 py-3 text-xs');
      expect(pluginsTabRowClassName(false)).not.toContain('border-t');
      expect(pluginsTabRowClassName(true)).toContain('border-t border-line/50');
      expect(joinSpy).not.toHaveBeenCalled();
    } finally {
      joinSpy.mockRestore();
    }
  });

  it('贡献点 samples 预分配收集,不调用 items.map', () => {
    const items = [
      { id: 'command.a', type: 'A' },
      { id: 'command.b', type: 'B' },
    ];
    const mapSpy = vi.spyOn(items, 'map');

    try {
      expect(collectContributionSamples(items, 'id')).toEqual(['command.a', 'command.b']);
      expect(mapSpy).not.toHaveBeenCalled();
    } finally {
      mapSpy.mockRestore();
    }
  });

  it('空贡献点 samples → 稳定空数组', () => {
    expect(collectContributionSamples([], 'id' as never)).toEqual([]);
    expect(collectContributionSamples([], 'id' as never)).toBe(
      collectContributionSamples([], 'id' as never),
    );
  });

  it('贡献点 samples 文本在 snapshot 阶段预计算,render 不重复 join', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/plugins/settings/PluginsTabContent.tsx'),
      'utf-8',
    );

    expect(formatContributionSamples([])).toBe('—');
    expect(formatContributionSamples(['a'])).toBe('a');
    expect(formatContributionSamples(['a', 'b'])).toBe('a · b');
    expect(src).toContain('readonly samplesText: string;');
    expect(src).not.toContain('readonly samples: readonly string[];');
    expect(src).toContain('samplesText: formatContributionSamples(samples)');
    expect(src).toContain('{row.samplesText}');
    expect(src).not.toContain("row.samples.join(' · ')");
  });

  it('插件存在性检查单趟扫描,不调用 plugins.some', () => {
    const plugins = [
      plugin({ id: 'alpha', manifest: { id: 'alpha', version: '1.0.0' } as never }),
      plugin({ id: 'beta', manifest: { id: 'beta', version: '2.0.0' } as never }),
    ];
    const someSpy = vi.spyOn(plugins, 'some');

    try {
      expect(hasPluginId(plugins, 'beta')).toBe(true);
      expect(hasPluginId(plugins, 'missing')).toBe(false);
      expect(hasPluginVersion(plugins, 'beta', '2.0.0')).toBe(true);
      expect(hasPluginVersion(plugins, 'beta', '1.0.0')).toBe(false);
      expect(someSpy).not.toHaveBeenCalled();
    } finally {
      someSpy.mockRestore();
    }
  });

  it('空 registry → 9 行 count=0,samples=「—」', () => {
    const { container } = render(<PluginsTabContent />);
    expect(container.textContent).toContain('已注册贡献点');
    // 9 个 label
    for (const label of [
      '面板类型',
      '命令',
      '状态栏项',
      '功能区图标',
      '设置标签页',
      '设置项',
      '资源管理器装饰器',
      '资源管理器右键菜单',
      '编辑器操作',
    ]) {
      expect(container.textContent).toContain(label);
    }
  });

  it('注册命令 → count + samples 反映', () => {
    coApp.commands.register({
      id: 'plugin.cmd.alpha',
      title: 'Alpha',
      fn: vi.fn(),
    });
    const { container } = render(<PluginsTabContent />);
    expect(container.textContent).toContain('plugin.cmd.alpha');
  });

  // 打磨 R4:snapshot() 把 statusBar 左右两侧合并为一次局部快照统计。两侧各注册
  // 一项,samples 必须同时含左右 id(守护「合并 getBySide 不丢侧」)。
  it('statusBar 左右各注册 → samples 含两侧', () => {
    coApp.statusBar.register({
      id: 'sb.left.one',
      side: 'left',
      render: () => null,
    });
    coApp.statusBar.register({
      id: 'sb.right.one',
      side: 'right',
      render: () => null,
    });
    const { container } = render(<PluginsTabContent />);
    expect(container.textContent).toContain('sb.left.one');
    expect(container.textContent).toContain('sb.right.one');
  });

  it('statusBar 贡献统计直接复用 getAll 快照,不再按左右侧合并', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/plugins/settings/PluginsTabContent.tsx'),
      'utf-8',
    );

    expect(src).toContain('const statusItems = coApp.statusBar.getAll();');
    expect(src).not.toContain('coApp.statusBar.getBySide(');
  });

  it('动态注册 → useEffect subscribe 更新', () => {
    const { container } = render(<PluginsTabContent />);
    expect(container.textContent).not.toContain('plugin.late');
    act(() => {
      coApp.commands.register({
        id: 'plugin.late',
        title: 'L',
        fn: vi.fn(),
      });
    });
    expect(container.textContent).toContain('plugin.late');
  });

  // 设置项(addSettingItem)与资源管理器右键菜单(registerExplorerContextMenuItem)同样是插件贡献点:同口径统计(count + id 示例)。
  it('设置项 / 资源管理器右键菜单 → 各一行 count + id 示例,动态注册同步更新', () => {
    const { getByText } = render(<PluginsTabContent />);
    const row = (label: string) => getByText(label, { selector: 'div' }).parentElement!;
    expect(row('设置项').textContent).toContain('0');
    expect(row('资源管理器右键菜单').textContent).toContain('0');
    act(() => {
      coApp.settingItems.register({ id: 'acme.flag', category: 'general', title: 'Flag', type: 'boolean', default: false });
      coApp.explorerContextMenu.register({ id: 'acme.ctx', label: 'Ctx', fn: () => {} });
    });
    expect(row('设置项').textContent).toContain('1');
    expect(row('设置项').textContent).toContain('acme.flag');
    expect(row('资源管理器右键菜单').textContent).toContain('1');
    expect(row('资源管理器右键菜单').textContent).toContain('acme.ctx');
  });

  it('动态注册 Explorer decorator → 贡献统计同步更新', () => {
    const { getByText } = render(<PluginsTabContent />);
    const row = () => getByText('资源管理器装饰器').parentElement!;

    expect(row().textContent).toContain('0');
    act(() => {
      coApp.explorerDecorators.register(() => null);
    });
    expect(row().textContent).toContain('1');
  });
});

describe('PluginsTabContent — 内置插件', () => {
  it('显示 4 条 core.* 内置插件', () => {
    const { container } = render(<PluginsTabContent />);
    expect(container.textContent).toContain('core.editor');
    expect(container.textContent).toContain('core.terminal');
    expect(container.textContent).toContain('core.output');
    expect(container.textContent).toContain('core.plugins');
  });

  // i18n:内置插件名走 catalog(zh 不再显示 Editor / Terminal / Output);第三方插件仍显示 manifest 名。
  it('内置插件名按当前语言显示(zh:编辑器 / 终端 / 输出 / 插件管理)', () => {
    const { container } = render(<PluginsTabContent />);
    const builtin = container.querySelector('[data-plugins-section="builtin"]')!;
    const names = Array.from(builtin.querySelectorAll('.text-sm.font-medium')).map((n) => n.textContent);
    expect(names).toEqual(['编辑器', '终端', '输出', '插件管理']);
  });

  it('切到 en → Editor / Terminal / Output / Plugin management', () => {
    act(() => setI18nLocale('en'));
    try {
      const { container } = render(<PluginsTabContent />);
      const builtin = container.querySelector('[data-plugins-section="builtin"]')!;
      const names = Array.from(builtin.querySelectorAll('.text-sm.font-medium')).map((n) => n.textContent);
      expect(names).toEqual(['Editor', 'Terminal', 'Output', 'Plugin management']);
    } finally {
      act(() => setI18nLocale('zh'));
    }
  });
});

describe('PluginsTabContent — 第三方插件:空态', () => {
  it('mgr=null → 「暂无第三方插件」', () => {
    installPluginsApi(vi.fn());
    const { container } = render(<PluginsTabContent />);
    // topic-20: 文案改 '暂无用户插件'
    expect(container.textContent).toContain('暂无用户插件');
  });

  it('mgr.listAll()=[] → 「暂无第三方插件」', () => {
    installPluginsApi(vi.fn());
    const fakeMgr: FakeManager = { listAll: () => [] };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    // topic-20: 文案改 '暂无用户插件'
    expect(container.textContent).toContain('暂无用户插件');
  });
  // 空态给下一步(VSCode 扩展视图空态引导去市场):「浏览插件市场」切到 core.marketplace 设置页签。
  it('空态有「浏览插件市场」按钮 → 切到插件市场页签', () => {
    installPluginsApi(vi.fn());
    getMgr.mockReturnValue({ listAll: () => [] } satisfies FakeManager);
    useSettingsStore.setState({ activeTabId: 'core.plugins' });
    const { getByRole } = render(<PluginsTabContent />);
    fireEvent.click(getByRole('button', { name: zh['plugins_tab.user.browse_marketplace'] }));
    expect(useSettingsStore.getState().activeTabId).toBe('core.marketplace');
  });

  it('有用户插件时不显示「浏览插件市场」空态按钮', () => {
    installPluginsApi(vi.fn());
    getMgr.mockReturnValue({ listAll: () => [plugin({ id: 'p1' })] } satisfies FakeManager);
    const { queryByRole } = render(<PluginsTabContent />);
    expect(queryByRole('button', { name: zh['plugins_tab.user.browse_marketplace'] })).toBeNull();
  });

  // 用户真正要管理的是自己装的插件(VSCode 扩展视图「已安装」在最上):用户插件区排在贡献点统计 / 内置清单(自检信息)之前。
  it('用户插件区排在贡献点统计与内置插件清单之前', () => {
    installPluginsApi(vi.fn());
    const { container } = render(<PluginsTabContent />);
    const order = [...container.querySelectorAll('[data-plugins-section]')].map((el) => el.getAttribute('data-plugins-section'));
    expect(order).toEqual(['user', 'contributions', 'builtin']);
  });
});

describe('PluginsTabContent — 无效插件行(BDD: plugin-dev-experience)', () => {
  it('准入失败的目录显示为只读行:名称 / id / 「无效」标记 / 文件夹 / 本地化原因(data-code,非 live region)/ 修好即生效的提示', () => {
    installPluginsApi(vi.fn());
    getMgr.mockReturnValue({
      listAll: () => [],
      listInvalid: () => [
        {
          dir: 'com.bad',
          id: 'com.bad',
          name: 'Bad Plugin',
          version: '0.1.0',
          error: { code: 'INCOMPATIBLE_VERSION', message: 'raw', params: { required: '9.0.0', current: '1.0.0' } },
        },
      ],
    });
    const { container } = render(<PluginsTabContent />);
    const row = container.querySelector('[data-plugin-invalid="com.bad"]')!;
    expect(row).not.toBeNull();
    const text = row.textContent ?? '';
    expect(text).toContain('Bad Plugin');
    expect(text).toContain('com.bad');
    expect(text).toContain('无效');
    expect(text).toContain('文件夹：plugins/com.bad/');
    expect(text).toContain('无需重启');
    const reason = row.querySelector('[data-code]')!;
    expect(reason.getAttribute('data-code')).toBe('INCOMPATIBLE_VERSION');
    expect(reason.textContent).toBe('需要 Continuo 9.0.0 或更高版本（当前：1.0.0）');
    // 失败播报只由 PluginFailureNotifier 的通知负责:行内原因是静态说明,每次打开插件页都重新警报会与通知重复。
    expect(row.querySelector('[role=alert],[role=status],[aria-live]')).toBeNull();
    expect(row.querySelector('button')).toBeNull(); // 只读:修好后自动登记
    expect(container.textContent).not.toContain('暂无第三方插件'); // 有无效行时不是空态
  });
});

describe('PluginsTabContent — 第三方插件:列表渲染', () => {
  it('enabled / disabled / failed 三种状态显不同按钮', () => {
    installPluginsApi(vi.fn());
    const fakeMgr: FakeManager = {
      listAll: () => [
        plugin({ id: 'a', status: 'enabled' }),
        plugin({ id: 'b', status: 'disabled' }),
        plugin({ id: 'c', status: 'failed', error: { code: 'EBOOM', message: 'kaput' } }),
      ],
    };
    getMgr.mockReturnValue(fakeMgr);

    const { container } = render(<PluginsTabContent />);
    const textContent = container.textContent ?? '';
    // enabled → 「禁用」
    expect(textContent).toContain('禁用');
    // disabled & failed 都有「启用」
    const enableBtns = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).filter(
      (b) => b.textContent === '启用',
    );
    expect(enableBtns.length).toBe(2);
    // failed 行有 error(本地化文案,原始 code 只在 data-code;BDD: plugin-failure-notify)
    expect(textContent).toContain('激活失败：kaput');
    expect(textContent).not.toContain('EBOOM');
    expect(container.querySelector('[data-code="EBOOM"]')).not.toBeNull();
    // failed 行也可禁用(enabled + failed 两行各一个「禁用」)
    const disableBtns = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).filter(
      (b) => b.textContent === '禁用',
    );
    expect(disableBtns.length).toBe(2);
  });

  // a11y(A95,A94 同族):Plugins Git URL 安装 loading 须 aria-busy + 视觉隐藏 role=status 播报。
  it('a11y · Git URL 安装 loading → 按钮 aria-busy + role=status 播报安装中', async () => {
    const installFromGit = vi.fn().mockReturnValue(new Promise(() => {})); // 永不 resolve
    installPluginsApi(installFromGit);
    getMgr.mockReturnValue({ listAll: () => [] });
    const { container } = render(<PluginsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/u/p.git' } });
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '安装',
      )!,
    );
    await waitFor(() => {
      const busy = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.getAttribute('aria-busy') === 'true',
      );
      expect(busy).toBeDefined();
    });
    const statuses = Array.from(container.querySelectorAll('[role=status]'));
    expect(statuses.some((s) => (s.textContent ?? '').includes('安装中'))).toBe(true);
  });

  // a11y(A75,A2 同族):多插件行的操作按钮可见文本通用(都叫「卸载/禁用」),须 aria-label
  // 含插件名以区分,否则 SR 用户导航时无法知道操作哪个插件(误操作风险)。
  it('a11y · 行操作按钮 aria-label 含插件名(多行可区分)', () => {
    installPluginsApi(vi.fn());
    const fakeMgr: FakeManager = {
      listAll: () => [
        plugin({ id: 'alpha', status: 'enabled' }),
        plugin({ id: 'beta', status: 'enabled' }),
      ],
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    const labels = Array.from(container.querySelectorAll('button'))
      .map((b) => b.getAttribute('aria-label') ?? '')
      .filter((l) => l.includes('卸载'));
    // 两个卸载按钮各含各自插件名,可区分
    expect(labels.some((l) => l.includes('alpha'))).toBe(true);
    expect(labels.some((l) => l.includes('beta'))).toBe(true);
  });

  // a11y:插件失败由 PluginFailureNotifier 的通知播报一次(VSCode 扩展列表同样不作 live region);行内原因是静态说明,
  // 若是 role=alert,每次打开 / 切回插件页都重新警报且与通知重复。
  it('a11y · 插件 error → 显示本地化原因,不在 live region', () => {
    installPluginsApi(vi.fn());
    const fakeMgr: FakeManager = {
      listAll: () => [
        plugin({ id: 'c', status: 'failed', error: { code: 'EBOOM', message: 'kaput' } }),
      ],
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    const reason = container.querySelector('[data-code="EBOOM"]');
    expect(reason).not.toBeNull();
    expect(reason!.textContent).toContain('kaput');
    expect(container.querySelector('[role=alert],[aria-live]')).toBeNull();
  });

  // a11y:部分授权等 warning 是插件当前状态的静态说明(VSCode 扩展列表的状态 / 警告不作 live region),随行一起出现的
  // role=status 多数读屏也不播 → 不带 live 属性。
  it('a11y · 插件 warning → 静态说明,不带 live 属性', () => {
    installPluginsApi(vi.fn());
    const fakeMgr: FakeManager = {
      listAll: () => [
        plugin({
          id: 'a',
          status: 'enabled',
          warning: {
            code: 'plugins_tab.warning.partial_grant',
            params: { granted: 'fs', denied: 'network' },
          },
        }),
      ],
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    const warn = container.querySelector('[data-plugin-warning]');
    expect(warn?.textContent).toContain('部分授权');
    expect(warn!.matches('[role], [aria-live]')).toBe(false);
    // a11y(A84):⚠ 装饰符号须在 aria-hidden span 内,读屏不读成符号名。
    const warnSign = warn!.querySelector('span[aria-hidden="true"]');
    expect(warnSign).not.toBeNull();
    expect(warnSign!.textContent).toContain('⚠');
  });

  // i18n(I4):error 结构化后,catalog 收录的 code(NO_DEFAULT_EXPORT)按 locale 渲染本地化
  // 文案;未收录 code 保留旧 `code: message` 格式。验证 en/zh 各显对应语言,不泄漏中文到 en。
  it('failed error code 在 catalog(NO_DEFAULT_EXPORT)→ 按 locale 渲染本地化', () => {
    installPluginsApi(vi.fn());
    const fakeMgr: FakeManager = {
      listAll: () => [
        plugin({
          id: 'a',
          status: 'failed',
          error: {
            code: 'NO_DEFAULT_EXPORT',
            message: 'Plugin a has no default export', // fallback,不应被显示
          },
        }),
      ],
    };
    getMgr.mockReturnValue(fakeMgr);
    // 默认 zh
    const zh = render(<PluginsTabContent />);
    expect(zh.container.textContent).toContain('没有 export default');
    cleanup();
    // en
    setI18nLocale('en');
    try {
      const en = render(<PluginsTabContent />);
      expect(en.container.textContent).toContain('no default export');
      expect(en.container.textContent).not.toContain('没有');
    } finally {
      setI18nLocale('zh');
    }
  });

  // i18n(I4 → plugin-failure-notify):权限被拒显示本地化「所需权限已被拒绝:…」,不再给用户看 `PERMISSION_DENIED: …`。
  it('PERMISSION_DENIED → 本地化文案带被拒权限,不显示原始 code', () => {
    installPluginsApi(vi.fn());
    const fakeMgr: FakeManager = {
      listAll: () => [
        plugin({
          id: 'a',
          status: 'failed',
          error: { code: 'PERMISSION_DENIED', message: 'fs, network', params: { perms: 'fs, network' } },
        }),
      ],
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    expect(container.textContent).not.toContain('PERMISSION_DENIED');
    expect(container.textContent).toContain('所需权限已被拒绝：文件系统和网络访问');
  });

  it('manifest.permissions 非空 + permStore 存在 → 显「权限」按钮', () => {
    installPluginsApi(vi.fn());
    const fakeMgr: FakeManager = {
      listAll: () => [
        plugin({
          id: 'a',
          status: 'enabled',
          manifest: {
            id: 'a',
            name: 'A',
            version: '0.1.0',
            permissions: ['fs'],
          } as never,
        }),
      ],
    };
    getMgr.mockReturnValue(fakeMgr);
    getPerm.mockReturnValue({
      get: vi.fn().mockResolvedValue([]),
      grant: vi.fn(),
      deny: vi.fn(),
      clearDenied: vi.fn(),
    });
    const { container } = render(<PluginsTabContent />);
    const permBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === '权限',
    );
    expect(permBtn).toBeDefined();
  });

  // race(R102):权限编辑弹窗打开期间该插件被卸载(列表变化后从 listAll 消失)→ 弹窗自动关闭,
  // 防保存把已卸载插件的 ghost 权限写回。
  it('打开权限弹窗后插件被卸载(列表变化通知)→ 弹窗自动关闭', async () => {
    vi.useFakeTimers();
    try {
      installPluginsApi(vi.fn());
      let live: PluginListItem[] = [
        plugin({
          id: 'a',
          status: 'enabled',
          manifest: {
            id: 'a',
            name: 'A',
            version: '0.1.0',
            permissions: ['fs'],
          } as never,
        }),
      ];
      getMgr.mockReturnValue({ listAll: () => live });
      getPerm.mockReturnValue({
        get: vi.fn().mockResolvedValue([]),
        grant: vi.fn(),
        deny: vi.fn(),
        clearDenied: vi.fn(),
      });
      const { container } = render(<PluginsTabContent />);
      const permBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '权限',
      )!;
      act(() => {
        fireEvent.click(permBtn);
      });
      // 弹窗已开(标题渲染)
      expect(document.querySelector('.wm-modal-content')).toBeTruthy();

      // 另一窗口卸载了插件 a → manager 通知列表变化,listAll 不再含 a
      live = [];
      await act(async () => {
        notifyUserPluginListChanged();
      });

      // 弹窗因 permEditTarget 从 live 列表消失而自动关闭
      expect(document.querySelector('.wm-modal-content')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('manifest.permissions 空 → 不显「权限」按钮', () => {
    installPluginsApi(vi.fn());
    const fakeMgr: FakeManager = {
      listAll: () => [plugin({ id: 'a', status: 'enabled' })],
    };
    getMgr.mockReturnValue(fakeMgr);
    getPerm.mockReturnValue({
      get: vi.fn(),
      grant: vi.fn(),
      deny: vi.fn(),
      clearDenied: vi.fn(),
    });
    const { container } = render(<PluginsTabContent />);
    expect(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '权限',
      ),
    ).toBeUndefined();
  });

  // i18n(I3):warning 改结构化 {code, params},renderer 经 catalog 渲染(默认测试 locale=zh)。
  it('warning 文案显示(结构化 → catalog 渲染)', () => {
    installPluginsApi(vi.fn());
    const fakeMgr: FakeManager = {
      listAll: () => [
        plugin({
          id: 'a',
          status: 'enabled',
          warning: {
            code: 'plugins_tab.warning.partial_grant',
            params: { granted: 'fs', denied: 'network' },
          },
        }),
      ],
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    // zh catalog: '部分授权:已授 {granted};未授 {denied}'
    // 权限用授权弹窗同款本地化名称,不显示内部键名。
    expect(container.textContent).toContain('部分授权：已授 文件系统；未授 网络访问');
  });

  // i18n(I3):locale=en 时 partial-grant warning 用英文 catalog,不泄漏中文(manager 不再拼中文)。
  it('warning locale=en → 英文 catalog 文案,不泄漏中文', () => {
    setI18nLocale('en');
    try {
      installPluginsApi(vi.fn());
      const fakeMgr: FakeManager = {
        listAll: () => [
          plugin({
            id: 'a',
            status: 'enabled',
            warning: {
              code: 'plugins_tab.warning.partial_grant',
              params: { granted: 'fs', denied: 'network' },
            },
          }),
        ],
      };
      getMgr.mockReturnValue(fakeMgr);
      const { container } = render(<PluginsTabContent />);
      // en catalog: 'Partial grant — granted: {granted}; not granted: {denied}'
      expect(container.textContent).toContain('Partial grant');
      expect(container.textContent).not.toContain('部分授权');
    } finally {
      setI18nLocale('zh');
    }
  });
});

describe('PluginsTabContent — 启用/禁用/重载', () => {
  it('点禁用 → mgr.disable(id)', async () => {
    installPluginsApi(vi.fn());
    const disable = vi.fn().mockResolvedValue(undefined);
    const fakeMgr: FakeManager = {
      listAll: () => [plugin({ id: 'a', status: 'enabled' })],
      disable,
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    const btn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === '禁用',
    )!;
    fireEvent.click(btn);
    await waitFor(() => {
      expect(disable).toHaveBeenCalledWith('a');
    });
  });

  it('点启用 → mgr.enable(id)', async () => {
    installPluginsApi(vi.fn());
    const enable = vi.fn().mockResolvedValue(undefined);
    const fakeMgr: FakeManager = {
      listAll: () => [plugin({ id: 'b', status: 'disabled' })],
      enable,
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '启用',
      )!,
    );
    await waitFor(() => {
      expect(enable).toHaveBeenCalledWith('b');
    });
  });

  it('点重载 → mgr.reload(id)', async () => {
    installPluginsApi(vi.fn());
    const reload = vi.fn().mockResolvedValue(undefined);
    const fakeMgr: FakeManager = {
      listAll: () => [plugin({ id: 'a', status: 'enabled' })],
      reload,
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '重载',
      )!,
    );
    await waitFor(() => {
      expect(reload).toHaveBeenCalledWith('a');
    });
  });

  it('启用抛错 → console.warn,UI 不抛', async () => {
    installPluginsApi(vi.fn());
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const enable = vi.fn().mockRejectedValue(new Error('permission denied'));
    const fakeMgr: FakeManager = {
      listAll: () => [plugin({ id: 'b', status: 'disabled' })],
      enable,
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '启用',
      )!,
    );
    await waitFor(() => {
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('enable'), expect.any(Error));
    });
    // a11y(A47):生命周期操作失败须显示并经常驻播报区 assertive 播报,不只 console.warn。
    await waitFor(() => {
      expect(container.textContent).toContain('permission denied');
      expect(announcedTexts('assertive').some((a) => a.includes('permission denied'))).toBe(true);
    });
  });
});

// 对齐 VSCode 扩展页:点「禁用 / 启用」后按钮切换,焦点仍在该行的切换按钮上,不掉到 body。
describe('PluginsTabContent — 启用/禁用后焦点', () => {
  function toggleSetup(initial: PluginListItem['status'], error?: PluginListItem['error']) {
    installPluginsApi(vi.fn());
    let status = initial;
    const set = (next: PluginListItem['status']) => async () => {
      status = next;
      notifyUserPluginListChanged();
    };
    getMgr.mockReturnValue({
      listAll: () => [plugin({ id: 'a', status, ...(status === 'failed' && error ? { error } : {}) })],
      enable: vi.fn(set('enabled')),
      disable: vi.fn(set('disabled')),
    });
    const utils = render(<PluginsTabContent />);
    const button = (text: string) =>
      Array.from(utils.container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === text);
    return { ...utils, button };
  }

  it('启用中点「禁用」→ 焦点落在同一行变出的「启用」', async () => {
    const { button } = toggleSetup('enabled');
    const disable = button('禁用')!;
    disable.focus();
    fireEvent.click(disable);
    await waitFor(() => expect(button('启用')).toBeDefined());
    await waitFor(() => expect(document.activeElement).toBe(button('启用')));
  });

  it('已禁用点「启用」→ 焦点落在「禁用」', async () => {
    const { button } = toggleSetup('disabled');
    const enable = button('启用')!;
    enable.focus();
    fireEvent.click(enable);
    await waitFor(() => expect(button('启用')).toBeUndefined());
    await waitFor(() => expect(document.activeElement).toBe(button('禁用')));
  });

  it('失败后点「启用」重试成功 → 「启用」消失,焦点落在「禁用」', async () => {
    const { button } = toggleSetup('failed', { code: 'EBOOM', message: 'kaput' });
    const retry = button('启用')!;
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(button('启用')).toBeUndefined());
    await waitFor(() => expect(document.activeElement).toBe(button('禁用')));
  });

  it('焦点已被移到别处 → 不抢', async () => {
    const { button, container } = toggleSetup('enabled');
    const input = container.querySelector('input')!;
    fireEvent.click(button('禁用')!);
    input.focus();
    await waitFor(() => expect(button('启用')).toBeDefined());
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(document.activeElement).toBe(input);
  });
});

describe('PluginsTabContent — Git URL 安装', () => {
  it('输入空 → 安装按钮 disabled', () => {
    installPluginsApi(vi.fn());
    const { container } = render(<PluginsTabContent />);
    const installBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === '安装',
    )!;
    expect(installBtn.disabled).toBe(true);
  });

  it('输入合法 URL + 安装成功 → installMsg + pendingInstall', async () => {
    const installFromGit = vi.fn().mockResolvedValue({
      ok: true,
      data: { id: 'p.x', name: 'Plugin X', version: '1.0.0' },
    });
    installPluginsApi(installFromGit);
    const { container } = render(<PluginsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, {
      target: { value: 'https://github.com/me/plugin.git' },
    });
    const installBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === '安装',
    )!;
    fireEvent.click(installBtn);

    await waitFor(() => {
      expect(installFromGit).toHaveBeenCalledWith('https://github.com/me/plugin.git');
    });
    // installFromGit 是 mockResolvedValue,resolve 进 microtask + React 重渲染
    // 还要再一个 tick;不能只等 mock 被调,得 waitFor 直到 UI 反映安装完成
    // 文案。否则在 ubuntu runner 时序紧时会抢输 race(本地 mac 多数赢)。
    await waitFor(() => {
      expect(container.textContent).toContain('已安装 Plugin X v1.0.0');
    });
    expect(container.textContent).toContain('p.x');
    // gitUrl 清空
    expect(input.value).toBe('');
    // a11y(A42):安装成功结果须经常驻播报区 polite 主动播报(见 result-message)。
    expect(announcedTexts('polite').some((s) => s.includes('已安装 Plugin X'))).toBe(true);
  });

  it('安装成功后该插件被卸载(如其它窗口)→ 不再显示「已安装 Plugin X v1.0.0」', async () => {
    let list: PluginListItem[] = [];
    getMgr.mockReturnValue({ listAll: () => list });
    installPluginsApi(vi.fn().mockResolvedValue({ ok: true, data: { id: 'p.x', name: 'Plugin X', version: '1.0.0' } }));
    const { container } = render(<PluginsTabContent />);
    fireEvent.change(container.querySelector('input') as HTMLInputElement, {
      target: { value: 'https://github.com/me/plugin.git' },
    });
    fireEvent.click(Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装')!);
    await waitFor(() => expect(container.textContent).toContain('已安装 Plugin X v1.0.0'));
    act(() => {
      list = [plugin({ id: 'p.x', status: 'enabled', manifest: { version: '1.0.0' } as never })];
      notifyUserPluginListChanged();
    });
    expect(container.textContent).toContain('已安装 Plugin X v1.0.0');
    act(() => {
      list = [];
      notifyUserPluginListChanged();
    });
    expect(container.textContent).not.toContain('已安装 Plugin X v1.0.0');
  });

  // 落地(进入插件列表)即从待重启记录摘除(pending-installs-store 订阅列表变化执行 pruneLandedPendingMap):只过滤不摘除时,卸载后过滤重新成立,
  // 「已安装,重启后加载」幽灵行回来。
  it('待重启插件落地后再卸载 → 不再出现幽灵待重启行', async () => {
    let list: PluginListItem[] = [];
    const setList = (next: PluginListItem[]) => {
      list = next;
      notifyUserPluginListChanged();
    };
    getMgr.mockReturnValue({ listAll: () => list });
    const installFromGit = vi.fn().mockResolvedValue({
      ok: true,
      data: { id: 'p.ghost', name: 'Ghost', version: '1.0.0' },
    });
    installPluginsApi(installFromGit);
    const { container } = render(<PluginsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/me/ghost.git' } });
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装')!,
    );
    await waitFor(() => expect(container.textContent).toContain('p.ghost'));

    act(() => setList([plugin({ id: 'p.ghost' })])); // watcher 扫到 → 落地
    act(() => setList([])); // 卸载
    expect(container.textContent).not.toContain('p.ghost');
  });

  // 覆盖重装已在列表的 id:不记待重启(plugins 引用不变,摘除 effect 不会跑);随后在 watcher 扫描前卸载 → 不得出现幽灵行。
  it('覆盖重装已在列表的插件后立即卸载 → 无幽灵待重启行', async () => {
    let list: PluginListItem[] = [plugin({ id: 'p.dup' })];
    getMgr.mockReturnValue({ listAll: () => list });
    installPluginsApi(
      vi.fn().mockResolvedValue({ ok: true, data: { id: 'p.dup', name: 'Dup', version: '2.0.0' } }),
    );
    const { container } = render(<PluginsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/me/dup.git' } });
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装')!,
    );
    // 覆盖重装已在列表的插件:watcher 热重载即生效,提示「已更新 … 已重新加载」而非「已安装 … 已启用」,也不出待重启行。
    await waitFor(() => expect(container.textContent).toContain('已更新 Dup v2.0.0'));
    expect(container.textContent).not.toContain('已安装 Dup');
    expect(container.textContent).not.toContain('需重启 Continuo 才能加载');
    act(() => {
      list = [];
      notifyUserPluginListChanged();
    });
    expect(container.textContent).not.toContain('p.dup');
  });

  it('连续安装两个插件 → 两条待重启行都保留(后装的不顶掉先装的)', async () => {
    const installFromGit = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, data: { id: 'p.a', name: 'Plugin A', version: '1.0.0' } })
      .mockResolvedValueOnce({ ok: true, data: { id: 'p.b', name: 'Plugin B', version: '2.0.0' } });
    installPluginsApi(installFromGit);
    const { container } = render(<PluginsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    const installBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === '安装',
    )!;

    fireEvent.change(input, { target: { value: 'https://github.com/me/a.git' } });
    fireEvent.click(installBtn);
    await waitFor(() => expect(container.textContent).toContain('p.a'));

    fireEvent.change(input, { target: { value: 'https://github.com/me/b.git' } });
    fireEvent.click(installBtn);
    await waitFor(() => expect(container.textContent).toContain('p.b'));
    expect(container.textContent).toContain('p.a');
  });

  it('Git URL trim 只在输入变化后派生一次,点击安装复用结果', () => {
    const installFromGit = vi.fn().mockReturnValue(new Promise(() => {}));
    installPluginsApi(installFromGit);
    const { container } = render(<PluginsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    const installBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === '安装',
    )!;
    const trimSpy = vi.spyOn(String.prototype, 'trim');

    try {
      fireEvent.change(input, {
        target: { value: '  https://github.com/me/plugin.git  ' },
      });
      expect(installBtn.disabled).toBe(false);
      fireEvent.click(installBtn);

      expect(installFromGit).toHaveBeenCalledWith('https://github.com/me/plugin.git');
      expect(trimSpy).toHaveBeenCalledTimes(1);
    } finally {
      trimSpy.mockRestore();
    }
  });

  // 全新安装撞 EEXIST(别的窗口已装、本窗口列表里没有):三个安装入口同规则提示「已安装、重启后加载」(非错误),
  // 不报「文件已存在」。名称取 URL 的仓库名。
  it('Git 安装返回 EEXIST → 提示已安装、重启后加载(非错误)', async () => {
    installPluginsApi(vi.fn().mockResolvedValue({ ok: false, code: 'EEXIST', message: 'exists' }));
    const { container } = render(<PluginsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/x/my-plugin.git' } });
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装')!,
    );
    await waitFor(() => expect(container.textContent).toContain('my-plugin 已安装 — 若尚未出现在插件列表中'));
    expect(container.textContent).not.toContain('文件已存在');
    expect(announcedTexts('assertive').join('\n')).not.toContain('my-plugin');
    expect(announcedTexts('polite').some((s) => s.includes('my-plugin 已安装'))).toBe(true);
  });

  // EEXIST 带回 manifest(details):用插件名而非仓库名;已在本窗口列表 → 版本不同弹「覆盖并更新」确认,同版本提示已是最新
  //(对齐 VSCode:对已安装扩展再从 VSIX 安装即覆盖 / 更新)。
  describe('EEXIST 带回插件身份', () => {
    const EEXIST = { ok: false, code: 'EEXIST', message: 'exists', details: { id: 'acme.tools', name: 'Acme Tools', version: '1.1.0' } };
    const URL = 'https://github.com/x/acme-tools.git';
    function submit(container: HTMLElement): void {
      const input = container.querySelector('input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: URL } });
      fireEvent.click(
        Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装')!,
      );
    }
    const dialogButton = (text: string) =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('.wm-modal-content button')).find((b) => b.textContent === text);

    it('不在本窗口列表(其它窗口装的)→ 原提示,但用插件名', async () => {
      installPluginsApi(vi.fn().mockResolvedValue(EEXIST));
      const { container } = render(<PluginsTabContent />);
      submit(container);
      await waitFor(() => expect(container.textContent).toContain('Acme Tools 已安装 — 若尚未出现在插件列表中'));
      expect(container.textContent).not.toContain('acme-tools 已安装');
    });

    it('已在列表且版本不同 → 确认「覆盖并更新」;确认后 overwrite 安装并提示已更新,输入框清空', async () => {
      getMgr.mockReturnValue({
        listAll: () => [plugin({ id: 'acme.tools', status: 'enabled', enabledIntent: true, manifest: { id: 'acme.tools', name: 'Acme Tools', version: '1.0.0' } as never })],
      });
      const installFromGit = vi
        .fn()
        .mockResolvedValueOnce(EEXIST)
        .mockResolvedValueOnce({ ok: true, data: { id: 'acme.tools', name: 'Acme Tools', version: '1.1.0' } });
      installPluginsApi(installFromGit);
      const { container } = render(<PluginsTabContent />);
      submit(container);
      await waitFor(() => expect(document.querySelector('.wm-modal-content')).not.toBeNull());
      const body = document.querySelector('.wm-modal-content')!.textContent ?? '';
      expect(body).toContain('「Acme Tools」已安装 v1.0.0');
      expect(body).toContain('v1.1.0');
      expect(container.textContent).not.toContain('若尚未出现在插件列表中');
      fireEvent.click(dialogButton('覆盖并更新')!);
      // 覆盖安装带 expectedId:clone 出的已不是确认时的插件(仓库 HEAD 换成别的插件)→ main 拒,不覆盖别的插件。
      await waitFor(() => expect(installFromGit).toHaveBeenLastCalledWith(URL, true, { expectedId: 'acme.tools' }));
      await waitFor(() => expect(container.textContent).toContain('已更新 Acme Tools v1.1.0 — 已重新加载'));
      expect((container.querySelector('input') as HTMLInputElement).value).toBe('');
    });

    // 确认那一刻按最新状态重新判断(对齐 VSCode ExtensionsWorkbenchService.installFromVSIX 执行时重取本地扩展):
    // 弹框后插件被别处(市场卡片 / 另一次安装 / 卸载)改动,不能按弹框时的快照覆盖。
    describe('确认时状态已变', () => {
      let list: ReturnType<typeof plugin>[] = [];
      const acme = (version: string, intent = true) =>
        plugin({
          id: 'acme.tools',
          status: intent ? 'enabled' : 'disabled',
          ...(intent ? { enabledIntent: true as const } : {}),
          manifest: { id: 'acme.tools', name: 'Acme Tools', version } as never,
        });
      async function confirmAfter(change: () => void, installFromGit: ReturnType<typeof vi.fn>) {
        list = [acme('1.0.0')];
        getMgr.mockReturnValue({ listAll: () => list });
        installPluginsApi(installFromGit);
        const view = render(<PluginsTabContent />);
        submit(view.container);
        await waitFor(() => expect(dialogButton('覆盖并更新')).toBeDefined());
        act(() => {
          change();
          notifyUserPluginListChanged();
        });
        fireEvent.click(dialogButton('覆盖并更新')!);
        return view;
      }

      it('已被更新到更新的版本 → 不降级、不覆盖,明确提示', async () => {
        const installFromGit = vi.fn().mockResolvedValue(EEXIST);
        const { container } = await confirmAfter(() => (list = [acme('2.0.0')]), installFromGit);
        await waitFor(() => expect(container.textContent).toContain('「Acme Tools」已安装更新的版本 v2.0.0'));
        expect(installFromGit).toHaveBeenCalledTimes(1);
        expect(container.textContent).not.toContain('已更新');
      });

      it('弹框时已装版本就比仓库新、确认时未变 → 用户看着两个版本号确认的,照常覆盖', async () => {
        const installFromGit = vi
          .fn()
          .mockResolvedValueOnce(EEXIST)
          .mockResolvedValueOnce({ ok: true, data: { id: 'acme.tools', name: 'Acme Tools', version: '1.1.0' } });
        list = [acme('2.0.0')];
        getMgr.mockReturnValue({ listAll: () => list });
        installPluginsApi(installFromGit);
        const { container } = render(<PluginsTabContent />);
        submit(container);
        await waitFor(() => expect(document.querySelector('.wm-modal-content')?.textContent).toContain('已安装 v2.0.0'));
        fireEvent.click(dialogButton('覆盖并更新')!);
        await waitFor(() => expect(installFromGit).toHaveBeenLastCalledWith(URL, true, { expectedId: 'acme.tools' }));
        await waitFor(() => expect(container.textContent).toContain('已更新 Acme Tools v1.1.0'));
      });

      it('已被更新到与仓库相同的版本 → 提示已是最新,不覆盖', async () => {
        const installFromGit = vi.fn().mockResolvedValue(EEXIST);
        const { container } = await confirmAfter(() => (list = [acme('1.1.0')]), installFromGit);
        await waitFor(() => expect(container.textContent).toContain('「Acme Tools」已是最新版本 v1.1.0'));
        expect(installFromGit).toHaveBeenCalledTimes(1);
      });

      it('已变成另一个较旧版本 → 按新的已安装版本重新确认;再确认才覆盖,文案按此刻的启用意图', async () => {
        const installFromGit = vi
          .fn()
          .mockResolvedValueOnce(EEXIST)
          .mockResolvedValueOnce({ ok: true, data: { id: 'acme.tools', name: 'Acme Tools', version: '1.1.0' } });
        const { container } = await confirmAfter(() => (list = [acme('1.0.5', false)]), installFromGit);
        await waitFor(() => expect(document.querySelector('.wm-modal-content')?.textContent).toContain('已安装 v1.0.5'));
        expect(installFromGit).toHaveBeenCalledTimes(1);
        fireEvent.click(dialogButton('覆盖并更新')!);
        await waitFor(() => expect(installFromGit).toHaveBeenLastCalledWith(URL, true, { expectedId: 'acme.tools' }));
        await waitFor(() => expect(container.textContent).toContain('已更新 Acme Tools v1.1.0'));
        expect(container.textContent).not.toContain('已重新加载');
      });

      it('已被卸载 → 不走覆盖,按全新安装处理', async () => {
        const installFromGit = vi
          .fn()
          .mockResolvedValueOnce(EEXIST)
          .mockResolvedValueOnce({ ok: true, data: { id: 'acme.tools', name: 'Acme Tools', version: '1.1.0' } });
        const { container } = await confirmAfter(() => (list = []), installFromGit);
        await waitFor(() => expect(installFromGit).toHaveBeenCalledTimes(2));
        expect(installFromGit).toHaveBeenLastCalledWith(URL, false, { expectedId: 'acme.tools' });
        await waitFor(() => expect(container.textContent).toContain('Acme Tools'));
        expect(container.textContent).not.toContain('已更新');
      });

      it('仓库 HEAD 已换成另一个插件 → main 以 PLUGIN_ID_MISMATCH 拒,提示未覆盖', async () => {
        const installFromGit = vi
          .fn()
          .mockResolvedValueOnce(EEXIST)
          .mockResolvedValueOnce({ ok: false, code: 'PLUGIN_ID_MISMATCH', message: 'manifest id other 与期望 acme.tools 不一致' });
        const { container } = await confirmAfter(() => {}, installFromGit);
        await waitFor(() => expect(announcedTexts('assertive').join('\n')).toContain('仓库中的插件已不是「Acme Tools」'));
        expect(container.textContent).not.toContain('市场条目');
      });
    });

    // 文案按启用意图(watcher 热重载据它重新激活),不按瞬时 status:失败但仍有启用意图的也会被重新加载;
    // 无启用意图(禁用 / 失败且已无意图)的更新后不运行 → 不得声称「已重新加载」。
    it.each([
      ['enabled', true, true],
      ['failed', true, true],
      ['failed', false, false],
      ['disabled', false, false],
    ] as const)('已在列表、状态 %s、启用意图 %s → 覆盖更新后「已重新加载」= %s', async (status, intent, reloaded) => {
      getMgr.mockReturnValue({
        listAll: () => [
          plugin({
            id: 'acme.tools',
            status,
            ...(intent ? { enabledIntent: true as const } : {}),
            manifest: { id: 'acme.tools', name: 'Acme Tools', version: '1.0.0' } as never,
          }),
        ],
      });
      installPluginsApi(
        vi
          .fn()
          .mockResolvedValueOnce(EEXIST)
          .mockResolvedValueOnce({ ok: true, data: { id: 'acme.tools', name: 'Acme Tools', version: '1.1.0' } }),
      );
      const { container } = render(<PluginsTabContent />);
      submit(container);
      await waitFor(() => expect(dialogButton('覆盖并更新')).toBeDefined());
      fireEvent.click(dialogButton('覆盖并更新')!);
      await waitFor(() => expect(container.textContent).toContain('已更新 Acme Tools v1.1.0'));
      expect(container.textContent?.includes('已更新 Acme Tools v1.1.0 — 已重新加载')).toBe(reloaded);
    });

    it('确认框点取消 → 不覆盖,无错误', async () => {
      getMgr.mockReturnValue({
        listAll: () => [plugin({ id: 'acme.tools', status: 'enabled', manifest: { id: 'acme.tools', name: 'Acme Tools', version: '1.0.0' } as never })],
      });
      const installFromGit = vi.fn().mockResolvedValue(EEXIST);
      installPluginsApi(installFromGit);
      const { container } = render(<PluginsTabContent />);
      submit(container);
      await waitFor(() => expect(dialogButton('取消')).toBeDefined());
      fireEvent.click(dialogButton('取消')!);
      await waitFor(() => expect(document.querySelector('.wm-modal-content')).toBeNull());
      expect(installFromGit).toHaveBeenCalledTimes(1);
      expect(container.querySelector('[role=alert]')).toBeNull();
      expect(container.textContent).not.toMatch(/失败|未覆盖/);
      expect(announcedTexts('assertive')).toEqual([]);
    });

    it('已在列表且同版本 → 提示已是最新,不弹确认', async () => {
      getMgr.mockReturnValue({
        listAll: () => [plugin({ id: 'acme.tools', status: 'enabled', manifest: { id: 'acme.tools', name: 'Acme Tools', version: '1.1.0' } as never })],
      });
      installPluginsApi(vi.fn().mockResolvedValue(EEXIST));
      const { container } = render(<PluginsTabContent />);
      submit(container);
      await waitFor(() => expect(container.textContent).toContain('「Acme Tools」已是最新版本 v1.1.0'));
      expect(document.querySelector('.wm-modal-content')).toBeNull();
    });
  });

  // 设置面板只挂载当前页:安装中切到别的设置页再回来,进行中状态与结果消息在会话级 store(install-ops-store)里,不丢。
  it('安装中卸载再挂载 → 按钮仍「安装中…」、不能再次提交;完成后结果消息显示在新挂载的页面', async () => {
    let finish!: (v: unknown) => void;
    const installFromGit = vi.fn().mockReturnValue(new Promise((r) => (finish = r)));
    installPluginsApi(installFromGit);
    const first = render(<PluginsTabContent />);
    const input = first.container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/x/p.git' } });
    fireEvent.click(
      Array.from(first.container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装')!,
    );
    await waitFor(() => expect(installFromGit).toHaveBeenCalledTimes(1));
    first.unmount();

    const again = render(<PluginsTabContent />);
    const btn = Array.from(again.container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装中…');
    expect(btn).toBeDefined();
    expect(btn!.disabled).toBe(true);
    const input2 = again.container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input2, { target: { value: 'https://github.com/x/p.git' } });
    await act(async () => {
      fireEvent.keyDown(input2, { key: 'Enter' });
    });
    expect(installFromGit).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish({ ok: true, data: { id: 'p', name: 'P', version: '0.1.0' } });
    });
    await waitFor(() => expect(again.container.textContent).toContain('已安装 P v0.1.0'));
  });

  it('失败消息保留:切走再回来仍显示,但不再以 alert 重复播报', async () => {
    installPluginsApi(vi.fn().mockResolvedValue({ ok: false, code: 'CLONE_FAILED', message: 'nope' }));
    const first = render(<PluginsTabContent />);
    const input = first.container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/x/p.git' } });
    fireEvent.click(
      Array.from(first.container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装')!,
    );
    await waitFor(() => expect(announcedTexts('assertive').filter((a) => a.includes('nope'))).toHaveLength(1));
    first.unmount();

    const again = render(<PluginsTabContent />);
    expect(again.container.textContent).toContain('nope');
    expect(again.container.querySelector('[role=alert]')).toBeNull();
    expect(announcedTexts('assertive').filter((a) => a.includes('nope'))).toHaveLength(1);
  });

  // 内部错误码不进用户文案(code 已随 toast data-code / 日志带走):只显示本地化原因。
  it('安装失败 ok=false → 只显示原因,不带「[code]」', async () => {
    const installFromGit = vi.fn().mockResolvedValue({
      ok: false,
      code: 'CLONE_FAILED',
      message: 'auth required',
    });
    installPluginsApi(installFromGit);
    const { container } = render(<PluginsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, {
      target: { value: 'https://github.com/x/p.git' },
    });
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '安装',
      )!,
    );
    await waitFor(() => {
      expect(container.textContent).toContain('auth required');
    });
    expect(container.textContent).not.toContain('CLONE_FAILED');
    expect(container.textContent).not.toContain('[');
    // a11y(A42):安装失败结果须经常驻播报区 assertive 主动播报(见 result-message)。
    expect(announcedTexts('assertive').some((a) => a.includes('auth required'))).toBe(true);
  });

  // i18n(复查 P1):installFromGit 各错误站点的 message 是硬编码中文,经 safeHandle
  // 原样传到 renderer。若直接展示 r.message,en/ko 界面会看到中文。renderer 须按稳定 r.code
  // 经 catalog(errors.<CODE> 三语言齐)翻译;catalog 命中时不得泄漏中文原文。
  it('安装失败 code 在 catalog(BAD_URL)+ locale=en → 显英文文案,不泄漏中文 message', async () => {
    setI18nLocale('en');
    try {
      const installFromGit = vi.fn().mockResolvedValue({
        ok: false,
        code: 'BAD_URL',
        message: '不支持的 git URL: ftp://x', // main 硬编码中文
      });
      installPluginsApi(installFromGit);
      const { container } = render(<PluginsTabContent />);
      const input = container.querySelector('input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'ftp://x' } });
      fireEvent.click(
        Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
          (b) => b.textContent === 'Install',
        )!,
      );
      await waitFor(() => {
        // en catalog 的 errors.BAD_URL = 'Invalid URL — …'
        expect(container.textContent).toContain('Invalid URL');
      });
      // 中文原文不得泄漏到 en 界面
      expect(container.textContent).not.toContain('不支持的 git URL');
      // 不带内部错误码;无效 URL 给出格式指引(main 只接受 https:// 仓库地址)
      expect(container.textContent).not.toContain('BAD_URL');
      expect(container.textContent).toContain('https://');
    } finally {
      setI18nLocale('zh');
    }
  });

  // catalog 未收录的 code → 回退原始 message(不破坏既有 CLONE_FAILED 行为)。
  it('安装失败 code 不在 catalog(CLONE_FAILED)→ 回退原始 message', async () => {
    const installFromGit = vi.fn().mockResolvedValue({
      ok: false,
      code: 'CLONE_FAILED',
      message: 'auth required',
    });
    installPluginsApi(installFromGit);
    const { container } = render(<PluginsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/x/p.git' } });
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '安装',
      )!,
    );
    await waitFor(() => {
      expect(container.textContent).toContain('auth required');
    });
    expect(container.textContent).not.toContain('CLONE_FAILED');
  });

  it('安装抛错 → 「✘ ${err.message}」', async () => {
    const installFromGit = vi.fn().mockRejectedValue(new Error('network down'));
    installPluginsApi(installFromGit);
    const { container } = render(<PluginsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, {
      target: { value: 'https://github.com/x/p.git' },
    });
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '安装',
      )!,
    );
    await waitFor(() => {
      expect(container.textContent).toContain('network down');
    });
  });
});

describe('PluginsTabContent — 安装 reject 带 code', () => {
  it('reject 的 Error 带 code → 按 code 本地化,不露 main 原文', async () => {
    const installFromGit = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('main 原文 raw'), { code: 'FS_EEXIST' }));
    installPluginsApi(installFromGit);
    const { container } = render(<PluginsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/x/p.git' } });
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '安装',
      )!,
    );
    await waitFor(() => expect(container.textContent).toContain(zh['errors.FS_EEXIST']));
    expect(container.textContent).not.toContain('FS_EEXIST');
    expect(container.textContent).not.toContain('main 原文 raw');
  });
});

describe('PluginsTabContent — 卸载流程', () => {
  it('点卸载 → 弹 ConfirmDialog', () => {
    installPluginsApi(vi.fn());
    const fakeMgr: FakeManager = {
      listAll: () => [plugin({ id: 'p.del', status: 'disabled' })],
      uninstall: vi.fn(),
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '卸载',
      )!,
    );
    expect(document.querySelector('.wm-modal-content')).not.toBeNull();
    expect(document.querySelector('.wm-modal-content')!.textContent).toContain('p.del');
  });

  it('确认框以插件名称称呼(id 作副文本),恢复方式泛化为「重新安装」', () => {
    installPluginsApi(vi.fn());
    getMgr.mockReturnValue({
      listAll: () => [plugin({ id: 'p.del', status: 'disabled', manifest: { name: 'Delete Me' } as never })],
      uninstall: vi.fn(),
    } satisfies FakeManager);
    const { container } = render(<PluginsTabContent />);
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '卸载')!,
    );
    const dialog = document.querySelector('.wm-modal-content')!;
    const body = dialog.querySelector('[data-uninstall-body]')!;
    expect(body.textContent).toContain('Delete Me');
    expect(body.textContent).not.toContain('p.del');
    expect(dialog.querySelector('code')?.textContent).toBe('p.del');
    expect(dialog.textContent).toContain('重新安装');
    expect(dialog.textContent).not.toMatch(/git URL/i);
  });

  it('Confirm 确认 → mgr.uninstall(id)', async () => {
    installPluginsApi(vi.fn());
    const uninstall = vi.fn().mockResolvedValue(undefined);
    const fakeMgr: FakeManager = {
      listAll: () => [plugin({ id: 'p.del', status: 'disabled' })],
      uninstall,
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '卸载',
      )!,
    );
    const dialogConfirm = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.wm-modal-content button'),
    ).find((b) => b.textContent === '卸载')!;
    fireEvent.click(dialogConfirm);
    await waitFor(() => {
      expect(uninstall).toHaveBeenCalledWith('p.del');
    });
  });

  it('卸载抛 → 「✘ 卸载失败」message', async () => {
    installPluginsApi(vi.fn());
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const uninstall = vi.fn().mockRejectedValue(new Error('busy'));
    const fakeMgr: FakeManager = {
      listAll: () => [plugin({ id: 'p.del', status: 'disabled' })],
      uninstall,
    };
    getMgr.mockReturnValue(fakeMgr);
    const { container } = render(<PluginsTabContent />);
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === '卸载',
      )!,
    );
    fireEvent.click(
      Array.from(document.querySelectorAll<HTMLButtonElement>('.wm-modal-content button')).find(
        (b) => b.textContent === '卸载',
      )!,
    );
    await waitFor(() => {
      expect(warn).toHaveBeenCalled();
      expect(container.textContent).toContain('卸载失败');
    });
  });

  // i18n(I10):uninstall 抛回带 code 的 Error(main RM_FAILED message 是中文「删除失败:…」),
  // catch 须按 code 经 catalog 本地化,locale=en 不泄漏中文。
  it('卸载抛带 code(RM_FAILED 中文 message)+ locale=en → 英文 catalog,不泄漏中文', async () => {
    setI18nLocale('en');
    try {
      installPluginsApi(vi.fn());
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const uninstall = vi
        .fn()
        .mockRejectedValue(Object.assign(new Error('删除失败: EACCES'), { code: 'RM_FAILED' }));
      const fakeMgr: FakeManager = {
        listAll: () => [plugin({ id: 'p.del', status: 'disabled' })],
        uninstall,
      };
      getMgr.mockReturnValue(fakeMgr);
      const { container } = render(<PluginsTabContent />);
      fireEvent.click(
        Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
          (b) => b.textContent === 'Uninstall',
        )!,
      );
      fireEvent.click(
        Array.from(document.querySelectorAll<HTMLButtonElement>('.wm-modal-content button')).find(
          (b) => b.textContent === 'Uninstall',
        )!,
      );
      await waitFor(() => {
        expect(warn).toHaveBeenCalled();
        // en catalog errors.RM_FAILED = 'Remove failed'
        expect(container.textContent).toContain('Remove failed');
      });
      expect(container.textContent).not.toContain('删除失败'); // 不泄漏中文
    } finally {
      setI18nLocale('zh');
    }
  });

  // race(R103,R102 同族):卸载确认弹窗打开期间该插件被卸载(列表变化后从 listAll 消失)→ 弹窗自动
  // 关闭,防迟到确认删错实例。
  it('打开卸载弹窗后插件消失(列表变化通知)→ 弹窗自动关闭', async () => {
    vi.useFakeTimers();
    try {
      installPluginsApi(vi.fn());
      let live: PluginListItem[] = [plugin({ id: 'p.del', status: 'disabled' })];
      getMgr.mockReturnValue({ listAll: () => live, uninstall: vi.fn() });
      const { container } = render(<PluginsTabContent />);
      act(() => {
        fireEvent.click(
          Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
            (b) => b.textContent === '卸载',
          )!,
        );
      });
      expect(document.querySelector('.wm-modal-content')).not.toBeNull();
      live = []; // 另一窗口已卸载
      await act(async () => {
        notifyUserPluginListChanged();
      });
      expect(document.querySelector('.wm-modal-content')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // race(R103):卸载确认弹窗打开期间该插件被卸载+重装成不同 version(=不同实例,id 仍在但 version 变)
  // → effect 因 id+version 不再匹配自动关弹窗,防迟到确认删掉用户从未确认的新实例。
  it('打开卸载弹窗后插件被重装成不同 version(列表变化通知)→ 弹窗自动关闭', async () => {
    vi.useFakeTimers();
    try {
      installPluginsApi(vi.fn());
      let live: PluginListItem[] = [
        plugin({
          id: 'p.del',
          status: 'disabled',
          manifest: { id: 'p.del', name: 'p.del', version: '1.0.0' } as never,
        }),
      ];
      getMgr.mockReturnValue({ listAll: () => live, uninstall: vi.fn() });
      const { container } = render(<PluginsTabContent />);
      act(() => {
        fireEvent.click(
          Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
            (b) => b.textContent === '卸载',
          )!,
        );
      });
      expect(document.querySelector('.wm-modal-content')).not.toBeNull();
      // 另一窗口卸载+重装同 id 但不同 version(新实例)
      live = [
        plugin({
          id: 'p.del',
          status: 'disabled',
          manifest: { id: 'p.del', name: 'p.del', version: '2.0.0' } as never,
        }),
      ];
      await act(async () => {
        notifyUserPluginListChanged();
      });
      expect(document.querySelector('.wm-modal-content')).toBeNull(); // 不同实例 → 关弹窗
    } finally {
      vi.useRealTimers();
    }
  });
});

// VSCode ExtensionState.Uninstalling:卸载中卸载按钮显示「Uninstalling」不可点,启用 / 禁用在非 Installed 状态不可用。
describe('PluginsTabContent — 生命周期操作进行中', () => {
  const buttons = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
  const byText = (root: ParentNode, text: string) => buttons(root).find((b) => b.textContent === text);

  function uninstallSetup() {
    installPluginsApi(vi.fn());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let live: PluginListItem[] = [plugin({ id: 'acme.contrib', status: 'enabled', manifest: { name: 'Contrib' } as never })];
    let finish!: () => void;
    const uninstall = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          // 同真 PluginManager:卸载开始即停用(行变成「启用」),删完目录才从列表消失。
          live = [{ ...live[0]!, status: 'disabled' }];
          notifyUserPluginListChanged();
          finish = () => {
            live = [];
            notifyUserPluginListChanged();
            resolve();
          };
        }),
    );
    const enable = vi.fn().mockRejectedValue(Object.assign(new Error('Plugin acme.contrib not found'), { code: 'PLUGIN_NOT_FOUND' }));
    getMgr.mockReturnValue({ listAll: () => live, uninstall, enable, disable: vi.fn(), reload: vi.fn() } satisfies FakeManager);
    const setLive = (next: PluginListItem[]) => {
      live = next;
      notifyUserPluginListChanged();
    };
    return { uninstall, enable, finish: () => finish(), setLive };
  }

  async function startUninstall(container: HTMLElement) {
    fireEvent.click(byText(container, '卸载')!);
    await act(async () => {
      fireEvent.click(buttons(document.querySelector('.wm-modal-content')!).find((b) => b.textContent === '卸载')!);
    });
  }

  it('卸载中:卸载按钮「卸载中…」aria-busy,整行按钮 aria-disabled;再点卸载不弹确认框、点「启用」不执行;完成后显示「已卸载」', async () => {
    const { uninstall, enable, finish } = uninstallSetup();
    const { container } = render(<PluginsTabContent />);
    await startUninstall(container);
    expect(uninstall).toHaveBeenCalledTimes(1);

    const busyBtn = byText(container, '卸载中…')!;
    expect(busyBtn).toBeDefined();
    expect(busyBtn.getAttribute('aria-busy')).toBe('true');
    expect(busyBtn.getAttribute('aria-label')).toContain('卸载中…');
    const actions = container.querySelector('[data-plugin-uninstall]')!.parentElement!;
    for (const b of buttons(actions)) {
      expect(b.getAttribute('aria-disabled')).toBe('true');
    }
    expect(actions.querySelector('[role=status]')?.textContent).toContain('卸载中…');

    fireEvent.click(busyBtn);
    expect(document.querySelector('.wm-modal-content')).toBeNull();
    await act(async () => {
      fireEvent.click(byText(container, '启用')!);
    });
    expect(enable).not.toHaveBeenCalled();

    await act(async () => finish());
    await waitFor(() => expect(container.textContent).toContain('已卸载 Contrib'));
    expect(container.textContent).not.toContain('卸载失败');
  });

  it('「已卸载」在该插件重新装上(如市场 / 其它窗口)后不再显示,之后再被卸载也不重现', async () => {
    const { finish, setLive } = uninstallSetup();
    const { container } = render(<PluginsTabContent />);
    await startUninstall(container);
    await act(async () => finish());
    await waitFor(() => expect(container.textContent).toContain('已卸载 Contrib'));
    act(() =>
      setLive([plugin({ id: 'acme.contrib', status: 'enabled', manifest: { id: 'acme.contrib', name: 'Contrib', version: '0.1.0' } as never })]),
    );
    expect(container.textContent).not.toContain('已卸载 Contrib');
    act(() => setLive([]));
    expect(container.textContent).not.toContain('已卸载 Contrib');
  });

  it('卸载中切走再回来(重新挂载):仍显示「卸载中…」、不能再次卸载', async () => {
    const { uninstall, finish } = uninstallSetup();
    const first = render(<PluginsTabContent />);
    await startUninstall(first.container);
    first.unmount();

    const again = render(<PluginsTabContent />);
    const busyBtn = byText(again.container, '卸载中…');
    expect(busyBtn?.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(busyBtn!);
    expect(document.querySelector('.wm-modal-content')).toBeNull();
    expect(uninstall).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await waitFor(() => expect(again.container.textContent).toContain('已卸载 Contrib'));
  });

  it('启用中:按钮「启用中…」,再点不重复执行;完成后恢复', async () => {
    installPluginsApi(vi.fn());
    let status: PluginListItem['status'] = 'disabled';
    let finish!: () => void;
    const enable = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            status = 'enabled';
            notifyUserPluginListChanged();
            resolve();
          };
        }),
    );
    getMgr.mockReturnValue({ listAll: () => [plugin({ id: 'a', status })], enable } satisfies FakeManager);
    const { container } = render(<PluginsTabContent />);
    await act(async () => {
      fireEvent.click(byText(container, '启用')!);
    });
    const busyBtn = byText(container, '启用中…')!;
    expect(busyBtn.getAttribute('aria-busy')).toBe('true');
    await act(async () => {
      fireEvent.click(busyBtn);
    });
    expect(enable).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await waitFor(() => expect(byText(container, '禁用')?.getAttribute('aria-disabled')).toBe('false'));
  });

  it('授权弹窗未答复(grantPending,安装后热激活等):同「启用中」表现,不显示可点的「禁用」;答复后恢复', async () => {
    installPluginsApi(vi.fn());
    let pendingGrant = true;
    const disable = vi.fn();
    getMgr.mockReturnValue({
      listAll: () => [plugin({ id: 'a', status: 'enabled', ...(pendingGrant ? { grantPending: true as const } : {}) })],
      disable,
    } satisfies FakeManager);
    const { container } = render(<PluginsTabContent />);
    const busyBtn = byText(container, '启用中…')!;
    expect(busyBtn.getAttribute('aria-busy')).toBe('true');
    expect(busyBtn.getAttribute('aria-disabled')).toBe('true');
    expect(byText(container, '禁用')).toBeUndefined();
    act(() => {
      pendingGrant = false;
      notifyUserPluginListChanged();
    });
    expect(byText(container, '禁用')?.getAttribute('aria-disabled')).toBe('false');
    expect(disable).not.toHaveBeenCalled();
  });

  it('插件已不在(PLUGIN_NOT_FOUND)→ 本地化文案,不显示英文原文', async () => {
    installPluginsApi(vi.fn());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    getMgr.mockReturnValue({
      listAll: () => [plugin({ id: 'acme.contrib', status: 'disabled' })],
      enable: vi.fn().mockRejectedValue(Object.assign(new Error('Plugin acme.contrib not found'), { code: 'PLUGIN_NOT_FOUND' })),
    } satisfies FakeManager);
    const { container } = render(<PluginsTabContent />);
    fireEvent.click(byText(container, '启用')!);
    await waitFor(() => expect(container.textContent).toContain(zh['errors.PLUGIN_NOT_FOUND']));
    expect(container.textContent).not.toContain('not found');
  });

  it('插件目录已在应用外删除(PLUGIN_DIR_MISSING)→ 点重载显示本地化文案,不显示英文原文', async () => {
    installPluginsApi(vi.fn());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    getMgr.mockReturnValue({
      listAll: () => [plugin({ id: 'acme.contrib', status: 'enabled' })],
      reload: vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error('Plugin acme.contrib no longer exists in plugins dir'), { code: 'PLUGIN_DIR_MISSING' }),
        ),
    } satisfies FakeManager);
    const { container } = render(<PluginsTabContent />);
    fireEvent.click(byText(container, '重载')!);
    await waitFor(() => expect(container.textContent).toContain(zh['errors.PLUGIN_DIR_MISSING']));
    expect(container.textContent).not.toContain('no longer exists');
  });
});

// VSCode extensionsViews filterInstalledExtensions:运行中在前,再按显示名 localeCompare;视图打开期间不重排,新出现的按序插入。
describe('PluginsTabContent — 第三方插件顺序', () => {
  const names = (container: HTMLElement) =>
    Array.from(container.querySelectorAll<HTMLElement>('[data-plugin-toggle]')).map((b) => b.getAttribute('data-plugin-toggle'));
  const named = (id: string, name: string, status: PluginListItem['status']) =>
    plugin({ id, status, manifest: { name } as never });

  it('首次显示:启用(运行中)在前,同组按名称排序,与文件系统枚举顺序无关', () => {
    installPluginsApi(vi.fn());
    getMgr.mockReturnValue({
      listAll: () => [named('z', 'Zeta', 'disabled'), named('c', 'charlie', 'enabled'), named('a', 'Alpha', 'failed'), named('b', 'Bravo', 'enabled')],
    } satisfies FakeManager);
    const { container } = render(<PluginsTabContent />);
    expect(names(container)).toEqual(['b', 'c', 'a', 'z']);
  });

  it('打开期间启用 / 禁用不重排;新装的按排序插到前一项之后', async () => {
    installPluginsApi(vi.fn());
    let live = [named('z', 'Zeta', 'disabled'), named('b', 'Bravo', 'enabled'), named('a', 'Alpha', 'disabled')];
    getMgr.mockReturnValue({ listAll: () => live } satisfies FakeManager);
    const { container } = render(<PluginsTabContent />);
    expect(names(container)).toEqual(['b', 'a', 'z']);

    live = [named('z', 'Zeta', 'enabled'), named('b', 'Bravo', 'disabled'), named('a', 'Alpha', 'disabled')];
    await act(async () => notifyUserPluginListChanged());
    expect(names(container)).toEqual(['b', 'a', 'z']);

    live = [...live, named('m', 'Mike', 'disabled')];
    await act(async () => notifyUserPluginListChanged());
    // 新排序 z, a, b, m:m 的前一项 b 在已显示顺序里 → 插到 b 之后。
    expect(names(container)).toEqual(['b', 'm', 'a', 'z']);
  });
});
