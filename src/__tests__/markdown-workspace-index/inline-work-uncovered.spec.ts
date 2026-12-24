// BDD: markdown-workspace-index / 裸网址收尾修剪与未闭合反引号串计入工作量(边界审计第 157 轮)
// 行内解析里不经「触发点 × 片段」也不经 `<` 的超线性路径:估算没覆盖 → 界面线程被整篇解析拖住
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '@/panels/Editor/markdown-workspace-index';

const timeOf = (source: string): number => {
  const t0 = performance.now();
  markdownDocumentFacts(source);
  return performance.now() - t0;
};

describe('Markdown 索引:估算未覆盖的行内超线性路径', () => {
  it('裸网址后跟 4 万个 `)`(40KB):不应连续占住界面线程 ≥ 1 秒', () => {
    // lezer autolinkURLEnd:每去掉一个结尾 `)` 都把整段网址里的括号重数一遍(平方)。实测 2 万 ≈ 1.1 秒、4 万 ≈ 4.6 秒
    expect(timeOf(`http://a.b/${')'.repeat(40_000)}`)).toBeLessThan(1000);
  }, 100_000);

  it('裸网址后跟 3 万个 `&a;`(90KB):不应连续占住界面线程 ≥ 1 秒', () => {
    // 同一循环的实体分支:每去掉一个结尾实体都对整段网址跑一次不锚定开头的正则(平方)。实测 2 万个 ≈ 1.6 秒
    expect(timeOf(`http://a.b/${'&a;'.repeat(30_000)}`)).toBeLessThan(1000);
  }, 100_000);

  it('1000 个长度各不相同的反引号串 + 1.4MB 正文(同一段落):不应连续占住界面线程 ≥ 1 秒', () => {
    // InlineCode:每个找不到同长收尾的反引号串都向后扫到块尾(个数 × 块长)。实测 ≈ 3.5 秒
    let source = '';
    for (let i = 1000; i >= 1; i -= 1) source += `${'`'.repeat(i)}a`;
    expect(timeOf(source + 'b'.repeat(1_400_000))).toBeLessThan(1000);
  }, 100_000);
});
