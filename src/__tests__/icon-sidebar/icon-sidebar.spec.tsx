// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, cleanup, act } from '@testing-library/react';
import { IconSidebar } from '../../shell/IconSidebar';
import { useLayoutUiStore } from '../../stores/layout-ui.store';
import { useUpdateStore } from '../../marketplace/update-store';
import { coApp } from '../../plugins/co-app';
import { RibbonRegistry } from '../../plugins/registries/RibbonRegistry';

// 角标 = 已安装列表 × 远端版本现算:用可订阅的假 manager 提供已安装列表。
const { getMgr } = vi.hoisted(() => ({ getMgr: vi.fn() }));
vi.mock('../../plugins/PluginManager', async () => {
  const { asSubscribableManager } = await import('../plugins-tab-content/fake-user-plugin-manager');
  return {
    getUserPluginManager: () => asSubscribableManager(getMgr()),
    setUserPluginManager: vi.fn(),
  };
});

/** n 个已安装 @1.0.0 且远端 2.0.0 的插件 → n 个可用更新。 */
function setUpdatable(n: number): void {
  const ids = Array.from({ length: n }, (_, i) => `p${i}`);
  const list = ids.map((id) => ({ id, manifest: { id, name: id, version: '1.0.0' }, status: 'enabled' }));
  getMgr.mockReturnValue({ listAll: () => list });
  useUpdateStore.setState({ remoteVersions: new Map(ids.map((id) => [id, '2.0.0'])) });
}

vi.mock('../../shell/dock/dock-api-ref', () => ({
  openOrFocusPanel: vi.fn(),
  setDockApi: vi.fn(),
  getDockApi: vi.fn(),
  focusPanel: vi.fn(),
  subscribeDockApi: vi.fn(() => () => {}),
  runWhenDockLayoutReady: vi.fn(),
}));

vi.mock('../../lib/toggle-settings-panel', () => ({
  toggleSettingsPanel: vi.fn(),
}));

import { toggleSettingsPanel } from '../../lib/toggle-settings-panel';
const toggleSettingsMock = toggleSettingsPanel as unknown as ReturnType<
  typeof vi.fn
>;

beforeEach(() => {
  useLayoutUiStore.setState({ sidebarOpen: true, sidebarWidth: 280 });
  getMgr.mockReturnValue(null);
  useUpdateStore.setState({ remoteVersions: new Map(), dismissed: new Map() });
  (coApp as { ribbon: RibbonRegistry }).ribbon = new RibbonRegistry();
  toggleSettingsMock.mockClear();
});

afterEach(() => cleanup());

