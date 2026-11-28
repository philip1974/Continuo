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
vi.mock('../../plugins/PluginManager', async () => {
  const { asSubscribableManager } = await import('../plugins-tab-content/fake-user-plugin-manager');
  const mgr = {
    listAll: () => [{ id: 'a', manifest: { id: 'a', name: 'A', version: '1.0.0' }, status: 'enabled' }],
    adoptInstalled: async () => true,
  };
  return { getUserPluginManager: () => asSubscribableManager(mgr), setUserPluginManager: vi.fn() };
});

import { fetchMarketplaceIndex, fetchPluginManifest } from '../../marketplace/fetcher';
import { initPluginsThenCheckUpdates } from '../../marketplace/startup-update-check';
import { autoCheckUpdatesEnabled, useUpdateStore } from '../../marketplace/update-store';
import { MarketplaceTab } from '../../marketplace/MarketplaceTab';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { EXTENSIONS_AUTO_CHECK_UPDATES } from '../../plugins/settings/core-setting-specs';
import { setLocale, t } from '@/i18n';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';
import { flushMicrotasks } from '../_helpers/async';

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
