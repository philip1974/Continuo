// BDD: code-editor-language / 超大块判定里的围栏开闭与 CommonMark 一致(边界审计第 171 轮)
// BDD: code-editor-language / 「超大 Markdown 叶子块」判定里的围栏开闭要与 CommonMark(@lezer/markdown)一致:
// 反引号围栏的信息串不能含反引号(否则是行内代码段落);收尾围栏要同字符、不短于开头、其后只有空白。
// 现在只看「行首 3 个同字符」:认错一次,开 / 闭奇偶翻转,其后的 8.5MB 表格被当成围栏内容不计 → 仍挂解析,实测每键 1.2–1.3 秒。
import { expect, it } from 'vitest';
import { textHasHugeMarkdownBlock } from '../../panels/Editor/codemirror-long-line';

const CELL = 'lorem ipsum dolor sit amet '.repeat(5);
const TABLE = `| a | b | c |\n|---|---|---|\n${`| ${CELL}| ${CELL}| xyz |\n`.repeat(30000)}`;

it.each([
  ['行首是三反引号的行内代码(```code``` is inline)', '```code``` is inline\n\n'],
  ['信息串含反引号(```x`y,不是围栏)', '```x`y\n\n'],
  ['围栏里有带信息串的 ```js 行(不是收尾)', '```\n```js\n```\n\n'],
  ['4 个反引号的围栏里有 3 个反引号的行(不是收尾)', '````\n```\n````\n\n'],
  ['~~~~ 围栏里有 ~~~ 行(不是收尾)', '~~~~\n~~~\n~~~~\n\n'],
])('%s 之后的 8.5MB 表格仍判为超大块', (_name, prefix) => {
  expect(textHasHugeMarkdownBlock(prefix + TABLE)).toBe(true);
});

it('围栏里紧跟着(无空行)的内容是代码,不判;隔了空行之后照常累计(第 172 轮:豁免只到围栏内第一个空行,多拦但不漏)', () => {
  expect(textHasHugeMarkdownBlock('```\ncode\n' + TABLE)).toBe(false);
  expect(textHasHugeMarkdownBlock('```\ncode\n\n' + TABLE)).toBe(true);
});
