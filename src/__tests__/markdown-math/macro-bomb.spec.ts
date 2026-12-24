// BDD: markdown-math / 宏放大出海量符号的公式不排版、按原文显示(边界审计第 157 轮)
// @vitest-environment node
// BDD: markdown-math / 工作区文档里的一条短公式不能冻结窗口:KaTeX 的 maxExpand(默认 1000)只数宏展开次数,不管展开出多少内容 ——
// `\def\a#1{#1×9}` 套 4 层只用 820 次展开,却把参数放大 6561 倍;KaTeX 对符号数又是超线性的。54 个字符的公式同步渲染 ≈ 4 秒,
// 参数再长一点(100 个字符)就是数分钟。渲染在界面线程(renderMathInto / renderMathPreview 同步调 renderToString),
// 单帧预算只在公式之间检查,管不到单条公式内部。
import { describe, expect, it } from 'vitest';
import { loadKatex, renderMathHtml } from '../../panels/Editor/katex-render';

describe('宏放大的公式不冻结界面', () => {
  it('54 个字符、4 层 9 倍放大的公式:1 秒内返回(渲染结果或原文 / 错误提示均可)', async () => {
    await loadKatex();
    renderMathHtml('x^2', false); // 预热
    const tex = `\\def\\a#1{#1#1#1#1#1#1#1#1#1}${'\\a{'.repeat(4)}${'x'.repeat(10)}${'}'.repeat(4)}`;
    expect(tex.length).toBe(54);
    const t = performance.now();
    const html = renderMathHtml(tex, false);
    const ms = performance.now() - t;
    expect(typeof html).toBe('string');
    expect(ms).toBeLessThan(1000);
  }, 120_000);

  it('普通的宏定义照常渲染', async () => {
    await loadKatex();
    expect(renderMathHtml('\\def\\d#1{#1#1}\\d{y}', false)).toContain('y');
  });
});