describe('IconSidebar — Explorer toggle', () => {
  it('sidebarOpen=true → button title=「隐藏资源管理器」+ active', () => {
    const { container } = render(<IconSidebar />);
    const btn = container.querySelector(
      'button[title="隐藏资源管理器"]',
    ) as HTMLButtonElement;
    expect(btn).not.toBeNull();
  });

  it('sidebarOpen=false → button title=「显示资源管理器」', () => {
    useLayoutUiStore.setState({ sidebarOpen: false });
    const { container } = render(<IconSidebar />);
    expect(
      container.querySelector('button[title="显示资源管理器"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('button[title="隐藏资源管理器"]'),
    ).toBeNull();
  });

  it('点击 → toggleSidebar', () => {
    const { container } = render(<IconSidebar />);
    const btn = container.querySelector(
      'button[title="隐藏资源管理器"]',
    ) as HTMLButtonElement;
    fireEvent.click(btn);
    expect(useLayoutUiStore.getState().sidebarOpen).toBe(false);
  });
});

describe('IconSidebar — Settings', () => {
  it('renderItem 不通过对象 spread 传 active fallback', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/shell/IconSidebar.tsx'),
      'utf-8',
    );

    expect(src).not.toContain('item.active === undefined ? {}');
    expect(src).toContain('active={item.active}');
  });

  it('静态内置图标预创建,避免 IconSidebar render 时重复创建 React element', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/shell/IconSidebar.tsx'),
      'utf-8',
    );

    expect(src).toContain('const EXPLORER_ICON = <Folder');
    expect(src).toContain('const SETTINGS_ICON = <SettingsGearIcon');
    expect(src).toContain('node: EXPLORER_ICON');
    expect(src).toContain('node: SETTINGS_ICON');
    expect(src).not.toContain('node: <Folder');
    expect(src).not.toContain('node: <SettingsGearIcon');
  });

  it('内置单项直接渲染,不为 top/bottom 各创建一元素数组再 map', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/shell/IconSidebar.tsx'),
      'utf-8',
    );

    expect(src).toContain('const explorerItem: IconBarItemConfig =');
    expect(src).toContain('const settingsItem: IconBarItemConfig =');
    expect(src).toContain('{renderItem(explorerItem)}');
    expect(src).toContain('renderItem(settingsItem, SETTINGS_UPDATE_BADGE_ID)');
    expect(src).not.toContain('const topItems: IconBarItemConfig[] = [');
    expect(src).not.toContain('const bottomItems: IconBarItemConfig[] = [');
    expect(src).not.toContain('topItems.map');
    expect(src).not.toContain('bottomItems.map');
  });

  it('更新角标 tooltip 翻译结果复用,title 与 aria-label 不重复查 catalog', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/shell/IconSidebar.tsx'),
      'utf-8',
    );

    expect(src).toContain('const settingsUpdateTooltip =');
    expect(src).toContain('aria-label={settingsUpdateTooltip}');
  });

  it('点击设置齿轮 → toggleSettingsPanel()(toggle 行为本身在 settings-toggle 主题持有)', () => {
    const { container } = render(<IconSidebar />);
    const btn = container.querySelector(
      'button[title="设置"]',
    ) as HTMLButtonElement;
    fireEvent.click(btn);
    expect(toggleSettingsMock).toHaveBeenCalledTimes(1);
  });

  // a11y(A33,A32 调用点传播):Settings 齿轮未声明 toggle 状态 → 不应渲染 aria-pressed
  // (否则 AT 误读成切换按钮);Explorer 是真 toggle(active=sidebarOpen)→ 应有 aria-pressed。
  it('a11y · Settings 齿轮无 aria-pressed;Explorer toggle 有', () => {
    const { container } = render(<IconSidebar />);
    const settings = container.querySelector(
      'button[title="设置"]',
    ) as HTMLButtonElement;
    expect(settings.hasAttribute('aria-pressed')).toBe(false);
    const explorer = container.querySelector(
      'button[title="隐藏资源管理器"]',
    ) as HTMLButtonElement;
    expect(explorer.getAttribute('aria-pressed')).toBe('true'); // sidebarOpen=true
  });
});

