// @vitest-environment jsdom
// BDD: external-link-trusted-domains / 用户在受信列表里手写带非 ASCII(或空格)路径的模式,打开该路径下的链接不再确认。
//   场景:受信列表有 `https://example.com/文档`,打开 `https://example.com/文档/a`(或其百分号编码写法)。
//   期望:受信(与写成 `%E6%96%87%E6%A1%A3` 的模式等价)。实际:链接路径经 URL 解析已是百分号编码,模式路径按原文比较,永远不匹配,
//   每次都弹确认 —— 加了也没用。
//   依据:VSCode isURLDomainTrusted 对模式走 normalizeURLPattern、对链接走 normalizeURLForTrust,两边路径都规范成同一编码形式
//  (encodeURLPathForMatching),`/文档` 与 `/%E6%96%87%E6%A1%A3` 互相匹配。(边界审计第 371 轮)
import { describe, expect, it } from 'vitest';
import { isUrlTrusted } from '../../../electron/shared/trusted-domains';

describe('受信模式的路径按与链接相同的编码形式比较', () => {
  it('非 ASCII 路径的模式匹配同路径的链接(原文 / 编码两种写法)', () => {
    const patterns = ['https://example.com/文档'];
    expect(isUrlTrusted('https://example.com/文档/a', patterns)).toBe(true);
    expect(isUrlTrusted('https://example.com/%E6%96%87%E6%A1%A3/a', patterns)).toBe(true);
    // 不越权:兄弟路径仍不受信
    expect(isUrlTrusted('https://example.com/文/a', patterns)).toBe(false);
  });

  it('带空格的路径模式匹配 %20 链接', () => {
    expect(isUrlTrusted('https://example.com/my%20docs/x', ['example.com/my docs'])).toBe(true);
  });
});
