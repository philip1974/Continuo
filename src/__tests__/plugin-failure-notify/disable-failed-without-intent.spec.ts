// @vitest-environment jsdom
// BDD: plugin-failure-notify / 激活失败(failed)行的「禁用」必须真正禁用:落到 disabled 并把禁用写盘。
//   场景 1:插件在别的窗口被启用(_enabled.json 已记启用、广播到本窗口),本窗口激活时 onload 抛错 → failed;
//   用户在本窗口点「禁用」→ 期望行变为 disabled、mutateEnabledId(id,false) 写盘(否则下次启动 / 其它窗口仍按启用
//   重试,违背 README「failed 行给禁用 —— 否则激活失败的插件每次启动都重试」)。
//   场景 2:本窗口点「启用」激活失败 → failed;再点「禁用」→ 期望落到 disabled(不能停在 failed、按钮无效)。
//   VSCode 依据:对激活失败的扩展执行 Disable 后扩展即为禁用状态并持久化(扩展视图不再显示错误)。(边界审计第 243 轮)
import { describe, it, expect, vi } from 'vitest';

const coApiMocks = vi.hoisted(() => ({
  pluginFsRaw: {
    _registerPlugin: vi.fn().mockResolvedValue({ token: 'tok', generation: 1 }),
    _unregisterPlugin: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('@/lib/co-api', () => ({ coApi: { pluginFsRaw: coApiMocks.pluginFsRaw } }));

import { Plugin } from '../../plugins/Plugin';
import { PluginManager, type ManagerHost, type PluginDirInfo } from '../../plugins/PluginManager';
import { createTestCoApp } from '../../plugins/test-utils';

class BrokenPlugin extends Plugin {
  onload(): void {
    throw new Error('boom');
  }
}

function setup(initiallyEnabled: boolean) {
  const disk = { enabled: new Set<string>(initiallyEnabled ? ['p'] : []) };
  const writes: [string, boolean][] = [];
  const dir: PluginDirInfo = {
    id: 'p',
    manifestText: JSON.stringify({ id: 'p', name: 'P', version: '0.1.0' }),
    moduleUrl: 'mod-p',
  };
  const host: ManagerHost = {
    listPluginDirs: () => [dir],
    readEnabledIds: () => disk.enabled,
    mutateEnabledId: (id, enabled) => {
      writes.push([id, enabled]);
      const next = new Set(disk.enabled);
      if (enabled) next.add(id);
      else next.delete(id);
      disk.enabled = next;
    },
    importModule: async () => ({ default: BrokenPlugin }),
  };
  const mgr = new PluginManager(createTestCoApp('1.0.0'), host);
  const status = () => mgr.listAll().find((x) => x.id === 'p')?.status;
  return { mgr, disk, writes, status };
}

describe('激活失败的插件点「禁用」', () => {
  it('别的窗口启用、本窗口激活失败后禁用 → 落 disabled 并把禁用写盘', async () => {
    const { mgr, disk, writes, status } = setup(false);
    await mgr.init();
    expect(status()).toBe('disabled');

    // 别的窗口启用:main 先写盘再广播
    disk.enabled = new Set(['p']);
    await mgr.handleEnabledChanged('p', true);
    expect(status()).toBe('failed');

    await mgr.disable('p');
    expect(status()).toBe('disabled');
    expect(writes).toContainEqual(['p', false]);
    expect(disk.enabled.has('p')).toBe(false);
  });

  it('本窗口启用失败后禁用 → 落 disabled', async () => {
    const { mgr, status } = setup(false);
    await mgr.init();
    await mgr.enable('p');
    expect(status()).toBe('failed');

    await mgr.disable('p');
    expect(status()).toBe('disabled');
  });
});
