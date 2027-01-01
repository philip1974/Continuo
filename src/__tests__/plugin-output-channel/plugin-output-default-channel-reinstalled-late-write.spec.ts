// @vitest-environment jsdom
// BDD: plugin-output-channel / 插件卸载后同 id 重新安装:已卸载那次运行留下的定时器经旧的默认通道句柄迟到写入 / 清除,
// 不应写进 / 清空重新安装后的默认通道 plugin:<id>(卸载后旧句柄不再可写,通道被重新建出不改变这一点)(边界审计第 226 轮)。
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/co-api', () => ({
  coApi: {
    pluginFsRaw: {
      _registerPlugin: async () => ({ token: 't', generation: 1 }),
      _unregisterPlugin: async () => undefined,
    },
  },
}));

import { _resetOutputChannelsForTest, pluginOutputChannelId, readOutputChannel } from '../../plugins/output/output-channels';
import { createTestCoApp } from '../../plugins/test-utils';
import { Plugin } from '../../plugins/Plugin';
import { PluginManager, type PluginDirInfo } from '../../plugins/PluginManager';
import type { PluginOutputApi } from '../../plugins/types';

beforeEach(() => {
  _resetOutputChannelsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

it('卸载后重装:旧默认通道句柄的迟到写入 / 清除不作用于重装后的通道', async () => {
  const handles: PluginOutputApi[] = [];
  class Logs extends Plugin {
    onload() {
      handles.push(this.app.output);
      this.app.output.appendLine(`run ${handles.length} started`);
    }
  }
  const dir: PluginDirInfo = {
    id: 't',
    manifestText: JSON.stringify({ id: 't', name: 't name', version: '1.0.0' }),
    moduleUrl: 'mod://t',
  };
  const mgr = new PluginManager(createTestCoApp('1.0.0'), {
    listPluginDirs: () => [dir],
    readEnabledIds: () => new Set(['t']),
    mutateEnabledId: () => {},
    importModule: async () => ({ default: Logs }),
    removePluginDir: async () => {},
  });
  await mgr.init();
  await mgr.uninstall('t');
  expect(await mgr.adoptInstalled('t')).toBe(true);
  expect(handles).toHaveLength(2);
  expect(readOutputChannel(pluginOutputChannelId('t')).lines).toEqual(['run 2 started']);

  const uninstalled = handles[0]!;
  for (const call of [() => uninstalled.appendLine('late timer of run 1'), () => uninstalled.clear()]) {
    try {
      call();
    } catch {
      // 抛错同样可接受
    }
  }
  expect(readOutputChannel(pluginOutputChannelId('t')).lines).toEqual(['run 2 started']);
});
