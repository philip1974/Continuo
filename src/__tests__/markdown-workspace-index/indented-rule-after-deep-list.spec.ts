// BDD: markdown-workspace-index / 深嵌套列表里缩进到最内层的分隔线不把开着的深度清零(边界审计第 168 轮)
// BDD: markdown-workspace-index / 深嵌套列表里缩进到最内层的分隔线不关闭列表,其后的空白行仍要计入块级预算
import { describe, expect, it } from 'vitest';
import { markdownParseWorkExceeds } from '../../panels/Editor/markdown-parse-budget';

describe('Markdown 解析把关:深嵌套列表内的缩进分隔线', () => {
  it.each(['* * *', '- - -'])('`- ` × 4700 一行 + 空行 + 缩进 9400 列的 `%s` + 3 万空白行(49KB,解析约 3.7–4 秒)应判超限', (rule) => {
    const source = `${'- '.repeat(4700)}x\n\n${' '.repeat(9400)}${rule}\n${'\n'.repeat(30_000)}`;
    expect(markdownParseWorkExceeds(source)).toBe(true);
  });
});
