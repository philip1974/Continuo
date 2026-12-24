// BDD: external-link-trusted-domains / 程序生成的受信规则必须匹配生成它的链接、且不比该源更宽(边界审计第 161 轮)
// 第 161 轮 D 组:确认框「配置受信任的域」给出的模式(程序生成)必须 ① 匹配生成它的那个链接 ② 不比标签所说的范围更宽。
import { describe, expect, it } from 'vitest';
import { isUrlTrusted, normalizeTrustedDomains, trustChoicesFor } from '../../../electron/shared/trusted-domains';

const patternsOf = (url: string, kind: string): string[] =>
  normalizeTrustedDomains(trustChoicesFor(url).filter((c) => c.kind === kind).map((c) => c.pattern));

describe('trustChoicesFor 生成的模式与 isUrlTrusted 自洽', () => {
  it('主机带两个末尾点:选「信任此源」后该链接应受信(否则点了信任没有任何反应)', () => {
    const url = 'https://docs.example.com../guide';
    const origin = patternsOf(url, 'origin');
    // 要么不给这个选项,要么给出的模式匹配得上自己
    expect(origin.length === 0 || isUrlTrusted(url, origin)).toBe(true);
  });

  it('主机带两个末尾点:「信任域名及其所有子域」不得扩成整个顶级域', () => {
    const url = 'https://docs.example.com../guide';
    const sub = patternsOf(url, 'subdomains');
    expect(sub).not.toContain('*.com.');
    expect(isUrlTrusted('https://evil.com../x', sub)).toBe(false);
  });

  it('主机名里有字面 *:「信任此源」不得匹配别的主机', () => {
    expect(isUrlTrusted('https://evil.com/x', patternsOf('https://*.com/x', 'origin'))).toBe(false);
    expect(isUrlTrusted('https://a.evil-b.com/x', patternsOf('https://a*b.com/x', 'origin'))).toBe(false);
  });
});
