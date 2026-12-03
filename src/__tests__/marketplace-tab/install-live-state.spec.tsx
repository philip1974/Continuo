// @vitest-environment jsdom
// BDD: marketplace-tab —— 安装结果文案只写「已安装」,启用结果从 PluginManager 实时状态派生(见同目录 README)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';

vi.mock('../../marketplace/fetcher', () => ({
  MARKETPLACE_NETWORK: 'MARKETPLACE_NETWORK',
  fetchMarketplaceIndex: vi.fn(),
  fetchPluginManifest: vi.fn().mockResolvedValue({ id: '_', name: '_', version: '0.0.0' }),
}));

const { state } = vi.hoisted(() => ({ state: { list: [] as unknown[] } }));
vi.mock('../../plugins/PluginManager', async () => {
  const { asSubscribableManager } = await import('../plugins-tab-content/fake-user-plugin-manager');
  const mgr = { listAll: () => state.list, adoptInstalled: async () => true, reload: async () => undefined };
  return { getUserPluginManager: () => asSubscribableManager(mgr), setUserPluginManager: vi.fn() };
});

import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { notifyUserPluginListChanged } from '../plugins-tab-content/fake-user-plugin-manager';
import { MarketplaceTab } from '../../marketplace/MarketplaceTab';
import { fetchMarketplaceIndex } from '../../marketplace/fetcher';
import { useUpdateStore } from '../../marketplace/update-store';
import { _resetPendingInstallsForTest } from '../../plugins/pending-installs-store';
import { _resetInstallOpsForTest } from '../../plugins/install-ops-store';

const fetchIndexMock = fetchMarketplaceIndex as unknown as ReturnType<typeof vi.fn>;

function installApi(installFromGit: ReturnType<typeof vi.fn>): void {
  Object.defineProperty(window, 'api', {
    value: { plugins: { installFromGit } },
    writable: true,
    configurable: true,
  });
  captureLmApi();
}

const listItem = (id: string, status: string, error?: { code: string; message: string; params?: Record<string, string> }) => ({
  id,
  manifest: { id, name: id.toUpperCase(), version: '1.0.0' },
  status,
  ...(error ? { error } : {}),
});

function setList(list: unknown[]): void {
  act(() => {
    state.list = list;
    notifyUserPluginListChanged();
  });
}

beforeEach(() => {
  _resetLmApiForTest();
  _resetPendingInstallsForTest();
  _resetInstallOpsForTest();
  state.list = [];
  notifyUserPluginListChanged();
  useUpdateStore.setState({ remoteVersions: new Map(), dismissed: new Map(), refresh: async () => ({ ok: true, failed: 0 }) });
  fetchIndexMock.mockReset();
  fetchIndexMock.mockResolvedValue([
    { id: 'a', name: 'A', description: 'd', author: 'me', repo: 'me/a', branch: 'main', tags: [], verified: false },
  ]);
});
afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
});

describe('市场卡片安装', () => {
  it('成功文案只写「已安装 A v1.0.0」;启用结果随插件实时状态显示(权限被拒 → 失败原因;启用 → 已启用)', async () => {
    installApi(vi.fn().mockResolvedValue({ ok: true, data: { id: 'a', name: 'A', version: '1.0.0' } }));
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '安装')!);
    await waitFor(() => expect(container.textContent).toContain('已安装 A v1.0.0'));
    expect(container.textContent).not.toContain('已启用');

    setList([listItem('a', 'failed', { code: 'PERMISSION_DENIED', message: 'fs', params: { perms: 'fs' } })]);
    const reason = container.querySelector('[data-code="PERMISSION_DENIED"]');
    expect(reason?.textContent).toBe('所需权限已被拒绝：文件系统');
    // 失败播报只由 PluginFailureNotifier 的通知负责(同插件页):卡片上的原因是静态说明,不是 alert。
    expect(reason!.closest('[role=alert],[aria-live]')).toBeNull();
    expect(container.textContent).not.toContain('已启用');

    setList([listItem('a', 'enabled')]);
    expect(container.textContent).toContain('已启用');
    expect(container.textContent).not.toContain('所需权限已被拒绝');

    setList([listItem('a', 'disabled')]);
    expect(container.textContent).toContain('已禁用');
  });
});

