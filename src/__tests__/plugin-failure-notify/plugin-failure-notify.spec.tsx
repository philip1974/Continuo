// @vitest-environment jsdom
// BDD: plugin-failure-notify(见同目录 README)。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { state } = vi.hoisted(() => ({ state: { list: [] as unknown[] } }));
vi.mock('../../plugins/PluginManager', async () => {
  const { asSubscribableManager } = await import('../plugins-tab-content/fake-user-plugin-manager');
  const mgr = { listAll: () => state.list };
  return { getUserPluginManager: () => asSubscribableManager(mgr), setUserPluginManager: vi.fn() };
});

import { setLocale } from '@/i18n/translate';
import { notify } from '../../notifications/notify';
import { localizePluginError, localizePluginWarning } from '../../plugins/plugin-error-text';
import { PluginFailureNotifier } from '../../plugins/PluginFailureNotifier';
import { notifyUserPluginListChanged } from '../plugins-tab-content/fake-user-plugin-manager';

const item = (status: string, error?: { code: string; message: string }) => ({
  id: 'acme.x',
  manifest: { id: 'acme.x', name: 'Acme X', version: '1.0.0' },
  status,
  ...(error ? { error } : {}),
});

beforeEach(() => setLocale('en'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLocale('zh');
});

describe('localizePluginError', () => {
  it.each([
    [{ code: 'PERMISSION_DENIED', message: 'fs, network', params: { perms: 'fs, network' } }, 'Required permissions denied: File system and Network access', '所需权限已被拒绝：文件系统和网络访问'],
    [{ code: 'IMPORT_FAILED', message: 'SyntaxError' }, 'Failed to load the plugin entry: SyntaxError', '插件入口加载失败：SyntaxError'],
    [{ code: 'RENDER_FAILED', message: 'boom' }, 'UI failed to render: boom', '界面渲染出错：boom'],
    [{ code: 'EXCEPTION', message: 'kaput' }, 'Activation failed: kaput', '激活失败：kaput'],
    [{ code: 'EBOOM', message: 'kaput' }, 'Activation failed: kaput', '激活失败：kaput'],
    [{ code: 'NO_DEFAULT_EXPORT', message: 'raw' }, 'Plugin has no default export', '插件没有 export default'],
  ])('%o → 本地化文案(en / zh),不出现原始 code', (error, en, zh) => {
    expect(localizePluginError(error)).toBe(en);
    setLocale('zh');
    expect(localizePluginError(error)).toBe(zh);
  });
});

describe('权限被拒 / 部分授权:权限用授权弹窗同款本地化名称,按界面语言连接(不显示内部键名)', () => {
  it.each([
    ['en', 'Required permissions denied: File system, Network access, and Run shell commands', 'Partial grant — granted: File system and Network access; not granted: Register MCP tools'],
    ['zh', '所需权限已被拒绝：文件系统、网络访问和执行 shell 命令', '部分授权：已授 文件系统和网络访问；未授 注册 MCP 工具'],
    ['ko', '필요한 권한이 거부됨: 파일 시스템, 네트워크 액세스 및 Shell 명령 실행', '부분 승인 — 허용: 파일 시스템 및 네트워크 액세스; 미허용: MCP 도구 등록'],
  ] as const)('%s', (locale, denied, partial) => {
    setLocale(locale);
    expect(localizePluginError({ code: 'PERMISSION_DENIED', message: 'fs, network, shell', params: { perms: 'fs, network, shell' } })).toBe(denied);
    expect(
      localizePluginWarning({ code: 'plugins_tab.warning.partial_grant', params: { granted: 'fs, network', denied: 'mcp-tools' } }),
    ).toBe(partial);
  });

  // 运行中插件在权限编辑器里被全部撤销:警告沿用「所需权限已被拒绝」并本地化权限名;因拒绝而失败的插件补授全部后
  // (perms 为空)提示点「启用」加载,不再说「已被拒绝:」后面空白。
  it.each([
    ['en', 'Required permissions denied: Clipboard and Network access', 'Required permissions are now granted — click Enable to load the plugin'],
    ['zh', '所需权限已被拒绝：剪贴板和网络访问', '所需权限现已授予，点「启用」加载插件'],
    ['ko', '필요한 권한이 거부됨: 클립보드 및 네트워크 액세스','필요한 권한이 이제 허용됨 — ‘활성’을 눌러 플러그인을 로드하세요'],
  ] as const)('全部撤销的警告 / 补授全部后的失败原因(%s)', (locale, revoked, nowGranted) => {
    setLocale(locale);
    expect(localizePluginWarning({ code: 'plugins_tab.error.permission_denied', params: { perms: 'clipboard, network' } })).toBe(revoked);
    expect(localizePluginError({ code: 'PERMISSION_DENIED', message: 'clipboard, network', params: { perms: '' } })).toBe(nowGranted);
  });

  it('未知权限键原样保留;其它 warning 照 catalog 插值', () => {
    expect(localizePluginError({ code: 'PERMISSION_DENIED', message: 'x', params: { perms: 'fs, future-perm' } })).toBe(
      'Required permissions denied: File system and future-perm',
    );
    expect(localizePluginWarning({ code: 'plugins_tab.warning.partial_grant', params: { granted: 'fs', denied: 'constructor' } })).toBe(
      'Partial grant — granted: File system; not granted: constructor',
    );
  });
});

describe('PluginFailureNotifier', () => {
  it('挂载时已 failed → 通知一次(插件名 + 本地化原因 + 设置指引,带 code);列表再变化同一失败不重复', () => {
    const spy = vi.spyOn(notify, 'error').mockImplementation(() => {});
    state.list = [item('failed', { code: 'EXCEPTION', message: 'kaput' })];
    notifyUserPluginListChanged();
    render(<PluginFailureNotifier />);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      'Plugin “Acme X”: Activation failed: kaput. Retry or disable it in Settings › Plugins.',
      { code: 'EXCEPTION' },
    );
    act(() => {
      state.list = [item('failed', { code: 'EXCEPTION', message: 'kaput' })];
      notifyUserPluginListChanged();
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('恢复 enabled 后再失败 / 失败原因变化 → 再通知', () => {
    const spy = vi.spyOn(notify, 'error').mockImplementation(() => {});
    state.list = [item('failed', { code: 'EXCEPTION', message: 'a' })];
    notifyUserPluginListChanged();
    render(<PluginFailureNotifier />);
    act(() => {
      state.list = [item('enabled')];
      notifyUserPluginListChanged();
    });
    act(() => {
      state.list = [item('failed', { code: 'EXCEPTION', message: 'a' })];
      notifyUserPluginListChanged();
    });
    act(() => {
      state.list = [item('failed', { code: 'RENDER_FAILED', message: 'b' })];
      notifyUserPluginListChanged();
    });
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('被禁用 / 卸载中止的激活不通知', () => {
    const spy = vi.spyOn(notify, 'error').mockImplementation(() => {});
    state.list = [item('failed', { code: 'ACTIVATION_ABORTED', message: 'x' })];
    notifyUserPluginListChanged();
    render(<PluginFailureNotifier />);
    act(() => {
      state.list = [item('failed', { code: 'NOT_INSTALLED', message: 'x' })];
      notifyUserPluginListChanged();
    });
    expect(spy).not.toHaveBeenCalled();
  });
});
