// BDD: markdown-workspace-index / 尖括号链接的文字兜底设工作量上限(边界审计第 157 轮)
// BDD: markdown-workspace-index / 工作区里一个病态 Markdown 文件不能拖住界面线程的索引:段落里有 `<` 与反斜杠时 linksOf 用 ANGLE_LINK
// 正则补认尖括号链接;`[` 之后一长串 `\[`(转义的方括号)让正则从每个 `[` 起各扫到段尾(平方级),而行内工作量估算
//(inlineWorkExceeds)里它只有 1 个触发点(`<`)—— 不超限、照常解析。80KB 一行 ≈ 3 秒,2MB(文档上限内)≈ 半小时。
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '../../panels/Editor/markdown-workspace-index';

describe('尖括号链接补认不是平方级', () => {
  it('`<x> [` + 4 万个 `\\[`(80KB 一段):1 秒内给出结果', () => {
    const source = `<x> [${'\\['.repeat(40_000)}\n`;
    const t = performance.now();
    const facts = markdownDocumentFacts(source);
    const ms = performance.now() - t;
    expect(facts.links).toEqual([]);
    expect(ms).toBeLessThan(1000);
  }, 120_000);

  it('正常的尖括号链接照常认出', () => {
    expect(markdownDocumentFacts('see [a\\]b](<./x y.md>) <b>\n').links.map((l) => l.href)).toEqual(['./x y.md']);
  });
});
