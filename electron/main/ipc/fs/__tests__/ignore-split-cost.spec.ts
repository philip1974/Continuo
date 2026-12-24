// BDD: quick-open / 忽略文件规则分档自身的同步耗时:名额满后不再编译、超长的行不编译(边界审计第 156 轮)
import { describe, expect, it } from 'vitest';
import { splitIgnoreRules } from '../list-dir';

const timeOf = (text: string): number => {
  const t0 = performance.now();
  splitIgnoreRules(text);
  return performance.now() - t0;
};

describe('splitIgnoreRules 自身的同步耗时(主进程)', () => {
  it('1MB、每行一条两字符规则(52 万行):不应连续占住主进程 ≥ 1 秒', () => {
    // 第 155 轮起每一行都先让 ignore 包编译一次,条数上限(5000)在编译之后才判 → 实测约 1.8 秒(上一版 0.11 秒)
    expect(timeOf('a\n'.repeat(524_288))).toBeLessThan(1000);
  }, 100_000);

  it('单行 16000 个字符的规则(无星号):不应连续占住主进程 ≥ 1 秒', () => {
    // ignore 包的预处理正则对长行按行长平方回溯;16000 字符:本函数约 0.4–1.1 秒,加上随后两次 add 共 1.2–3.5 秒
    // (5.2 万字符的一行实测 6–13 秒;忽略文件上限 1MB)。既有问题,第 155 轮起多编一遍
    const line = `${' '.repeat(15_999)}a`;
    expect(timeOf(line)).toBeLessThan(500);
  }, 100_000);
});