describe('IconSidebar — Ribbon', () => {
  it('ribbon 空 → 不渲染分隔线', () => {
    const { container } = render(<IconSidebar />);
    // 顶部分隔线条件:ribbonActions.length>0
    expect(container.querySelector('span.bg-line')).toBeNull();
  });

  it('注册 ribbon → NavRailButton 出现 + 分隔线显示', () => {
    coApp.ribbon.register({
      id: 'plugin.x',
      title: 'X Tool',
      icon: <span data-testid="ribbon-icon">★</span>,
      onClick: vi.fn(),
    });
    const { container, getByTestId } = render(<IconSidebar />);
    expect(getByTestId('ribbon-icon')).toBeDefined();
    // 顶部分隔线
    expect(container.querySelector('span.bg-line')).not.toBeNull();
  });

  it('点击 ribbon → spec.onClick', () => {
    const fn = vi.fn();
    coApp.ribbon.register({
      id: 'plugin.x',
      title: 'X',
      icon: <span>X</span>,
      onClick: fn,
    });
    const { container } = render(<IconSidebar />);
    const btn = container.querySelector(
      'button[title="X"]',
    ) as HTMLButtonElement;
    fireEvent.click(btn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  // 第十四轮 P2-AO:ribbon 异步 onClick reject → 弹 error toast,不静默吞 + 不 unhandledrejection
  it('ribbon 异步 onClick reject → notify.error 给反馈', async () => {
    const notify = await import('../../notifications/notify');
    const errSpy = vi.spyOn(notify.notify, 'error').mockImplementation(() => {});
    coApp.ribbon.register({
      id: 'plugin.boom',
      title: 'Boom',
      icon: <span>B</span>,
      onClick: () => Promise.reject(new Error('plugin failed')),
    });
    const { container } = render(<IconSidebar />);
    const btn = container.querySelector(
      'button[title="Boom"]',
    ) as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(btn);
      await Promise.resolve();
    });
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(errSpy.mock.calls[0]![0]).toContain('plugin failed');
    errSpy.mockRestore();
  });

  it('subscribe → 后注册立即出现', () => {
    const { container } = render(<IconSidebar />);
    expect(container.querySelector('button[title="late"]')).toBeNull();
    act(() => {
      coApp.ribbon.register({
        id: 'plugin.late',
        title: 'late',
        icon: <span>L</span>,
        onClick: vi.fn(),
      });
    });
    expect(container.querySelector('button[title="late"]')).not.toBeNull();
  });
});

describe('IconSidebar — updateCount 角标', () => {
  it('=0 → 不渲染角标', () => {
    const { container } = render(<IconSidebar />);
    expect(
      container.querySelector('[aria-label$="个插件可更新"]'),
    ).toBeNull();
  });

  it('=3 → 角标显「3」', () => {
    setUpdatable(3);
    const { container } = render(<IconSidebar />);
    const badge = container.querySelector(
      '[aria-label="3 个插件可更新"]',
    );
    expect(badge).not.toBeNull();
    expect(badge!.textContent).toBe('3');

    // a11y(A34):角标须经 aria-describedby 关联到 Settings 按钮(聚焦时 AT 读出更新数)。
    const settingsBtn = container.querySelector(
      'button[aria-label="设置"]',
    ) as HTMLButtonElement;
    const describedBy = settingsBtn.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(badge!.id).toBe(describedBy); // 指向角标元素
  });

  // 角标 pointer-events-none,自身 title 鼠标悬停不到:更新描述拼进齿轮按钮的悬停提示
  //(VSCode compositeBarActions computeTitle「名称 (键位) - 角标描述」);角标不再挂无效 title。
  it('有更新 → 齿轮悬停提示「设置 - N 个插件可更新」,角标无 title;无更新 → 只有「设置」', () => {
    setUpdatable(3);
    const { container, unmount } = render(<IconSidebar />);
    const btn = container.querySelector('button[aria-label="设置"]')!;
    expect(btn.getAttribute('title')).toBe('设置 - 3 个插件可更新');
    expect(container.querySelector('[aria-label="3 个插件可更新"]')!.hasAttribute('title')).toBe(false);
    unmount();
    setUpdatable(0);
    const again = render(<IconSidebar />);
    expect(again.container.querySelector('button[aria-label="设置"]')!.getAttribute('title')).toBe('设置');
  });

  it('≥10 → 角标显「9+」', () => {
    setUpdatable(12);
    const { container } = render(<IconSidebar />);
    const badge = container.querySelector(
      '[aria-label="12 个插件可更新"]',
    );
    expect(badge).not.toBeNull();
    expect(badge!.textContent).toBe('9+');
  });
});

// 第 170 轮 B2:矮窗口里 ribbon 图标多时,上半部分(flex-col justify-between 无溢出处理)把底部「设置」齿轮推出窗口 / 压到状态栏下。
// VSCode 活动栏底部全局操作始终可见(上半部分溢出收进「…」)—— 这里不加溢出菜单:上半部分可纵向滚动(隐藏滚动条,
// 键盘 roving 聚焦时浏览器滚入视图),图标不被压扁,底部设置区不收缩。
describe('IconSidebar — 矮窗口溢出', () => {
  it('上半部分 min-h-0 + 纵向滚动(隐藏滚动条)、图标不收缩;底部设置区不收缩', () => {
    for (const id of ['a', 'b', 'c']) {
      coApp.ribbon.register({ id: `plugin.${id}`, title: id, icon: <span>{id}</span>, onClick: vi.fn() });
    }
    const { container } = render(<IconSidebar />);
    const aside = container.querySelector('aside')!;
    const [top, bottom] = [aside.firstElementChild!, aside.lastElementChild!];
    expect(top.querySelector('button[title="a"]')).not.toBeNull();
    expect(top.className.split(' ')).toEqual(
      expect.arrayContaining(['min-h-0', 'overflow-y-auto', '[scrollbar-width:none]', '[&>*]:shrink-0']),
    );
    expect(bottom.querySelector('button[title="设置"]')).not.toBeNull();
    expect(bottom.className.split(' ')).toContain('shrink-0');
  });

  // 第 171 轮 A1-1:-my-1 让溢出时的裁剪框向下伸进齿轮 4px、滚到底时最后图标贴着齿轮 → 只向上借 4px,下方留 4px 外边距
  //(几何由 e2e window-min-size-layout 验证)
  it('滚动区只向上借 4px(-mt-1),下方留 4px 外边距(mb-1),不用负的下外边距', () => {
    const { container } = render(<IconSidebar />);
    const classes = container.querySelector('aside')!.firstElementChild!.className.split(' ');
    expect(classes).toEqual(expect.arrayContaining(['-mt-1', 'mb-1', 'py-1']));
    expect(classes.some((c) => c === '-my-1' || c === '-mb-1')).toBe(false);
  });
});

// 插件热重载(停用 → 重新激活)期间 ribbon 按钮卸载重挂:焦点不掉到 body(同设置页签,BDD: plugin-settings-section)。
describe('IconSidebar — ribbon 热重载后焦点', () => {
  function setup() {
    const spec = { id: 'acme.hot', title: 'Hot Ribbon', icon: <span>H</span>, onClick: vi.fn() };
    let d = coApp.ribbon.register(spec);
    const utils = render(<IconSidebar />);
    const ribbon = () => utils.container.querySelector<HTMLButtonElement>('button[title="Hot Ribbon"]');
    act(() => ribbon()!.focus());
    return {
      ...utils,
      ribbon,
      explorer: () => utils.container.querySelector<HTMLButtonElement>('button[title="隐藏资源管理器"]'),
      unregister: () => act(() => d.dispose()),
      reregister: () => act(() => void (d = coApp.ribbon.register({ ...spec }))),
    };
  }

  it('按钮卸载 → 焦点回落活动栏停靠点;同 id 重新出现 → 焦点交回新按钮', () => {
    const { ribbon, explorer, unregister, reregister } = setup();
    unregister();
    expect(document.activeElement).toBe(explorer());
    reregister();
    expect(document.activeElement).toBe(ribbon());
  });

  it('同一次提交里注销 + 重新注册 → 焦点直接交回新按钮', () => {
    const { ribbon, unregister, reregister } = setup();
    act(() => {
      unregister();
      reregister();
    });
    expect(document.activeElement).toBe(ribbon());
  });

  it('焦点已被移到别处 → 不抢', () => {
    const { ribbon, unregister, reregister } = setup();
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    try {
      act(() => outside.focus());
      unregister();
      reregister();
      expect(document.activeElement).toBe(outside);
      expect(ribbon()).not.toBeNull();
    } finally {
      outside.remove();
    }
  });

  it('回落后用户把焦点移走 → 按钮重新出现时不再抢回', () => {
    const { container, explorer, unregister, reregister } = setup();
    unregister();
    expect(document.activeElement).toBe(explorer());
    const settings = container.querySelector<HTMLButtonElement>('button[title="设置"]')!;
    act(() => settings.focus());
    reregister();
    expect(document.activeElement).toBe(settings);
  });
});

describe('IconSidebar — 无账户 chip', () => {
  it('产品无账户体系:底部不渲染虚构的账户头像 / 订阅档位,只有 Settings', () => {
    const { container } = render(<IconSidebar />);
    expect(container.textContent).not.toContain('CD');
    expect(container.querySelector('[title*="Plan"]')).toBeNull();
    // 底部分组只剩 Settings 齿轮一个入口(无更新角标时)
    const bottom = container.querySelector('aside')!.lastElementChild!;
    expect(bottom.children).toHaveLength(1);
    expect(bottom.querySelector('button[title="设置"]')).not.toBeNull();
  });
});
