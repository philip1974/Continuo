// @vitest-environment jsdom
// BDD: workspace-trust / 界面:状态栏「受限模式」项(盾牌 + tooltip + 点击打开管理)、管理工作区信任对话框(信任只请 main 弹
// 原生对话框、不信任 / 删除只收紧)、命令面板命令、授权弹窗提示、git 装饰随信任变化即时刷新。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { WorkspaceTrustInfo, WorkspaceTrustState } from '../../../electron/shared/workspace-trust';

const h = vi.hoisted(() => ({
  getInfo: vi.fn(),
  requestTrust: vi.fn(),
  removeFolder: vi.fn(),
  onChanged: null as null | ((s: WorkspaceTrustState) => void),
  gitStatus: vi.fn(),
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    workspaceTrust: {
      getInfo: h.getInfo,
      requestTrust: h.requestTrust,
      removeFolder: h.removeFolder,
      onChanged: (cb: (s: WorkspaceTrustState) => void) => {
        h.onChanged = cb;
        return () => undefined;
      },
    },
    git: { status: h.gitStatus },
    fs: { onDirChanged: () => () => undefined },
  },
}));

import {
  MANAGE_WORKSPACE_TRUST_COMMAND_ID,
  RestrictedModeStatusItem,
  UntrustedWorkspaceNote,
  WorkspaceTrustModal,
  manageWorkspaceTrustCommandSpec,
  useManageWorkspaceTrustStore,
} from '../../shell/workspace-trust/WorkspaceTrust';
import { startWorkspaceTrustSync, useWorkspaceTrustStore } from '../../stores/workspace-trust.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useGitStatus, GIT_REFRESH_DEBOUNCE_MS } from '../../panels/Explorer/hooks/useGitStatus';
// 测试环境默认 locale = zh
import { zh } from '../../../electron/shared/i18n-locales/zh';

const ROOT = '/work/proj';
const push = (s: WorkspaceTrustState) => act(() => h.onChanged!(s));
const openManage = () => useManageWorkspaceTrustStore.getState().open();
const info = (over: Partial<WorkspaceTrustInfo> = {}): WorkspaceTrustInfo => ({
  root: ROOT,
  trusted: false,
  trustedBy: [],
  canUntrust: false,
  folders: [],
  persistBlocked: false,
  ...over,
});

