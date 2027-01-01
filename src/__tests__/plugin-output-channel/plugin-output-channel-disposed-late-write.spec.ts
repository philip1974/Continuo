// @vitest-environment jsdom
// BDD: plugin-output-channel / createOutputChannel 建的通道 dispose 后 / 插件停用(revoke)移除后,插件手里旧句柄的迟到写入(定时器、onunload)不应把
// 通道重新建回下拉列表(VSCode:已关闭的通道再写抛「Channel has been closed」,UI 不会复活)(边界审计第 224 轮)。
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/co-api', () => ({
  coApi: {
    pluginFsRaw: {
      _registerPlugin: async () => ({ token: 't', generation: 1 }),
      _unregisterPlugin: async () => undefined,
    },
  },
}));

import { _resetOutputChannelsForTest, listOutputChannels } from '../../plugins/output/output-channels';
import { createScopedAppController } from '../../plugins/scoped-app';
import { createTestCoApp } from '../../plugins/test-utils';

beforeEach(() => {
  _resetOutputChannelsForTest();
});

const names = () => listOutputChannels().map((c) => c.name);

describe('已移除的额外输出通道:旧句柄迟到写入不复活', () => {
  it('dispose 之后再 append / appendLine:通道不重新出现', () => {
    const ctl = createScopedAppController(createTestCoApp('1.0.0'), 'com.x', null, 'tok', [], 'X');
    const trace = ctl.app.output.createOutputChannel('Trace');
    trace.appendLine('t1');
    trace.dispose();
    expect(names()).not.toContain('Trace');
    try {
      trace.appendLine('late');
      trace.append('late');
    } catch {
      // 抛错(VSCode 行为)同样可接受
    }
    expect(names()).not.toContain('Trace');
  });

  it('插件停用(revoke 移除额外通道)后,旧句柄的迟到写入:通道不重新出现', () => {
    const ctl = createScopedAppController(createTestCoApp('1.0.0'), 'com.x', null, 'tok', [], 'X');
    const trace = ctl.app.output.createOutputChannel('Trace');
    trace.appendLine('t1');
    ctl.revoke();
    expect(names()).not.toContain('Trace');
    try {
      trace.appendLine('late timer');
    } catch {
      // 抛错同样可接受
    }
    expect(names()).not.toContain('Trace');
  });
});
