// BDD: quick-open / 忽略文件整层加载:上限内的长行按 Σ行长² 设编译预算(边界审计第 157 轮)
// 忽略文件整层加载(splitIgnoreRules + 随后两次 ignore().add,同 loadIgnoreLayer)的单次同步耗时
import ignore from 'ignore';
import { describe, expect, it } from 'vitest';
import { splitIgnoreRules } from '../list-dir';

const layerLoadMs = (text: string): number => {
  const t0 = performance.now();
  const rules = splitIgnoreRules(text);
  ignore({ ignorecase: false }).add(rules.all);
  ignore({ ignorecase: false }).add(rules.simple);
  return performance.now() - t0;
};

describe('忽略文件整层加载的同步耗时(主进程)', () => {
  it('1MB、1023 行、每行 1024 个字符(未超单行上限):不应连续占住主进程 ≥ 1 秒', () => {
    // ignore 包的 add 对单行按行长平方(1024 字符 ≈ 1.8 ms;行首空白 ≈ 3.4 ms),分档编一遍 + 两次 add 共三遍:
    // 实测 `a` × 1024 ≈ 5.1 秒,空白 × 1023 + a ≈ 10.7 秒(第 156 轮的 1024 字符上限只挡住了更长的行)
    expect(layerLoadMs(`${'a'.repeat(1024)}\n`.repeat(1023))).toBeLessThan(1000);
  }, 100_000);
});
