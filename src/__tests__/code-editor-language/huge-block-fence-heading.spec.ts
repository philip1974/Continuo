// BDD: code-editor-language / 超大围栏代码块与每行一个标题的文档不算「超大叶子块」(解析很快,不该整篇不着色 / 大纲为空)(边界审计第 170 轮)
import { expect, it } from 'vitest';
import { MAX_MARKDOWN_BLOCK_CHARS, textHasHugeMarkdownBlock } from '../../panels/Editor/codemirror-long-line';
import { parseMarkdownSymbols } from '../../panels/Editor/markdown-symbols';

const CODE = 'const value = compute(input, options); // lorem ipsum dolor\n';
const N = Math.ceil((MAX_MARKDOWN_BLOCK_CHARS + 200_000) / CODE.length);
const ROW = '| alpha | beta | gamma | delta | epsilon | zeta | eta | theta |\n';
const ROWS = Math.ceil((MAX_MARKDOWN_BLOCK_CHARS + 200_000) / ROW.length);

it.each([
  ['反引号围栏', '```ts\n', '```\n'],
  ['波浪线围栏', '~~~\n', '~~~\n'],
  ['缩进 3 格的围栏 + CRLF', '   ```\r\n', '   ```\r\n'],
])('%s里 320 万字符的代码:不算超大块', (_n, open, close) => {
  const eol = open.endsWith('\r\n') ? '\r\n' : '\n';
  expect(textHasHugeMarkdownBlock(`# a${eol}${eol}${open}${CODE.replaceAll('\n', eol).repeat(N)}${close}${eol}# b${eol}`)).toBe(false);
});

it('围栏收尾之后的超大表格仍算超大块;围栏之前的也算', () => {
  expect(textHasHugeMarkdownBlock(`\`\`\`\nx\n\`\`\`\n${ROW.repeat(ROWS)}`)).toBe(true);
  expect(textHasHugeMarkdownBlock(`${ROW.repeat(ROWS)}\`\`\`\nx\n\`\`\`\n`)).toBe(true);
});

it('每行一个标题 / 标题与正文交替(无空行):不算超大块;`#tag`(不是标题)不打断', () => {
  expect(textHasHugeMarkdownBlock('## heading line lorem ipsum dolor sit amet\n'.repeat(80_000))).toBe(false);
  expect(textHasHugeMarkdownBlock('### h\nbody text lorem ipsum dolor sit amet consectetur\n'.repeat(60_000))).toBe(false);
  expect(textHasHugeMarkdownBlock('#tag lorem ipsum dolor sit amet consectetur adipiscing\n'.repeat(60_000))).toBe(true);
  expect(textHasHugeMarkdownBlock('####### seven hashes is a paragraph lorem ipsum dolor\n'.repeat(60_000))).toBe(true);
});

it('带 320 万字符围栏代码块的笔记:大纲仍有标题', () => {
  const src = `# a\n\n\`\`\`\n${CODE.repeat(N)}\`\`\`\n\n# b\n`;
  const labels = parseMarkdownSymbols(src, 'fence-note').flat.map((s) => s.name);
  expect(labels).toEqual(['# a', '# b']);
});

it('缩进代码行:连续 2.5 万行(中间隔空行也算)→ 判超限;被非缩进行打断 / 不足 → 不判;CRLF 同', async () => {
  const { MAX_MARKDOWN_INDENTED_LINES: MAX, textHasHugeIndentedCode } = await import('../../panels/Editor/codemirror-long-line');
  const L = '    code line\n';
  expect(textHasHugeIndentedCode(L.repeat(MAX))).toBe(true);
  expect(textHasHugeIndentedCode(L.repeat(MAX - 1))).toBe(false);
  expect(textHasHugeIndentedCode(`${L.repeat(MAX / 2)}\n  \n${'\tcode line\n'.repeat(MAX / 2)}`)).toBe(true);
  expect(textHasHugeIndentedCode(`${L.repeat(MAX - 1)}para\n${L.repeat(MAX - 1)}`)).toBe(false);
  expect(textHasHugeIndentedCode('- item\n    continuation\n'.repeat(MAX))).toBe(false);
  expect(textHasHugeIndentedCode(L.replaceAll('\n', '\r\n').repeat(MAX))).toBe(true);
  expect(textHasHugeIndentedCode(L.replaceAll('\n', '\r').repeat(MAX))).toBe(true);
});