describe('结果消息随安装状态失效', () => {
  const clickInstall = async (container: HTMLElement) => {
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '安装')!);
  };

  it('卡片:卸载(含其它窗口卸载)后不再显示「已安装 A v1.0.0」,按钮回到「安装」', async () => {
    installApi(vi.fn().mockResolvedValue({ ok: true, data: { id: 'a', name: 'A', version: '1.0.0' } }));
    const { container } = render(<MarketplaceTab />);
    await clickInstall(container);
    await waitFor(() => expect(container.textContent).toContain('已安装 A v1.0.0'));
    setList([listItem('a', 'enabled')]);
    expect(container.textContent).toContain('已安装 A v1.0.0');
    setList([]);
    expect(container.textContent).not.toContain('已安装 A v1.0.0');
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent === '安装')).toBe(true);
  });

  it('卡片:已装版本变了(别处更新)→ 旧的「已安装 A v1.0.0」不再显示', async () => {
    installApi(vi.fn().mockResolvedValue({ ok: true, data: { id: 'a', name: 'A', version: '1.0.0' } }));
    const { container } = render(<MarketplaceTab />);
    await clickInstall(container);
    await waitFor(() => expect(container.textContent).toContain('已安装 A v1.0.0'));
    setList([{ ...listItem('a', 'enabled'), manifest: { id: 'a', name: 'A', version: '2.0.0' } }]);
    expect(container.textContent).not.toContain('已安装 A v1.0.0');
  });

  // 覆盖更新写消息时列表仍是旧版本(from)。from 豁免只到观察到新版本为止:之后卸载再装回旧版本,不再显示「已更新到 v2」。
  const v = (version: string) => ({ ...listItem('a', 'enabled'), enabledIntent: true, manifest: { id: 'a', name: 'A', version } });
  const updateToV2 = async () => {
    setList([v('1.0.0')]);
    useUpdateStore.setState({ remoteVersions: new Map([['a', '2.0.0']]) });
    installApi(vi.fn().mockResolvedValue({ ok: true, data: { id: 'a', name: 'A', version: '2.0.0' } }));
    const view = render(<MarketplaceTab />);
    await waitFor(() => expect(view.container.textContent).toContain('A'));
    fireEvent.click(Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent?.includes('更新到'))!);
    await waitFor(() => expect(view.container.textContent).toContain('已更新到 A v2.0.0'));
    return view;
  };

  it('卡片:v1→v2 更新后卸载、再装回 v1 → 不再显示「已更新到 A v2.0.0」', async () => {
    const { container } = await updateToV2();
    setList([v('2.0.0')]);
    expect(container.textContent).toContain('已更新到 A v2.0.0');
    setList([]);
    setList([v('1.0.0')]);
    expect(container.textContent).not.toContain('已更新到 A v2.0.0');
  });

  it('卡片:页面没挂着时经历 v2 → 卸载 → 装回 v1,回来也不显示「已更新到 A v2.0.0」', async () => {
    const { unmount } = await updateToV2();
    unmount();
    setList([v('2.0.0')]);
    setList([]);
    setList([v('1.0.0')]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    expect(container.textContent).not.toContain('已更新到 A v2.0.0');
  });

  it('卡片:「已安装,重启后加载」(EEXIST)在插件登记后又被卸载(其它窗口)→ 不再显示', async () => {
    installApi(vi.fn().mockResolvedValue({ ok: false, code: 'EEXIST', message: 'exists' }));
    const { container } = render(<MarketplaceTab />);
    await clickInstall(container);
    await waitFor(() => expect(container.textContent).toContain('重启 Continuo 后加载'));
    setList([listItem('a', 'enabled')]);
    expect(container.textContent).toContain('重启 Continuo 后加载');
    setList([]);
    expect(container.textContent).not.toContain('重启 Continuo 后加载');
  });

  it('Git URL 段:「已安装,重启后加载」(EEXIST 带回插件身份)在插件登记后又被卸载 → 不再显示', async () => {
    installApi(
      vi.fn().mockResolvedValue({ ok: false, code: 'EEXIST', message: 'exists', details: { id: 'p', name: 'P', version: '0.1.0' } }),
    );
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('从 Git URL 安装'));
    const input = container.querySelector('input[placeholder^="https"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/x/p.git' } });
    fireEvent.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '安装插件')!);
    await waitFor(() => expect(container.textContent).toContain('P 已安装'));
    setList([{ ...listItem('p', 'enabled'), manifest: { id: 'p', name: 'P', version: '0.1.0' } }]);
    expect(container.textContent).toContain('P 已安装');
    setList([]);
    expect(container.textContent).not.toContain('P 已安装');
  });

  it('卡片:失败消息不随列表变化清除', async () => {
    installApi(vi.fn().mockResolvedValue({ ok: false, code: 'GIT_CLONE_FAILED', message: 'boom' }));
    const { container } = render(<MarketplaceTab />);
    await clickInstall(container);
    await waitFor(() => expect(container.textContent).toContain('boom'));
    setList([]);
    expect(container.textContent).toContain('boom');
  });

  it('Git URL 段:卸载后不再显示「已安装 P v0.1.0」', async () => {
    installApi(vi.fn().mockResolvedValue({ ok: true, data: { id: 'p', name: 'P', version: '0.1.0' } }));
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('从 Git URL 安装'));
    const input = container.querySelector('input[placeholder^="https"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/x/p.git' } });
    fireEvent.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '安装插件')!);
    await waitFor(() => expect(container.textContent).toContain('已安装 P v0.1.0'));
    setList([{ ...listItem('p', 'enabled'), manifest: { id: 'p', name: 'P', version: '0.1.0' } }]);
    expect(container.textContent).toContain('已安装 P v0.1.0');
    expect(container.textContent).toContain('已启用');
    setList([]);
    expect(container.textContent).not.toContain('已安装 P v0.1.0');
  });
});

