// BDD: markdown-outline / 超大表格文档的大纲不整块重解析(边界审计第 169 轮)
import { afterEach, expect, it } from 'vitest';
import { parseMarkdownSymbols, releaseMarkdownParse } from '../../panels/Editor/markdown-symbols';

afterEach(() => releaseMarkdownParse());

const CELL = 'lorem ipsum dolor sit amet '.repeat(5);
const ROW = `| ${CELL}| ${CELL}| xyz |\n`;

it('6 万行(17MB)的表格末尾改一个字符:parseMarkdownSymbols(text, key) 的增量耗时 < 1 秒(现约 2 秒,8.5MB 约 1.0 秒;随块长线性)', () => {
  let text = `# T\n\n| a | b | c |\n|---|---|---|\n${ROW.repeat(60000)}`;
  parseMarkdownSymbols(text, '/big.md');
  text = `${text.slice(0, -2)}q|\n`;
  const start = performance.now();
  parseMarkdownSymbols(text, '/big.md');
  expect(performance.now() - start).toBeLessThan(1000);
}, 100_000);
