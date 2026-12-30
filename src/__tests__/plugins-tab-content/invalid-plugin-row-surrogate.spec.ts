// @vitest-environment jsdom
// BDD: plugins-tab-content / 无效插件行的名称 / 版本取自 manifest 原文并截到 256 码元;第 256 个码元恰是 emoji 高半时,
// rawManifestField 用 String#slice 按码元截 → 插件页无效行标题 / 「v…」与失败通知里显示「�」。期望不切开代理对
//(同 main 侧 marketplace clampStr、7fcecaa36 进程名的 sliceCodeUnits;VSCode 不造出孤立代理项)。(边界审计第 384 轮)
import { describe, expect, it } from 'vitest';
import { collectInvalidPluginDirs } from '@/plugins/PluginManager';

const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

describe('无效插件行字段截断不留半个代理对', () => {
  it('name / version 第 256 个码元是 emoji 高半时,不含孤立代理项', () => {
    const manifestText = JSON.stringify({ id: 'p', name: `${'n'.repeat(255)}😀`, version: `${'1'.repeat(255)}😀` });
    const rows = collectInvalidPluginDirs([{ id: 'p', manifestText, moduleUrl: 'continuo-plugin://p/main.js' }], '0.2.16');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).not.toMatch(LONE);
    expect(rows[0]!.version).not.toMatch(LONE);
  });
});