beforeEach(() => {
  startWorkspaceTrustSync();
  useWorkspaceStore.setState({ root: ROOT });
  useWorkspaceTrustStore.setState({ state: null });
  useManageWorkspaceTrustStore.getState().close();
  h.getInfo.mockResolvedValue({ ok: true, data: info() });
  h.requestTrust.mockResolvedValue({ ok: true, data: false });
  h.removeFolder.mockResolvedValue({ ok: true, data: undefined });
  h.gitStatus.mockResolvedValue({ ok: true, data: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('状态栏「受限模式」项', () => {
  it('main 推「未受信任」→ 显示(tooltip 列出被禁用的功能);推「受信任」→ 即时消失;状态未知 / 别的根 → 不显示', () => {
    render(<RestrictedModeStatusItem className="" />);
    expect(screen.queryByText(zh['workspace_trust.status.text'])).toBeNull();
    push({ root: '/other', trusted: false });
    expect(screen.queryByText(zh['workspace_trust.status.text'])).toBeNull();
    push({ root: ROOT, trusted: false });
    const item = screen.getByRole('button', { name: new RegExp(zh['workspace_trust.status.text']) });
    expect(item.getAttribute('title')).toContain(zh['workspace_trust.feature.git']);
    expect(item.querySelector('svg')).not.toBeNull();
    push({ root: ROOT, trusted: true });
    expect(screen.queryByText(zh['workspace_trust.status.text'])).toBeNull();
  });

  it('prominent 底色(VSCode kind:prominent → statusBarItem.prominentBackground:Modern 主题 #6E768166,HC 默认黑 50%),悬停色叠在底色之上(prominentHoverBackground 默认 = hoverBackground)', () => {
    render(<RestrictedModeStatusItem className="" />);
    push({ root: ROOT, trusted: false });
    const item = screen.getByRole('button', { name: new RegExp(zh['workspace_trust.status.text']) });
    const classes = item.className.split(/\s+/);
    expect(classes).toContain('bg-statusbar-prominent');
    // 悬停是 background-image 叠加层,不替换 background-color(不透明的 bg-hover 换上去暗色下反而变暗,第 194 轮 A1)
    expect(classes).toEqual(
      expect.arrayContaining(['hover:bg-linear-to-r', 'hover:from-statusbar-prominent-hover', 'hover:to-statusbar-prominent-hover']),
    );
    expect(classes).not.toContain('hover:bg-hover');
    const css = readFileSync(resolve(__dirname, '../../styles/theme.css'), 'utf-8');
    const slot = (sel: string, name: string) =>
      css.match(new RegExp(`(?:^|\\n)${sel.replace('.', '\\.')}\\s*\\{[^}]*?--md-${name}:\\s*([^;]+);`))?.[1]?.trim();
    expect(slot(':root', 'statusbar-prominent')).toBe('#6e768166');
    expect(slot('.dark', 'statusbar-prominent')).toBe('#6e768166');
    expect(slot('.hc-black', 'statusbar-prominent')).toBe('rgba(0, 0, 0, 0.5)');
    expect(slot('.hc-light', 'statusbar-prominent')).toBe('rgba(0, 0, 0, 0.5)');
    expect(css).toMatch(/--color-statusbar-prominent:\s*var\(--md-statusbar-prominent\);/);
    // 悬停叠加色:light_modern #1F1F1F11 / dark_modern #F1F1F133 / hcDark Color.black / hcLight Color.white
    expect(slot(':root', 'statusbar-prominent-hover')).toBe('#1f1f1f11');
    expect(slot('.dark', 'statusbar-prominent-hover')).toBe('#f1f1f133');
    expect(slot('.hc-black', 'statusbar-prominent-hover')).toBe('#000000');
    expect(slot('.hc-light', 'statusbar-prominent-hover')).toBe('#ffffff');
    expect(css).toMatch(/--color-statusbar-prominent-hover:\s*var\(--md-statusbar-prominent-hover\);/);
  });

  it('点击 → 打开管理工作区信任对话框', async () => {
    render(
      <>
        <RestrictedModeStatusItem className="" />
        <WorkspaceTrustModal />
      </>,
    );
    push({ root: ROOT, trusted: false });
    fireEvent.click(screen.getByRole('button', { name: new RegExp(zh['workspace_trust.status.text']) }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(await screen.findByText(zh['workspace_trust.manage.untrusted_header'])).toBeTruthy();
  });
});

describe('管理工作区信任', () => {
  it('命令面板命令「工作区: 管理工作区信任」打开对话框', () => {
    const spec = manageWorkspaceTrustCommandSpec();
    expect(spec).toMatchObject({
      id: MANAGE_WORKSPACE_TRUST_COMMAND_ID,
      titleKey: 'commands.workspaces.manage_trust.title',
      categoryKey: 'commands.workspaces.category',
    });
    void spec.fn();
    expect(useManageWorkspaceTrustStore.getState().isOpen).toBe(true);
  });

  it('未受信任:「信任」只调用 requestTrust(由 main 弹原生对话框决定),不调用任何置信任的接口;结果推来后界面更新', async () => {
    openManage();
    render(<WorkspaceTrustModal />);
    const trustButton = await screen.findByRole('button', { name: zh['workspace_trust.manage.trust'] });
    h.requestTrust.mockResolvedValueOnce({ ok: true, data: true });
    h.getInfo.mockResolvedValue({ ok: true, data: info({ trusted: true, trustedBy: [ROOT], canUntrust: true, folders: [ROOT] }) });
    fireEvent.click(trustButton);
    await waitFor(() => expect(h.requestTrust).toHaveBeenCalledWith());
    expect(h.removeFolder).not.toHaveBeenCalled();
    push({ root: ROOT, trusted: true });
    expect(await screen.findByText(zh['workspace_trust.manage.trusted_header'])).toBeTruthy();
    expect(screen.getByRole('button', { name: zh['workspace_trust.manage.dont_trust'] })).toBeTruthy();
  });

  it('直接受信任:「不信任」移除本文件夹条目;列表里的删除按钮移除对应条目;经上级受信任时不显示「不信任」并加粗上级', async () => {
    h.getInfo.mockResolvedValue({
      ok: true,
      data: info({ trusted: true, trustedBy: [ROOT], canUntrust: true, folders: ['/a', ROOT] }),
    });
    openManage();
    const view = render(<WorkspaceTrustModal />);
    fireEvent.click(await screen.findByRole('button', { name: zh['workspace_trust.manage.dont_trust'] }));
    await waitFor(() => expect(h.removeFolder).toHaveBeenCalledWith(ROOT));
    fireEvent.click(screen.getByRole('button', { name: `${zh['workspace_trust.manage.remove']}：/a` }));
    await waitFor(() => expect(h.removeFolder).toHaveBeenCalledWith('/a'));
    view.unmount();

    h.getInfo.mockResolvedValue({
      ok: true,
      data: info({ trusted: true, trustedBy: ['/work'], canUntrust: false, folders: ['/work'] }),
    });
    useManageWorkspaceTrustStore.getState().close();
    openManage();
    render(<WorkspaceTrustModal />);
    expect(await screen.findByText(zh['workspace_trust.manage.trusted_via'])).toBeTruthy();
    expect(screen.queryByRole('button', { name: zh['workspace_trust.manage.dont_trust'] })).toBeNull();
    expect(screen.getByText('/work').className).toContain('font-bold');
  });

  it('信任设置读盘失败(main 报 persistBlocked)→ 对话框写明「本次修改不会保存」;正常时不显示', async () => {
    openManage();
    const view = render(<WorkspaceTrustModal />);
    await screen.findByRole('button', { name: zh['workspace_trust.manage.trust'] });
    expect(screen.queryByText(zh['workspace_trust.not_saved'])).toBeNull();
    view.unmount();
    h.getInfo.mockResolvedValue({ ok: true, data: info({ persistBlocked: true }) });
    render(<WorkspaceTrustModal />);
    // 本次启动的静态状态:静态说明,不带 live 属性(与对话框内容同次出现的 live region 多数读屏也不播)
    const note = await screen.findByText(zh['workspace_trust.not_saved']);
    expect(note.matches('[role], [aria-live]')).toBe(false);
  });
});

// 第 168 轮 B 组审计:按「不信任」「信任」「删除路径」后焦点掉到 body(进行中原生 disabled 让获焦按钮失焦,删除的行连同按钮消失)。
// VSCode workspaceTrustEditor:按钮执行中不可用但焦点不丢,重画后聚焦原操作按钮(不在了聚焦 header);删除条目后焦点到下一行,
// 没有则上一行。
describe('操作后焦点不掉到 body', () => {
  const deferred = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };
  const removeButton = (folder: string) =>
    screen.getByRole('button', { name: `${zh['workspace_trust.manage.remove']}：${folder}` });

  it('「信任」进行中:按钮 aria-disabled 但不用原生 disabled、保持焦点、重复点击不再请求;信任后焦点在同一位置的「不信任」上', async () => {
    openManage();
    render(<WorkspaceTrustModal />);
    const trustButton = await screen.findByRole('button', { name: zh['workspace_trust.manage.trust'] });
    const pending = deferred<{ ok: true; data: boolean }>();
    h.requestTrust.mockReturnValueOnce(pending.promise);
    trustButton.focus();
    fireEvent.click(trustButton);
    await waitFor(() => expect(trustButton.getAttribute('aria-disabled')).toBe('true'));
    expect((trustButton as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(trustButton);
    fireEvent.click(trustButton);
    expect(h.requestTrust).toHaveBeenCalledTimes(1);

    h.getInfo.mockResolvedValue({ ok: true, data: info({ trusted: true, trustedBy: [ROOT], canUntrust: true, folders: [ROOT] }) });
    await act(async () => pending.resolve({ ok: true, data: true }));
    const dontTrust = await screen.findByRole('button', { name: zh['workspace_trust.manage.dont_trust'] });
    await waitFor(() => expect(dontTrust.getAttribute('aria-disabled')).toBeNull());
    expect(document.activeElement).toBe(dontTrust);

    // 「不信任」→ 焦点在「信任」上
    h.getInfo.mockResolvedValue({ ok: true, data: info() });
    fireEvent.click(dontTrust);
    const again = await screen.findByRole('button', { name: zh['workspace_trust.manage.trust'] });
    await waitFor(() => expect(again.getAttribute('aria-disabled')).toBeNull());
    expect(document.activeElement).toBe(again);
  });

  it('信任后操作按钮不在了(经上级受信任,不能单独不信任)→ 焦点到对话框标题', async () => {
    openManage();
    render(<WorkspaceTrustModal />);
    const trustButton = await screen.findByRole('button', { name: zh['workspace_trust.manage.trust'] });
    h.requestTrust.mockResolvedValueOnce({ ok: true, data: true });
    h.getInfo.mockResolvedValue({ ok: true, data: info({ trusted: true, trustedBy: ['/work'], canUntrust: false, folders: ['/work'] }) });
    trustButton.focus();
    fireEvent.click(trustButton);
    await screen.findByText(zh['workspace_trust.manage.trusted_via']);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 })));
  });

  it('删除路径 → 焦点到原位置的下一行的删除按钮,没有则上一行,列表空了则到「已信任的文件夹」标题', async () => {
    let folders = ['/a', '/b', '/c'];
    h.getInfo.mockImplementation(async () => ({ ok: true, data: info({ folders }) }));
    h.removeFolder.mockImplementation(async (f: string) => {
      folders = folders.filter((x) => x !== f);
      return { ok: true, data: undefined };
    });
    openManage();
    render(<WorkspaceTrustModal />);
    const removeAndExpect = async (folder: string, expected: () => HTMLElement) => {
      const button = removeButton(folder);
      button.focus();
      fireEvent.click(button);
      await waitFor(() => expect(screen.queryByText(folder)).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(expected()));
    };
    await screen.findByText('/b');
    await removeAndExpect('/b', () => removeButton('/c'));
    await removeAndExpect('/c', () => removeButton('/a'));
    await removeAndExpect('/a', () => screen.getByRole('heading', { level: 3, name: zh['workspace_trust.manage.folders_title'] }));
  });

  it('删除进行中焦点已被移到别处 → 不抢;删除失败(条目仍在)→ 焦点留在删除按钮', async () => {
    let folders = ['/a', '/b'];
    h.getInfo.mockImplementation(async () => ({ ok: true, data: info({ folders }) }));
    const pending = deferred<{ ok: true; data: undefined }>();
    h.removeFolder.mockReturnValueOnce(pending.promise);
    openManage();
    render(<WorkspaceTrustModal />);
    await screen.findByText('/a');
    const button = removeButton('/a');
    button.focus();
    fireEvent.click(button);
    const close = screen.getByRole('button', { name: zh['workspace_trust.manage.close'] });
    close.focus();
    folders = ['/b'];
    await act(async () => pending.resolve({ ok: true, data: undefined }));
    await waitFor(() => expect(screen.queryByText('/a')).toBeNull());
    expect(document.activeElement).toBe(close);

    h.removeFolder.mockResolvedValueOnce({ ok: false, code: 'X', message: 'nope' });
    const b = removeButton('/b');
    b.focus();
    fireEvent.click(b);
    await waitFor(() => expect(h.removeFolder).toHaveBeenCalledWith('/b'));
    await waitFor(() => expect(b.getAttribute('aria-disabled')).toBeNull());
    expect(document.activeElement).toBe(b);
  });
});

describe('授权弹窗提示', () => {
  it('受限模式下显示「此文件夹不受信任」提示;受信任时不显示', () => {
    render(<UntrustedWorkspaceNote />);
    expect(screen.queryByText(zh['workspace_trust.note'])).toBeNull();
    push({ root: ROOT, trusted: false });
    expect(screen.getByText(zh['workspace_trust.note'])).toBeTruthy();
    push({ root: ROOT, trusted: true });
    expect(screen.queryByText(zh['workspace_trust.note'])).toBeNull();
  });
});

describe('git 装饰随信任即时刷新', () => {
  it('本根的信任状态变化 → 重新查询 git 状态(无需重载窗口);别的根的推送不触发', async () => {
    vi.useFakeTimers();
    renderHook(() => useGitStatus(ROOT, true, true));
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.gitStatus).toHaveBeenCalledTimes(1);
    push({ root: '/other', trusted: true });
    await act(async () => {
      vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10);
    });
    expect(h.gitStatus).toHaveBeenCalledTimes(1);
    push({ root: ROOT, trusted: true });
    await act(async () => {
      vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10);
    });
    expect(h.gitStatus).toHaveBeenCalledTimes(2);
  });
});
