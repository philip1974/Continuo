// @vitest-environment jsdom
// BDD: marketplace-reviews-token —— 评分只用专用令牌 CONTINUO_MARKETPLACE_GITHUB_TOKEN(不读 GITHUB_TOKEN);用了令牌时标明。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';

vi.mock('../../marketplace/fetcher', () => ({
  MARKETPLACE_NETWORK: 'MARKETPLACE_NETWORK',
  fetchMarketplaceIndex: vi.fn(),
  fetchPluginManifest: vi.fn(),
}));
vi.mock('../../plugins/PluginManager', async () => {
  const { asSubscribableManager } = await import('../plugins-tab-content/fake-user-plugin-manager');
  const mgr = { listAll: () => [], adoptInstalled: async () => true };
  return { getUserPluginManager: () => asSubscribableManager(mgr), setUserPluginManager: vi.fn() };
});

import { fetchReviewNodes } from '../../../electron/main/services/marketplace-reviews.service';
import { fetchMarketplaceIndex } from '../../marketplace/fetcher';
import { MarketplaceTab } from '../../marketplace/MarketplaceTab';
import { useReviewsStore } from '../../marketplace/reviews-store';
import { useUpdateStore } from '../../marketplace/update-store';
import { setLocale, t } from '@/i18n';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

const emptyPage = () =>
  new Response(JSON.stringify({ data: { repository: { discussions: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } }), {
    status: 200,
  });

beforeEach(() => {
  vi.unstubAllEnvs();
  setLocale('en');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  cleanup();
});

describe('main:只认专用令牌', () => {
  it('只设了 GITHUB_TOKEN → 不可用,不发任何请求', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'ghp_general');
    vi.stubEnv('CONTINUO_MARKETPLACE_GITHUB_TOKEN', '');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(await fetchReviewNodes()).toEqual({ available: false, nodes: [] });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('设了 CONTINUO_MARKETPLACE_GITHUB_TOKEN → 带它请求(同时设了 GITHUB_TOKEN 也不用后者)', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'ghp_general');
    vi.stubEnv('CONTINUO_MARKETPLACE_GITHUB_TOKEN', 'ghp_dedicated');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(emptyPage());
    const r = await fetchReviewNodes();
    expect(r.available).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect((fetchSpy.mock.calls[0]![1]!.headers as Record<string, string>)['Authorization']).toBe('Bearer ghp_dedicated');
  });
});

describe('评分区标明「以你的 GitHub 身份获取」', () => {
  const show = async (state: Partial<ReturnType<typeof useReviewsStore.getState>>) => {
    (fetchMarketplaceIndex as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'a', name: 'A', description: 'd', author: 'me', repo: 'me/a', branch: 'main', tags: [], verified: false },
    ]);
    useUpdateStore.setState({ refresh: async () => ({ ok: true, failed: 0 }) });
    useReviewsStore.setState({ byPid: new Map(), loading: false, error: null, unavailable: false, lastFetchedAt: null, refresh: async () => {}, ...state });
    const view = render(<MarketplaceTab />);
    await waitFor(() => expect(view.container.textContent).toContain('A'));
    return view.container.textContent ?? '';
  };

  it('评分已取得 → 显示说明', async () => {
    expect(await show({ lastFetchedAt: 1 })).toContain(t('marketplace.reviews.via_token'));
  });

  it('未配置令牌(不可用)/ 尚未取得 / 出错 → 不显示', async () => {
    expect(await show({ lastFetchedAt: 1, unavailable: true })).not.toContain(t('marketplace.reviews.via_token'));
    cleanup();
    expect(await show({ lastFetchedAt: null })).not.toContain(t('marketplace.reviews.via_token'));
    cleanup();
    expect(await show({ lastFetchedAt: 1, error: 'HTTP 503' })).not.toContain(t('marketplace.reviews.via_token'));
  });
});

describe('文案', () => {
  it('三语「未配置」提示写新变量名,不再提裸 GITHUB_TOKEN;「以你的 GitHub 身份」说明三语都有', () => {
    for (const cat of [en, zh, ko]) {
      expect(cat['marketplace.reviews.unavailable']).toContain('CONTINUO_MARKETPLACE_GITHUB_TOKEN');
      expect(cat['marketplace.reviews.unavailable']).not.toMatch(/(?<![A-Z_])GITHUB_TOKEN/);
      expect(cat['marketplace.reviews.via_token']).toBeTruthy();
    }
  });
});
