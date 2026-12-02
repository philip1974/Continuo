// @vitest-environment jsdom
// BDD: marketplace-auto-check-updates —— 设置 extensions.autoCheckUpdates(默认开)关掉后:启动不检查、打开市场页不顺带检查,
// 零更新检查请求(索引 / manifest 用替身计数);市场页「检查更新」手动检查。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';

vi.mock('../../marketplace/fetcher', () => ({
  MARKETPLACE_NETWORK: 'MARKETPLACE_NETWORK',
  fetchMarketplaceIndex: vi.fn(),
  fetchPluginManifest: vi.fn(),
}));
vi.mock('../../marketplace/reviews-fetcher', () => ({ fetchAllReviews: vi.fn(async () => new Map()) }));
const announceMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/announce', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/announce')>()),
  announce: announceMock,
}));
const installedPlugins = vi.hoisted(() => ({ ids: ['a'] as string[] }));
vi.mock('../../plugins/PluginManager', async () => {
  const { asSubscribableManager } = await import('../plugins-tab-content/fake-user-plugin-manager');
  const mgr = {
    listAll: () =>
      installedPlugins.ids.map((id) => ({ id, manifest: { id, name: id.toUpperCase(), version: '1.0.0' }, status: 'enabled' })),
    adoptInstalled: async () => true,
  };
  return { getUserPluginManager: () => asSubscribableManager(mgr), setUserPluginManager: vi.fn() };
});

import { fetchMarketplaceIndex, fetchPluginManifest } from '../../marketplace/fetcher';
import { initPluginsThenCheckUpdates } from '../../marketplace/startup-update-check';
import { autoCheckUpdatesEnabled, checkUpdatesWhenAutoCheckEnabled, useUpdateStore } from '../../marketplace/update-store';
import { MarketplaceTab } from '../../marketplace/MarketplaceTab';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { EXTENSIONS_AUTO_CHECK_UPDATES } from '../../plugins/settings/core-setting-specs';
import { setLocale, t } from '@/i18n';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';
import { flushMicrotasks } from '../_helpers/async';
import { notifyUserPluginListChanged } from '../plugins-tab-content/fake-user-plugin-manager';

const indexMock = fetchMarketplaceIndex as unknown as ReturnType<typeof vi.fn>;
const manifestMock = fetchPluginManifest as unknown as ReturnType<typeof vi.fn>;
const ENTRY = { id: 'a', name: 'A', description: 'd', author: 'me', repo: 'me/a', branch: 'main', tags: [], verified: false };
const realRefresh = useUpdateStore.getState().refresh;

function setAutoCheck(on: boolean | undefined): void {
  const { setValue, reset } = useSettingsValuesStore.getState();
  if (on === undefined) reset(EXTENSIONS_AUTO_CHECK_UPDATES.id);
  else setValue(EXTENSIONS_AUTO_CHECK_UPDATES.id, on);
}

beforeEach(() => {
  setLocale('en');
  installedPlugins.ids = ['a'];
  notifyUserPluginListChanged();
  indexMock.mockReset();
  indexMock.mockResolvedValue([ENTRY]);
  manifestMock.mockReset();
  manifestMock.mockResolvedValue({ id: 'a', name: 'A', version: '1.0.0' });
  useUpdateStore.setState({ remoteVersions: new Map(), dismissed: new Map(), refresh: realRefresh });
  setAutoCheck(undefined);
});
afterEach(() => cleanup());

describe('设置项', () => {
  it('extensions.autoCheckUpdates:布尔、默认开、三语标题与说明', () => {
    expect(EXTENSIONS_AUTO_CHECK_UPDATES).toMatchObject({ id: 'extensions.autoCheckUpdates', type: 'boolean', default: true });
    for (const cat of [en, zh, ko] as Array<Record<string, string>>) {
      expect(cat[EXTENSIONS_AUTO_CHECK_UPDATES.titleKey!]).toBeTruthy();
      expect(cat[EXTENSIONS_AUTO_CHECK_UPDATES.descriptionKey!]).toBeTruthy();
    }
    expect(autoCheckUpdatesEnabled()).toBe(true);
    setAutoCheck(false);
    expect(autoCheckUpdatesEnabled()).toBe(false);
  });
});

describe('启动检查', () => {
  const manager = () => ({ init: vi.fn(async () => {}), whenScanned: vi.fn(async () => {}) });

  it('关掉 → 插件扫描完成后不检查:更新检查零请求', async () => {
    setAutoCheck(false);
    await initPluginsThenCheckUpdates(manager(), () => useUpdateStore.getState().refresh(), autoCheckUpdatesEnabled);
    await flushMicrotasks(10);
    expect(indexMock).not.toHaveBeenCalled();
    expect(manifestMock).not.toHaveBeenCalled();
  });

  it('默认(开)→ 扫描完成后检查(拉索引与已装插件的 manifest)', async () => {
    await initPluginsThenCheckUpdates(manager(), () => useUpdateStore.getState().refresh(), autoCheckUpdatesEnabled);
    await waitFor(() => expect(manifestMock).toHaveBeenCalledTimes(1));
    expect(indexMock).toHaveBeenCalledTimes(1);
  });
});

