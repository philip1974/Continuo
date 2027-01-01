// BDD: code-editor-language / CRLF 文档同样判得出超大 Markdown 叶子块(边界审计第 169 轮)
import { expect, it } from 'vitest';
import { textHasHugeMarkdownBlock } from '../../panels/Editor/codemirror-long-line';

const CELL = 'lorem ipsum dolor sit amet '.repeat(5);
const ROW = `| ${CELL}| ${CELL}| xyz |`;

it('CRLF 换行的 3 万行表格(8.5MB):\\r\\n 之间不是空行,应判为超大块(LF / 单独 \\r 已判对)', () => {
  expect(textHasHugeMarkdownBlock(`${ROW}\n`.repeat(30000))).toBe(true);
  expect(textHasHugeMarkdownBlock(`${ROW}\r`.repeat(30000))).toBe(true);
  expect(textHasHugeMarkdownBlock(`${ROW}\r\n`.repeat(30000))).toBe(true);
  // CRLF 的真空行仍然隔开
  expect(textHasHugeMarkdownBlock(`${ROW}\r\n\r\n`.repeat(30000))).toBe(false);
});
