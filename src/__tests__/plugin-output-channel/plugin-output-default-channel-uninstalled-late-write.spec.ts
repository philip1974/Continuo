// @vitest-environment jsdom
// BDD: plugin-output-channel / 插件卸载会移除它的全部输出通道(含默认通道 plugin:<id>);卸载后插件留下的定时器等迟到写入
// 经默认通道句柄 append / appendLine,不应把已卸载插件的通道重新建回下拉列表(之后没有任何入口再移除它)。
// 与 dispose / 停用后的额外通道同理(VSCode:扩展卸载后其输出通道不再出现)(边界审计第 225 轮)。
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/co-api', () => ({
  coApi: {
    pluginFsRaw: {
      _registerPlugin: async () => ({ token: 't', generation: 1 }),
      _unregisterPlugin: async () => undefined,
    },
  },
}));

import { _resetOutputChannelsForTest, listOutputChannels, pluginOutputChannelId } from '../../plugins/output/output-channels';
import { createTestCoApp } from '../../plugins/test-utils';
import { Plugin } from '../../plugins/Plugin';
import { PluginManager, type PluginDirInfo } from '../../plugins/PluginManager';
import type { PluginOutputApi } from '../../plugins/types';

beforeEach(() => {
  _resetOutputChannelsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

it('卸载后默认通道句柄的迟到写入:已卸载插件的通道不重新出现', async () => {
  const captured: { output?: PluginOutputApi } = {};
  class Logs extends Plugin {
    onload() {
      captured.output = this.app.output;
      this.app.output.appendLine('started');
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
  expect(listOutputChannels().map((c) => c.id)).toContain(pluginOutputChannelId('t'));

  await mgr.uninstall('t');
  expect(listOutputChannels().map((c) => c.id)).not.toContain(pluginOutputChannelId('t'));
  try {
    captured.output!.appendLine('late timer');
    captured.output!.append('late');
  } catch {
    // 抛错同样可接受
  }
  expect(listOutputChannels().map((c) => c.id)).not.toContain(pluginOutputChannelId('t'));
});
