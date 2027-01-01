// @vitest-environment jsdom
// BDD: plugin-output-channel / 额外通道 dispose 后(或插件停用移除后),插件手里的旧句柄已关闭:之后同名通道被重新建出
//(同一实例再 createOutputChannel 同名,或重新启用后的新实例建同名通道),旧句柄的迟到 append / appendLine / clear
// 不应写进 / 清空这个新通道(VSCode:已关闭的通道再调用抛「Channel has been closed」,不影响之后新建的通道)(边界审计第 226 轮)。
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/co-api', () => ({
  coApi: {
    pluginFsRaw: {
      _registerPlugin: async () => ({ token: 't', generation: 1 }),
      _unregisterPlugin: async () => undefined,
    },
  },
}));

import {
  _resetOutputChannelsForTest,
  pluginNamedOutputChannelId,
  readOutputChannel,
} from '../../plugins/output/output-channels';
import { createScopedAppController } from '../../plugins/scoped-app';
import { createTestCoApp } from '../../plugins/test-utils';
import type { PluginOutputChannel } from '../../plugins/types';

beforeEach(() => {
  _resetOutputChannelsForTest();
});

const traceLines = () => readOutputChannel(pluginNamedOutputChannelId('com.x', 'Trace')).lines;

function lateCalls(handle: PluginOutputChannel): void {
  for (const call of [() => handle.appendLine('stale'), () => handle.append('stale\n'), () => handle.clear()]) {
    try {
      call();
    } catch {
      // 抛错(VSCode 行为)同样可接受
    }
  }
}

describe('已关闭的额外通道句柄不影响之后同名新建的通道', () => {
  it('同一实例 dispose 后再建同名通道:旧句柄的迟到写入 / 清除不作用于新通道', () => {
    const ctl = createScopedAppController(createTestCoApp('1.0.0'), 'com.x', null, 'tok', [], 'X');
    const closed = ctl.app.output.createOutputChannel('Trace');
    closed.dispose();
    const fresh = ctl.app.output.createOutputChannel('Trace');
    fresh.appendLine('new');
    lateCalls(closed);
    expect(traceLines()).toEqual(['new']);
  });

  it('停用后重新启用(新实例建同名通道):旧实例句柄的迟到清除不清空新实例的通道', () => {
    const before = createScopedAppController(createTestCoApp('1.0.0'), 'com.x', null, 'tok', [], 'X');
    const closed = before.app.output.createOutputChannel('Trace');
    before.revoke();
    const after = createScopedAppController(createTestCoApp('1.0.0'), 'com.x', null, 'tok', [], 'X');
    after.app.output.createOutputChannel('Trace').appendLine('new');
    lateCalls(closed);
    expect(traceLines()).toEqual(['new']);
  });
});
