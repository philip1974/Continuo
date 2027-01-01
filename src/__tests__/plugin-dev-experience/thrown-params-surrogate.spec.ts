// @vitest-environment jsdom
// BDD: plugin-dev-experience / 错误自带 i18nKey + params(插件可抛)时,localize-error 把每个字符串参数截到 512 码元再插进文案;
// 第 512 个码元恰是 emoji 高半时 String#slice 留下孤立代理项 → toast / 插件错误文案里显示「�」。期望不切开代理对
//(同 7fcecaa36 的 sliceCodeUnits;VSCode 不造出孤立代理项)。(边界审计第 384 轮)
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '@/i18n';
import { localizeThrown } from '@/lib/localize-error';

const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

beforeEach(() => setLocale('en'));

describe('错误参数截断不留半个代理对', () => {
  it('参数第 512 个码元是 emoji 高半时,本地化文案不含孤立代理项', () => {
    const err = Object.assign(new Error('denied'), {
      i18nKey: 'plugin_permission.not_declared',
      params: { permission: `${'a'.repeat(511)}😀` },
    });
    const text = localizeThrown(err);
    expect(text).toContain('aaaa');
    expect(text).not.toMatch(LONE);
  });
});