describe('插件市场页', () => {
  it('关掉 → 打开市场页只拉列表,不顺带检查更新(manifest 零请求);「检查更新」手动检查,没有新版本 → 说明已是最新', async () => {
    setAutoCheck(false);
    const { container, getByRole } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    await act(() => flushMicrotasks(10));
    expect(indexMock).toHaveBeenCalledTimes(1); // 市场列表本身
    expect(manifestMock).not.toHaveBeenCalled();

    fireEvent.click(getByRole('button', { name: t('marketplace.check_updates') }));
    await waitFor(() => expect(manifestMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(container.textContent).toContain(t('marketplace.updates_none')));
  });

  it('开着 → 打开市场页顺带检查(同此前行为)', async () => {
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    await waitFor(() => expect(manifestMock).toHaveBeenCalledTimes(1));
  });
});

describe('「检查更新」三态:有更新 / 已是最新 / 检查失败(VSCode checkForUpdates 拉取失败即报错)', () => {
  const NETWORK_TEXT = () => t('errors.MARKETPLACE_NETWORK');
  beforeEach(() => announceMock.mockClear());
  // 结果提示只静态显示(不带 live 属性:与内容同次出现的 live region 多数读屏不播),经常驻播报区播一次:失败 assertive,其余 polite。
  const noteOf = (container: HTMLElement): HTMLElement => {
    const note = container.querySelector<HTMLElement>('[data-update-check-note]')!;
    expect(note.matches('[role], [aria-live]')).toBe(false);
    return note;
  };
  const announcedOf = (text: string) => announceMock.mock.calls.filter((c) => c[0] === text).map((c) => (c[1] as { politeness: string }).politeness);

  async function renderAndCheck() {
    setAutoCheck(false); // 不让挂载时的自动检查干扰计数
    const view = render(<MarketplaceTab />);
    await waitFor(() => expect(view.container.textContent).toContain('A'));
    fireEvent.click(view.getByRole('button', { name: t('marketplace.check_updates') }));
    await waitFor(() => expect(manifestMock).toHaveBeenCalledTimes(1));
    await act(() => flushMicrotasks(10));
    return view;
  }

  it('断网:manifest 拉取失败 → 不显示「已是最新」,显示检查失败(assertive 播报,本地化「无法连接插件市场」)', async () => {
    manifestMock.mockRejectedValue(new Error('MARKETPLACE_NETWORK'));
    const { container } = await renderAndCheck();
    expect(container.textContent).not.toContain(t('marketplace.updates_none'));
    const text = t('marketplace.updates_failed', { message: NETWORK_TEXT() });
    expect(noteOf(container).textContent).toBe(text);
    expect(announcedOf(text)).toEqual(['assertive']);
  });

  it('索引回落缓存(拉不到最新索引)→ 同样显示检查失败,不说已是最新', async () => {
    setAutoCheck(false);
    const view = render(<MarketplaceTab />);
    await waitFor(() => expect(view.container.textContent).toContain('A'));
    indexMock.mockImplementation(async (_force: boolean, onStale?: (e: unknown) => void) => {
      onStale?.(new Error('MARKETPLACE_NETWORK'));
      return [ENTRY];
    });
    fireEvent.click(view.getByRole('button', { name: t('marketplace.check_updates') }));
    await waitFor(() => expect(noteOf(view.container).textContent).toContain(NETWORK_TEXT()));
    expect(view.container.textContent).not.toContain(t('marketplace.updates_none'));
    expect(announcedOf(noteOf(view.container).textContent!)).toEqual(['assertive']);
  });

  // 第七十三轮审计 A5:全部失败也说「部分」且 role=status;HTTP 500 说成网络问题且标点重叠(「…再试。：HTTP 500」);不列插件名
  it('全部失败但已知有更新(沿用上次远端版本)→ 显示「更新」,提示是「检查更新失败」(assertive),不说「部分」', async () => {
    useUpdateStore.setState({ remoteVersions: new Map([['a', '2.0.0']]) });
    manifestMock.mockRejectedValue(new Error('MARKETPLACE_NETWORK'));
    const { container } = await renderAndCheck();
    expect(container.textContent).toContain(t('marketplace.update_to', { version: '2.0.0' }));
    const text = t('marketplace.updates_failed', { message: NETWORK_TEXT() });
    expect(noteOf(container).textContent).toBe(text);
    expect(announcedOf(text)).toEqual(['assertive']);
    expect(container.textContent).not.toContain(t('marketplace.updates_none'));
  });

  it('只有部分插件没拉到 → 「部分插件未能检查更新」列出插件名(polite 播报,非 assertive);HTTP 错误不说成网络问题', async () => {
    installedPlugins.ids = ['a', 'b', 'c'];
    act(() => notifyUserPluginListChanged()); // 假 manager 按代际缓存 listAll
    indexMock.mockResolvedValue(['a', 'b', 'c'].map((id) => ({ ...ENTRY, id, name: `Plugin ${id.toUpperCase()}`, repo: `me/${id}` })));
    manifestMock.mockImplementation(async (e: { id: string }) => {
      if (e.id === 'a') return { id: 'a', name: 'A', version: '1.0.0' };
      throw Object.assign(new Error('MARKETPLACE_NETWORK'), { status: 500 });
    });
    setAutoCheck(false);
    const view = render(<MarketplaceTab />);
    await waitFor(() => expect(view.container.textContent).toContain('Plugin A'));
    fireEvent.click(view.getByRole('button', { name: t('marketplace.check_updates') }));
    await waitFor(() => expect(manifestMock).toHaveBeenCalledTimes(3));
    await act(() => flushMicrotasks(10));
    const http = t('marketplace.error_http', { status: 500 });
    expect(http).not.toContain(NETWORK_TEXT());
    const text = t('marketplace.updates_partial_failed', { names: 'Plugin B and Plugin C', message: http });
    const note = noteOf(view.container);
    expect(note.textContent).toBe(text);
    expect(note.classList.contains('text-error')).toBe(false);
    expect(announcedOf(text)).toEqual(['polite']);
  });

  it('全部是 HTTP 错误 → 「检查更新失败:插件市场返回错误(HTTP 500)」,句末标点不重叠(三语)', async () => {
    manifestMock.mockRejectedValue(Object.assign(new Error('MARKETPLACE_NETWORK'), { status: 500 }));
    for (const locale of ['en', 'zh', 'ko'] as const) {
      setLocale(locale);
      cleanup();
      manifestMock.mockClear();
      const { container } = await renderAndCheck();
      const text = noteOf(container).textContent!;
      expect(text).toBe(t('marketplace.updates_failed', { message: t('marketplace.error_http', { status: 500 }) }));
      expect(text).toContain('HTTP 500');
      expect(text).not.toMatch(/[.。]\s*[:：]/);
    }
  });

  it('检查完整且没有新版本 → 已是最新(polite 播报),无失败提示;再检查一次再播', async () => {
    const view = await renderAndCheck();
    expect(noteOf(view.container).textContent).toBe(t('marketplace.updates_none'));
    expect(view.queryByRole('alert')).toBeNull();
    expect(announcedOf(t('marketplace.updates_none'))).toEqual(['polite']);
    fireEvent.click(view.getByRole('button', { name: t('marketplace.check_updates') }));
    await waitFor(() => expect(manifestMock).toHaveBeenCalledTimes(2));
    await act(() => flushMicrotasks(10));
    expect(announcedOf(t('marketplace.updates_none'))).toEqual(['polite', 'polite']);
  });

  it('文案三语齐全', () => {
    for (const cat of [en, zh, ko] as Array<Record<string, string>>) {
      expect(cat['marketplace.updates_failed']).toContain('{message}');
      expect(cat['marketplace.updates_partial_failed']).toContain('{message}');
      expect(cat['marketplace.updates_partial_failed']).toContain('{names}');
      expect(cat['marketplace.error_http']).toContain('{status}');
    }
  });
});

describe('设置由关变开 → 立即检查一次(VSCode onDidChangeConfiguration → checkForUpdates)', () => {
  it('关 → 开(本窗口改)检查一次;开着再写开 / 开 → 关不检查', () => {
    setAutoCheck(false);
    const refresh = vi.fn(async () => undefined);
    const off = checkUpdatesWhenAutoCheckEnabled(refresh);
    try {
      setAutoCheck(true);
      expect(refresh).toHaveBeenCalledTimes(1);
      setAutoCheck(true);
      setAutoCheck(undefined); // 回到默认(开)
      expect(refresh).toHaveBeenCalledTimes(1);
      setAutoCheck(false);
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it('别的窗口改(main 广播同步整份设置记录到本窗口 store)→ 同样检查', () => {
    setAutoCheck(false);
    const refresh = vi.fn(async () => undefined);
    const off = checkUpdatesWhenAutoCheckEnabled(refresh);
    try {
      useSettingsValuesStore.setState({ values: { [EXTENSIONS_AUTO_CHECK_UPDATES.id]: true } });
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it('取消订阅后不再检查', () => {
    setAutoCheck(false);
    const refresh = vi.fn(async () => undefined);
    checkUpdatesWhenAutoCheckEnabled(refresh)();
    setAutoCheck(true);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('主窗启动时接线(main-app 调用 checkUpdatesWhenAutoCheckEnabled 并传入 update-store 的 refresh)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(__dirname, '../../main-app.ts'), 'utf8');
    expect(src).toMatch(/checkUpdatesWhenAutoCheckEnabled\(\(\) => useUpdateStore\.getState\(\)\.refresh\(\)\)/);
  });
});
