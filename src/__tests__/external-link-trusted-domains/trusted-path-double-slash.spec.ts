// @vitest-environment jsdom
// BDD: external-link-trusted-domains / 链接路径以 `//` 开头时,不得把路径里的第一段当主机吞掉后再与受信模式比较。
//   场景:受信列表是默认的 `https://github.com/philip1974/Continuo`(或用户的 `example.com/docs`),打开
//   `https://github.com//attacker/philip1974/Continuo`(`https://example.com//evil.com/docs`)。
//   期望:不受信(实际路径是 `//attacker/philip1974/Continuo`,不在受信前缀之下),打开前照常确认。
//   实际:路径归一把链接 pathname 再当相对 URL 解析,`//attacker/...` 被当成协议相对地址、`attacker` 成了主机,剩下的
//  `/philip1974/Continuo` 与模式匹配 → 免确认直接打开(`//evil.com/...` 正是常见开放重定向形态)。
//   依据:VSCode isURLDomainTrusted 按链接 URI 的 path 原样(仅规范编码)与模式路径前缀比较,不会把 `//x` 重新解释为主机。(边界审计第 372 轮)
import { describe, expect, it } from 'vitest';
import { DEFAULT_TRUSTED_DOMAINS, isUrlTrusted } from '../../../electron/shared/trusted-domains';

describe('路径以 // 开头的链接不借受信路径免确认', () => {
  it('默认受信仓库前缀不覆盖 github.com//其他段/philip1974/Continuo', () => {
    expect(isUrlTrusted('https://github.com//attacker/philip1974/Continuo', [...DEFAULT_TRUSTED_DOMAINS])).toBe(false);
  });

  it('用户模式 example.com/docs 不覆盖 example.com//evil.com/docs', () => {
    expect(isUrlTrusted('https://example.com//evil.com/docs', ['example.com/docs'])).toBe(false);
    expect(isUrlTrusted('https://example.com/docs/a', ['example.com/docs'])).toBe(true);
  });
});