describe('授权待定', () => {
  it('授权弹窗未答复(grantPending)时卡片不显示 / 播报「已启用」;答复后照实时状态显示', async () => {
    installApi(vi.fn());
    setList([{ ...listItem('a', 'enabled'), grantPending: true }]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    expect(container.textContent).not.toContain('已启用');
    setList([listItem('a', 'enabled')]);
    expect(container.textContent).toContain('已启用');
  });
});

describe('Git URL 段安装', () => {
  it('成功文案只写「已安装 P v0.1.0」,随后显示所装插件的实时状态', async () => {
    installApi(vi.fn().mockResolvedValue({ ok: true, data: { id: 'p', name: 'P', version: '0.1.0' } }));
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('从 Git URL 安装'));
    const input = container.querySelector('input[placeholder^="https"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/x/p.git' } });
    fireEvent.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '安装插件')!);
    await waitFor(() => expect(container.textContent).toContain('已安装 P v0.1.0'));
    expect(container.textContent).not.toContain('已启用');
    // 列表里登记的是刚装的版本(0.1.0)。
    const manifest = { id: 'p', name: 'P', version: '0.1.0' };
    setList([{ ...listItem('p', 'failed', { code: 'EXCEPTION', message: 'kaput' }), manifest }]);
    expect(container.textContent).toContain('激活失败：kaput');
    setList([{ ...listItem('p', 'enabled'), manifest }]);
    expect(container.textContent).toContain('已启用');
  });
});
