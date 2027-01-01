// @vitest-environment jsdom
// 真实 Crepe(不 mock),与 MilkdownEditor 相同的序列化配置:表格的结构化编辑(第七十二轮审计 B 组 1 / 4 / 5 / 6 / 9 / 10)——
// 格内粘贴压成一行、保存后表格结构不变、回车到下一行、行列快捷键、复制格子成 TSV、粘贴网页表格的对齐、换格露出。见同目录 README.md。
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Crepe } from '@milkdown/crepe';
import { undo } from '@milkdown/kit/prose/history';
import type { Node as PmNode } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import { CellSelection } from '@milkdown/kit/prose/tables';
import type { EditorView } from '@milkdown/kit/prose/view';
import { configureMarkdownStyle, withSingleLineCells } from '../../panels/Editor/milkdown-markdown-style';
import { configureMarkdownMath } from '../../panels/Editor/milkdown-math';
import { columnMap, configureSourceBlocks, withTrimmedCells } from '../../panels/Editor/milkdown-source-blocks';
import { markdownWritingKeys } from '../../panels/Editor/milkdown-writing-keys';
import {
  cellAlignmentFromDom,
  tableCellAlignmentSchema,
  tableHeaderAlignmentSchema,
} from '../../panels/Editor/milkdown-paste';
import { revealCell } from '../../panels/Editor/milkdown-table-editing';

const editors: Crepe[] = [];

beforeAll(() => {
  const rect = (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = rect;
});

/** 与 MilkdownEditor 相同的配置(风格 + 原样写回 + 公式 + 写作按键 + 单元格对齐 schema)。 */
async function open(markdown: string): Promise<{ crepe: Crepe; view: EditorView }> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.ImageBlock]: false } });
  configureMarkdownStyle(crepe, markdown);
  configureSourceBlocks(crepe, markdown);
  configureMarkdownMath(crepe);
  crepe.editor.use(markdownWritingKeys).use(tableCellAlignmentSchema).use(tableHeaderAlignmentSchema);
  editors.push(crepe);
  await crepe.create();
  return { crepe, view: crepe.editor.ctx.get<EditorView, 'editorView'>('editorView') };
}

afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

function posAfter(view: EditorView, needle: string): number {
  let pos = -1;
  view.state.doc.descendants((node, p) => {
    if (pos < 0 && node.isText && node.text!.includes(needle)) pos = p + node.text!.indexOf(needle) + needle.length;
  });
  if (pos < 0) throw new Error(`找不到 ${needle}`);
  return pos;
}

function caretAfter(view: EditorView, needle: string): void {
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, posAfter(view, needle))));
}

function press(view: EditorView, init: KeyboardEventInit): boolean {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  view.dom.dispatchEvent(e);
  return e.defaultPrevented;
}

function paste(view: EditorView, data: Record<string, string>): void {
  const e = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  e.clipboardData = { files: [], types: Object.keys(data), getData: (t: string) => data[t] ?? '' };
  view.dom.focus(); // 真实粘贴时编辑区有焦点(无焦点的粘贴不作用于文档,见 editor-clipboard)
  view.dom.dispatchEvent(e);
}

function type(view: EditorView, text: string): void {
  view.dispatch(view.state.tr.insertText(text));
}

/** 第一张表的各行各格文字。 */
function rows(doc: PmNode): string[][] {
  let table: PmNode | null = null;
  doc.descendants((n) => {
    if (!table && n.type.name === 'table') table = n;
    return !table;
  });
  const out: string[][] = [];
  (table as PmNode | null)?.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => cells.push(cell.textContent));
    out.push(cells);
  });
  return out;
}

/** 保存的内容重新打开后的表格(与保存前编辑器里的表格比)。 */
async function reopenRows(markdown: string): Promise<string[][]> {
  const { view } = await open(markdown);
  return rows(view.state.doc);
}

const DOC = '# T\n\n| Name | Value |\n| --- | --- |\n| apple | 100 |\n| banana | 200 |\n\ntail\n';

describe('格内粘贴:压成一段行内内容,保存后表格结构不变(B1)', () => {
  const cases: ReadonlyArray<readonly [string, Record<string, string>, string]> = [
    ['多行纯文本', { 'text/plain': 'line1\nline2\nline3' }, 'appleline1 line2 line3'],
    ['纯文本列表', { 'text/plain': '- item1\n- item2' }, 'appleitem1 item2'],
    ['多段 HTML', { 'text/plain': 'para1\n\npara2', 'text/html': '<p>para1</p><p>para2</p>' }, 'applepara1 para2'],
  ];
  for (const [name, data, cell] of cases) {
    it(`${name} → 格内一行;保存 / 重开行列不变;分隔行 \`---\` 原样`, async () => {
      const { crepe, view } = await open(DOC);
      caretAfter(view, 'apple');
      paste(view, data);
      const editorRows = rows(view.state.doc);
      expect(editorRows).toEqual([
        ['Name', 'Value'],
        [cell, '100'],
        ['banana', '200'],
      ]);
      const saved = crepe.getMarkdown();
      expect(saved).toBe(`# T\n\n| Name | Value |\n| --- | --- |\n| ${cell} | 100 |\n| banana | 200 |\n\ntail\n`);
      expect(await reopenRows(saved)).toEqual(editorRows);
    });
  }

  it('标记保留;粘贴内容里有表格 → 交给按格粘贴(不压成一行)', async () => {
    const { crepe, view } = await open(DOC);
    caretAfter(view, 'apple');
    paste(view, { 'text/plain': '**bold**\n\n`code`' });
    expect(crepe.getMarkdown()).toContain('| apple**bold** `code` | 100 |');
    const b = await open(DOC);
    caretAfter(b.view, 'banana');
    paste(b.view, { 'text/plain': 'X\tY', 'text/html': '<table><tr><td>X</td><td>Y</td></tr></table>' });
    expect(rows(b.view.state.doc).flat().join('|')).not.toContain('bananaX Y');
  });

  it.each([
    ['粗体', 'bold', 'XYZ', 'a **boldXYZword** [linktext](http://e.com)'],
    ['链接', 'link', 'XYZ', 'a **boldword** [linkXYZtext](http://e.com)'],
    ['粗体(自带粗体 `**x**`,照解析)', 'bold', '**x**', 'a **boldxword** [linktext](http://e.com)'],
  ])('格内%s中间粘贴:单段纯文字继承落点格式(同段落里粘贴)', async (_name, needle, pasted, cell) => {
    const { crepe, view } = await open('| a **boldword** [linktext](http://e.com) | 2 |\n| --- | --- |\n| x | y |\n');
    caretAfter(view, needle);
    paste(view, { 'text/plain': pasted });
    expect(crepe.getMarkdown().split('\n')[0]).toBe(`| ${cell} | 2 |`);
  });

  // 第 281 轮 A1:格内粘贴同样依次经过所有 transformPastedHTML(同 ProseMirror 自身粘贴),`<pre>` 代码末尾的单个换行不成多出的空格
  it('网页 HTML `<pre>` 代码末尾的单个换行:格内一个空格分隔,不是两个', async () => {
    const { crepe, view } = await open(DOC);
    caretAfter(view, 'apple');
    paste(view, { 'text/html': '<pre><code>x\n</code></pre><p>y</p>', 'text/plain': 'x\n\ny' });
    expect(rows(view.state.doc)[1]).toEqual(['applex y', '100']);
    expect(crepe.getMarkdown()).toContain('| applex y | 100 |');
  });

  it('表格外的多行粘贴照旧(多段)', async () => {
    const { view } = await open(DOC);
    caretAfter(view, 'tail');
    paste(view, { 'text/plain': 'p1\n\np2' });
    expect(view.state.doc.lastChild!.textContent).toBe('p2');
  });
});

function tableCount(doc: PmNode): number {
  let n = 0;
  doc.descendants((node) => {
    if (node.type.name === 'table') n += 1;
    return node.type.name !== 'table';
  });
  return n;
}

// 第七十三轮审计 A2:格内粘贴表格 / 分隔线此前落到默认粘贴,把原表从光标处拆成多张
describe('格内粘贴表格:按格子覆盖 / 扩展原表,不拆表(A2)', () => {
  const sheets =
    '<google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}--></style>' +
    '<table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1" data-sheets-root="1">' +
    '<colgroup><col width="100"/><col width="100"/></colgroup><tbody>' +
    '<tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px">X</td><td>Y<br>Z</td></tr>' +
    '<tr><td>P</td><td><b>Q</b></td></tr></tbody></table></google-sheets-html-origin>';
  const cases: ReadonlyArray<readonly [string, Record<string, string>]> = [
    ['Google Sheets 风格 HTML(无表头行)', { 'text/html': sheets, 'text/plain': 'X\tY Z\nP\tQ' }],
    ['普通 HTML 表格', { 'text/html': '<table><tr><th>X</th><th>Y Z</th></tr><tr><td>P</td><td>Q</td></tr></table>', 'text/plain': 'X Y Z P Q' }],
    ['Markdown 表格源码文本', { 'text/plain': '| X | Y Z |\n| --- | --- |\n| P | Q |' }],
    ['随附高亮 HTML 的 Markdown 表格源码', { 'text/plain': '| X | Y Z |\n|---|---|\n| P | Q |', 'text/html': '<div><span>| X | Y Z |</span><br><span>|---|---|</span></div>' }],
  ];
  for (const [name, data] of cases) {
    it(`${name} → 从所在格起覆盖,多出的行扩出来;仍是一张表;保存 / 重开一致`, async () => {
      const { crepe, view } = await open(DOC);
      caretAfter(view, 'banana');
      paste(view, data);
      expect(tableCount(view.state.doc)).toBe(1);
      const editorRows = rows(view.state.doc);
      expect(editorRows).toEqual([
        ['Name', 'Value'],
        ['apple', '100'],
        ['X', 'Y Z'],
        ['P', 'Q'],
      ]);
      const saved = crepe.getMarkdown();
      expect(saved).toContain('| Name | Value |\n| --- | --- |\n| apple | 100 |\n');
      expect(saved.endsWith('\n\ntail\n')).toBe(true);
      expect(await reopenRows(saved)).toEqual(editorRows);
    });
  }

  it('超出原表的列扩出来(新列无对齐);粘到表头行的格是表头格;原列对齐不变', async () => {
    const { crepe, view } = await open('| a | b |\n| :-: | - |\n| 1 | 2 |\n');
    caretAfter(view, 'b');
    paste(view, { 'text/plain': '| H1 | H2 |\n| - | - |\n| v1 | v2 |' });
    expect(tableCount(view.state.doc)).toBe(1);
    expect(rows(view.state.doc)).toEqual([
      ['a', 'H1', 'H2'],
      ['1', 'v1', 'v2'],
    ]);
    const header = view.state.doc.firstChild!.firstChild!;
    header.forEach((cell) => expect(cell.type.name).toBe('table_header'));
    // 粘完光标在最后一格末尾(不是格选区:接着打字不清掉其余格子)
    expect(view.state.selection).toBeInstanceOf(TextSelection);
    type(view, 'Z');
    expect(rows(view.state.doc)[1]).toEqual(['1', 'v1', 'v2Z']);
    const delim = crepe.getMarkdown().split('\n')[1]!.replace(/ /g, '').replace(/-+/g, '-');
    expect(delim).toBe('|:-:|-|-|');
  });

  it('分隔线 `---` → 作文字插入格内(不拆表);只有 <hr> 没有纯文本 → 吞掉不改文档', async () => {
    const { crepe, view } = await open(DOC);
    caretAfter(view, 'apple');
    paste(view, { 'text/plain': '---' });
    expect(tableCount(view.state.doc)).toBe(1);
    expect(rows(view.state.doc)[1]).toEqual(['apple---', '100']);
    expect(await reopenRows(crepe.getMarkdown())).toEqual(rows(view.state.doc));
    const b = await open(DOC);
    caretAfter(b.view, 'apple');
    const before = b.view.state.doc;
    paste(b.view, { 'text/html': '<hr>', 'text/plain': '' });
    expect(b.view.state.doc).toBe(before);
  });
});

describe('序列化保护:单元格文字里的换行写成空格,表格行不被拆断(B1)', () => {
  it('格内文字带换行(非粘贴来源)→ 保存成空格;分隔行原样;重开行列不变', async () => {
    const { crepe, view } = await open(DOC);
    view.dispatch(view.state.tr.insertText('X\nY', posAfter(view, 'apple')));
    const saved = crepe.getMarkdown();
    expect(saved).toBe('# T\n\n| Name | Value |\n| --- | --- |\n| appleX Y | 100 |\n| banana | 200 |\n\ntail\n');
    expect(await reopenRows(saved)).toEqual([
      ['Name', 'Value'],
      ['appleX Y', '100'],
      ['banana', '200'],
    ]);
  });

  it('withSingleLineCells 只改表格单元格里的文字(原树不动)', () => {
    const tree = {
      type: 'root',
      children: [
        { type: 'paragraph', children: [{ type: 'text', value: 'a\nb' }] },
        { type: 'table', children: [{ type: 'tableRow', children: [{ type: 'tableCell', children: [{ type: 'text', value: 'c \n d' }] }] }] },
      ],
    };
    const out = withSingleLineCells(tree as never) as unknown as typeof tree;
    expect(JSON.stringify(out)).toContain('"value":"c d"');
    expect(JSON.stringify(out)).toContain('"value":"a\\nb"');
    expect(JSON.stringify(tree)).toContain('"value":"c \\n d"');
    const plain = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'x' }] }] };
    expect(withSingleLineCells(plain as never)).toBe(plain);
  });
});

/** 第一个行内公式的值。 */
function mathValues(doc: PmNode): string[] {
  const out: string[] = [];
  doc.descendants((n) => {
    if (n.type.name === 'math_inline') out.push(String(n.attrs.value));
  });
  return out;
}

// 第七十三轮审计 A1:格内有一处写不回去(`$|x|$`、跨行公式 / 行内 HTML)→ 此前整张表写回原文,此后整张表的改动静默丢失
describe('格内公式 / 行内 HTML:`|` 转义、换行写成空格,整张表的改动都保存(A1)', () => {
  it('原文 `$\\|x\\|$`:格内公式值是 `|x|`(GFM 格内竖线转义,同 GitHub);改别的格 → 公式原样、改动保存', async () => {
    const md = '| A | B |\n| --- | --- |\n| $\\|x\\|$ | 123 |\n\ntail\n';
    const { crepe, view } = await open(md);
    expect(mathValues(view.state.doc)).toEqual(['|x|']);
    expect(crepe.getMarkdown()).toBe(md);
    caretAfter(view, '123');
    type(view, '4');
    expect(crepe.getMarkdown()).toBe('| A | B |\n| --- | --- |\n| $\\|x\\|$ | 1234 |\n\ntail\n');
  });

  it('格内粘贴 `$|x|$` 后在另一格打字 → 保存成 `$\\|x\\|$`,两处改动都在、表格结构不变,重开一致', async () => {
    const { crepe, view } = await open(DOC);
    caretAfter(view, 'apple');
    paste(view, { 'text/plain': '$|x|$' });
    caretAfter(view, 'banana');
    type(view, 'XYZ');
    const saved = crepe.getMarkdown();
    expect(saved).toBe('# T\n\n| Name | Value |\n| --- | --- |\n| apple$\\|x\\|$ | 100 |\n| bananaXYZ | 200 |\n\ntail\n');
    const b = await open(saved);
    expect(rows(b.view.state.doc)).toEqual(rows(view.state.doc));
    expect(mathValues(b.view.state.doc)).toEqual(['|x|']);
  });

  it('格内粘贴跨行公式 / 跨行行内 HTML → 值里的换行写成空格;另一格的改动同样保存', async () => {
    for (const [pasted, cell] of [
      ['p $a\n+b$ q', 'applep $a +b$ q'],
      ['a <span\nclass="x">b</span> c', 'applea <span class="x">b</span> c'],
      ['<b title="u|v">w</b>', 'apple<b title="u\\|v">w</b>'],
    ] as const) {
      const { crepe, view } = await open(DOC);
      caretAfter(view, 'apple');
      paste(view, { 'text/plain': pasted });
      caretAfter(view, 'banana');
      type(view, 'XYZ');
      const saved = crepe.getMarkdown();
      expect(saved).toBe(`# T\n\n| Name | Value |\n| --- | --- |\n| ${cell} | 100 |\n| bananaXYZ | 200 |\n\ntail\n`);
      expect(await reopenRows(saved)).toEqual(rows(view.state.doc));
    }
  });

  it('withSingleLineCells:格内公式 / 行内代码 / 行内 HTML 的换行同样写成空格(公式原文作废)', () => {
    const cell = (child: object) => ({ type: 'table', children: [{ type: 'tableRow', children: [{ type: 'tableCell', children: [child] }] }] });
    for (const type of ['inlineMath', 'inlineCode', 'html']) {
      const tree = { type: 'root', children: [cell({ type, value: 'a\n b', data: { continuoRaw: '$a\n b$' } })] };
      const out = JSON.stringify(withSingleLineCells(tree as never));
      expect(out).toContain('"value":"a b"');
      expect(out).not.toContain('$a\\n b$');
    }
  });
});

// 第七十四轮审计 A1 / A2 / A3
describe('格内输入 `|` 接空格、扩列粘贴、同行未改的格(第七十四轮 A1 / A2 / A3)', () => {
  it('格内打 `a|b ` / ` | ` / ` x | y`(首尾带空格)→ 写成 `\\|`、格首尾空白不写;另一格的改动同样保存;不报告写不出', async () => {
    for (const [typed, cell] of [
      ['a|b ', 'applea\\|b'],
      [' | ', 'apple \\|'],
      [' x | y', 'apple x \\| y'],
      ['|', 'apple\\|'],
    ] as const) {
      const root = document.createElement('div');
      document.body.appendChild(root);
      const crepe = new Crepe({ root, defaultValue: DOC, features: { [Crepe.Feature.ImageBlock]: false } });
      configureMarkdownStyle(crepe, DOC);
      const blocks = configureSourceBlocks(crepe, DOC);
      configureMarkdownMath(crepe);
      crepe.editor.use(markdownWritingKeys).use(tableCellAlignmentSchema).use(tableHeaderAlignmentSchema);
      editors.push(crepe);
      await crepe.create();
      const view = crepe.editor.ctx.get<EditorView, 'editorView'>('editorView');
      caretAfter(view, 'apple');
      type(view, typed);
      caretAfter(view, 'banana');
      type(view, 'Z');
      const saved = crepe.getMarkdown();
      expect(saved, typed).toBe(`# T\n\n| Name | Value |\n| --- | --- |\n| ${cell} | 100 |\n| bananaZ | 200 |\n\ntail\n`);
      expect(blocks.lossy(), typed).toBe(false);
      // 重开:各格同编辑器里去掉首尾空白(GFM 忽略格首尾空白)
      expect(await reopenRows(saved), typed).toEqual(rows(view.state.doc).map((r) => r.map((c) => c.trim())));
    }
  });

  it('格内紧跟自动链接打 `|`(链接随文字延伸到含 `|`)→ 写成 `[文字](地址)`、竖线转义;不拆表、不报告写不出', async () => {
    const md = '| h | i |\n| - | - |\n| <https://ex.com/p> x | d |\n';
    const { crepe, view } = await open(md);
    caretAfter(view, 'https://ex.com/p');
    type(view, '|');
    caretAfter(view, 'd');
    type(view, 'Z');
    const saved = crepe.getMarkdown();
    expect(saved).toBe('| h | i |\n| - | - |\n| [https://ex.com/p\\|](https://ex.com/p\\|) x | dZ |\n');
    expect(await reopenRows(saved)).toEqual(rows(view.state.doc));
  });

  it('withTrimmedCells:只去表格各格首尾的空格 / 制表符(含去空的文字节点),其余不动;非表格原样', async () => {
    const { view } = await open('| a | b |\n| - | - |\n| c | d |\n\npara\n');
    caretAfter(view, 'c');
    type(view, ' \t');
    view.dispatch(view.state.tr.insertText('  ', posAfter(view, 'd') - 1));
    const table = view.state.doc.firstChild!;
    expect(rows(view.state.doc)[1]).toEqual(['c \t', '  d']);
    const trimmed = withTrimmedCells(table);
    expect(rows(view.state.doc.type.create(null, [trimmed]))).toEqual([['a', 'b'], ['c', 'd']]);
    const para = view.state.doc.lastChild!;
    expect(withTrimmedCells(para)).toBe(para);
    const clean = (await open('| a | b |\n| - | - |\n| c | d |\n')).view.state.doc.firstChild!;
    expect(withTrimmedCells(clean)).toBe(clean);
  });

  it('数据行粘贴表格扩出新列:新列各格(含补出的表头格)无对齐,分隔行写 `---` 而不是 `:-`;原列对齐不变', async () => {
    const md = '# T\n\n| Name | Value | Note |\n| :--- | ---: | :---: |\n| apple | 100 | n1 |\n| banana | 200 | n2 |\n\ntail\n';
    const { crepe, view } = await open(md);
    caretAfter(view, 'n2');
    paste(view, {
      'text/html': '<table><tr><td>e1</td><td>e2</td></tr><tr><td>e3</td><td>e4</td></tr></table>',
      'text/plain': 'e1\te2\ne3\te4',
    });
    expect(rows(view.state.doc)).toEqual([
      ['Name', 'Value', 'Note', ''],
      ['apple', '100', 'n1', ''],
      ['banana', '200', 'e1', 'e2'],
      ['', '', 'e3', 'e4'],
    ]);
    const aligns: unknown[] = [];
    view.state.doc.child(1).forEach((row) => aligns.push(row.child(3).attrs.alignment));
    expect(aligns).toEqual([null, null, null, null]);
    expect(crepe.getMarkdown().split('\n')[3]).toBe('| :--- | ---: | :---: | --- |');
  });

  it('改一行里的一格:同行未改的格沿用原文写法(格内 `$ … $` 不被加转义);改的格照常写出', async () => {
    for (const md of [
      '| A | B |\n| --- | --- |\n| $ \\lvert x \\rvert $ and $b$ | x |\n',
      '| A | B |\n|:--|--:|\n| $ a $ and $\\|b\\|$ | x |\n',
      'A | B\n--- | ---\n\\* $5 and *e* | x\n',
      '| A | B | C |\n| --- | --- | --- |\n| $ y $ | x | `$z` $ |\n',
    ]) {
      const { crepe, view } = await open(md);
      let pos = -1;
      view.state.doc.descendants((n, p) => {
        if (n.isText && n.text === 'x') pos = p + 1;
      });
      view.dispatch(view.state.tr.insertText('Z', pos));
      expect(crepe.getMarkdown(), md).toBe(md.replace(/ x( \||\n)/, ' xZ$1'));
    }
  });
});

describe('回车:下一行同一列;末行加一行;⌘Enter 跳出表格(B4)', () => {
  it('表头 → 第一行同列 → 第二行 → 末行加一行(同列)', async () => {
    const { crepe, view } = await open(DOC);
    caretAfter(view, 'Value');
    expect(press(view, { key: 'Enter' })).toBe(true);
    type(view, '1');
    press(view, { key: 'Enter' });
    type(view, '2');
    press(view, { key: 'Enter' });
    type(view, '3');
    expect(crepe.getMarkdown()).toBe(
      '# T\n\n| Name | Value |\n| --- | --- |\n| apple | 1001 |\n| banana | 2002 |\n|  | 3 |\n\ntail\n',
    );
    // 没有新建表格外的段落
    expect(view.state.doc.childCount).toBe(3);
    // 加行与移动一步撤销
    undo(view.state, view.dispatch);
    expect(rows(view.state.doc)).toHaveLength(3);
  });

  it('⌘Enter(此处 Ctrl)仍跳出表格:表格后新起一段', async () => {
    const { crepe, view } = await open(DOC);
    caretAfter(view, 'apple');
    press(view, { key: 'Enter', ctrlKey: true });
    type(view, 'after');
    expect(crepe.getMarkdown()).toContain('| banana | 200 |\n\nafter\n\ntail\n');
  });
});

describe('行列快捷键(B6)', () => {
  it('⌥⌘Enter 下方插入行、⌥⇧⌘Enter 上方插入行(表头上方不插),光标进新行同列', async () => {
    const { crepe, view } = await open(DOC);
    caretAfter(view, '100');
    expect(press(view, { key: 'Enter', ctrlKey: true, altKey: true })).toBe(true);
    type(view, 'B');
    caretAfter(view, '100');
    press(view, { key: 'Enter', ctrlKey: true, altKey: true, shiftKey: true });
    type(view, 'A');
    expect(rows(view.state.doc)).toEqual([
      ['Name', 'Value'],
      ['', 'A'],
      ['apple', '100'],
      ['', 'B'],
      ['banana', '200'],
    ]);
    caretAfter(view, 'Name');
    press(view, { key: 'Enter', ctrlKey: true, altKey: true, shiftKey: true });
    expect(rows(view.state.doc)).toHaveLength(5);
    expect(crepe.getMarkdown()).toContain('| --- | --- |');
  });

  it('⇧⌘⌫ 删除所在行(表头、唯一的数据行不删);⌥⇧⌘⌫ 删除所在列(唯一的列不删)', async () => {
    const { crepe, view } = await open(DOC);
    caretAfter(view, 'apple');
    expect(press(view, { key: 'Backspace', ctrlKey: true, shiftKey: true })).toBe(true);
    expect(rows(view.state.doc)).toEqual([
      ['Name', 'Value'],
      ['banana', '200'],
    ]);
    caretAfter(view, 'banana');
    press(view, { key: 'Backspace', ctrlKey: true, shiftKey: true });
    caretAfter(view, 'Name');
    press(view, { key: 'Backspace', ctrlKey: true, shiftKey: true });
    expect(rows(view.state.doc)).toHaveLength(2);
    caretAfter(view, 'Value');
    press(view, { key: 'Backspace', ctrlKey: true, altKey: true, shiftKey: true });
    expect(rows(view.state.doc)).toEqual([['Name'], ['banana']]);
    caretAfter(view, 'Name');
    press(view, { key: 'Backspace', ctrlKey: true, altKey: true, shiftKey: true });
    expect(rows(view.state.doc)).toEqual([['Name'], ['banana']]);
    expect(crepe.getMarkdown()).toContain('| Name |');
  });

  // 第七十三轮审计 A3:删除后光标此前用删除后映射的位置 —— 删末行时落到表格后面
  it('删行后光标在下一行同列(删末行 → 上一行同列);删列后留在同一行相邻列(删最后一列 → 左侧列)', async () => {
    const md = '| a | b | c |\n| - | - | - |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |\n\ntail\n';
    const { view } = await open(md);
    caretAfter(view, '5');
    press(view, { key: 'Backspace', ctrlKey: true, shiftKey: true });
    type(view, 'X');
    expect(rows(view.state.doc)).toEqual([['a', 'b', 'c'], ['1', '2', '3'], ['7', '8X', '9']]);
    caretAfter(view, '8X');
    press(view, { key: 'Backspace', ctrlKey: true, shiftKey: true });
    type(view, 'Y');
    expect(rows(view.state.doc)).toEqual([['a', 'b', 'c'], ['1', '2Y', '3']]);
    expect(view.state.doc.lastChild!.textContent).toBe('tail');
    caretAfter(view, '2Y');
    press(view, { key: 'Backspace', ctrlKey: true, altKey: true, shiftKey: true });
    type(view, 'Z');
    expect(rows(view.state.doc)).toEqual([['a', 'c'], ['1', '3Z']]);
    caretAfter(view, '3Z');
    press(view, { key: 'Backspace', ctrlKey: true, altKey: true, shiftKey: true });
    type(view, 'W');
    expect(rows(view.state.doc)).toEqual([['a'], ['1W']]);
  });

  it('⌥⇧⌘→ / ← 在右 / 左插入列:新列不带对齐标记(写成 ---)', async () => {
    const { crepe, view } = await open('| a | b |\n| :-: | --: |\n| 1 | 2 |\n');
    caretAfter(view, '1');
    press(view, { key: 'ArrowRight', ctrlKey: true, altKey: true, shiftKey: true });
    type(view, 'N');
    caretAfter(view, '1');
    press(view, { key: 'ArrowLeft', ctrlKey: true, altKey: true, shiftKey: true });
    expect(rows(view.state.doc)).toEqual([
      ['', 'a', '', 'b'],
      ['', '1', 'N', '2'],
    ]);
    const lines = crepe.getMarkdown().split('\n');
    expect(lines[1]!.replace(/ /g, '').replace(/-+/g, '-')).toBe('|-|:-:|-|-:|');
  });

  // 第七十三轮审计 A4:插入 / 删除列、或表格改动的同时前后有块移动 → 此前分隔行整行换成 remark 写法(`:-:` → `:---:`、`---` → `-`)
  it('插入 / 删除列:未变的列沿用原文分隔行写法,新列 `---`;表格改动 + 前后有块移动时分隔行同样沿用', async () => {
    const md = '# T\n\n| Name | Value |\n| --- | :-: |\n| apple | 100 |\n| banana | 200 |\n\ntail\n';
    const a = await open(md);
    caretAfter(a.view, 'banana');
    press(a.view, { key: 'ArrowRight', ctrlKey: true, altKey: true, shiftKey: true });
    type(a.view, 'Q');
    expect(a.crepe.getMarkdown().split('\n')[3]).toBe('| --- | --- | :-: |');
    caretAfter(a.view, 'banana');
    press(a.view, { key: 'ArrowLeft', ctrlKey: true, altKey: true, shiftKey: true });
    expect(a.crepe.getMarkdown().split('\n')[3]).toBe('| --- | --- | --- | :-: |');
    const b = await open(md);
    caretAfter(b.view, 'Name');
    press(b.view, { key: 'Backspace', ctrlKey: true, altKey: true, shiftKey: true });
    expect(b.crepe.getMarkdown()).toBe('# T\n\n| Value |\n| :-: |\n| 100 |\n| 200 |\n\ntail\n');
    // 表格改了一格,再把 tail 移到表格上方:未改的行原样、分隔行 `:-:` 不变
    const c = await open(md);
    caretAfter(c.view, 'apple');
    type(c.view, 'X');
    caretAfter(c.view, 'tail');
    press(c.view, { key: 'ArrowUp', altKey: true });
    expect(c.crepe.getMarkdown()).toBe('# T\n\ntail\n\n| Name | Value |\n| --- | :-: |\n| appleX | 100 |\n| banana | 200 |\n');
  });

  // 第一百三十五轮审计 B3:列表项 / 引用里的表格改动后整块走 remark,分隔行 `---` 变 `-`、未改的行被补空格
  it.each([
    [
      '列表项里',
      '- item\n\n  | Name | Value |\n  | --- | :-: |\n  | apple | 100 |\n  | banana | 200 |\n\n- other\n',
    ],
    ['引用里(不补空格的写法)', '> |Name|Value|\n> |---|:-:|\n> |apple|100|\n> |banana|200|\n\ntail\n'],
    [
      '引用里的列表项里(多层)',
      '> - item\n>\n>   | Name | Value |\n>   | --- | :-: |\n>   | apple | 100 |\n>   | banana | 200 |\n',
    ],
    // 分隔行不补空格:remark 写成 `| ------ | :---: |`(列对齐且分隔行补空格的写法与 remark 输出逐字相同,修复前也原样,不能鉴别)
    [
      '有序列表项里的引用里(多层,列对齐的表格、分隔行不补空格)',
      '1. item\n\n   > | Name   | Value |\n   > |--------|:-----:|\n   > | apple  |  100  |\n   > | banana |  200  |\n',
    ],
  ])('%s的表格加一行:分隔行与未改的行原样,只多出新行', async (_name, md) => {
    const { crepe, view } = await open(md);
    caretAfter(view, '100');
    press(view, { key: 'Enter', ctrlKey: true, altKey: true });
    type(view, 'NEW');
    const out = crepe.getMarkdown().split('\n');
    const added = out.filter((l) => l.includes('NEW'));
    expect(added).toHaveLength(1);
    expect(out.filter((l) => !l.includes('NEW'))).toEqual(md.split('\n'));
    // 新行紧跟在 apple 行之后
    expect(out[out.indexOf(added[0]!) - 1]).toContain('apple');
    expect(await reopenRows(crepe.getMarkdown())).toEqual(rows(view.state.doc));
  });

  // 改一格是就地改原文(只差打的字,修复前即原样 —— 这一步只是守护);改两格 / 改出要转义的 `|` 就地改不了、整项重写,
  // 修复前分隔行 `---` 被 remark 写成 `-`
  it('列表项里的表格改格(改两格 / 打出 `|`,整项重写):分隔行与未改的行原样', async () => {
    const md = '- item\n\n  | Name | Value |\n  | --- | :-: |\n  | apple | 100 |\n  | banana | 200 |\n';
    const a = await open(md);
    caretAfter(a.view, 'apple');
    type(a.view, 'X');
    expect(a.crepe.getMarkdown()).toBe(md.replace('apple', 'appleX'));
    caretAfter(a.view, '200');
    type(a.view, '0');
    expect(a.crepe.getMarkdown()).toBe(md.replace('apple', 'appleX').replace('200', '2000'));
    const b = await open(md);
    caretAfter(b.view, 'apple');
    type(b.view, 'a|b');
    expect(b.crepe.getMarkdown()).toBe(md.replace('apple', 'applea\\|b'));
  });

  it('columnMap:列数相同按位置;插入 / 删除列按表头最长公共子序列', async () => {
    const { view } = await open('| a | b | c |\n| - | - | - |\n| 1 | 2 | 3 |\n\n| a | x | b | c |\n| - | - | - | - |\n| 1 | 9 | 2 | 3 |\n\n| a | c |\n| - | - |\n| 1 | 3 |\n');
    const [t3, t4, t2] = [view.state.doc.child(0), view.state.doc.child(1), view.state.doc.child(2)];
    expect(columnMap(t3, t3)).toEqual([0, 1, 2]);
    expect(columnMap(t3, t4)).toEqual([0, -1, 1, 2]);
    expect(columnMap(t3, t2)).toEqual([0, 2]);
  });

  it('⌥↑ / ⌥⌘↑ 移动行(同源码模式移动行);表头不动,数据行不移进表头;一次撤销还原', async () => {
    const { crepe, view } = await open(DOC);
    caretAfter(view, 'banana');
    expect(press(view, { key: 'ArrowUp', altKey: true })).toBe(true);
    expect(crepe.getMarkdown()).toContain('| --- | --- |\n| banana | 200 |\n| apple | 100 |\n');
    // 光标跟着行走
    type(view, '!');
    expect(rows(view.state.doc)[1]).toEqual(['banana!', '200']);
    press(view, { key: 'ArrowUp', altKey: true });
    expect(rows(view.state.doc)[0]).toEqual(['Name', 'Value']);
    caretAfter(view, 'apple');
    press(view, { key: 'ArrowUp', ctrlKey: true, altKey: true });
    expect(rows(view.state.doc).map((r) => r[0])).toEqual(['Name', 'apple', 'banana!']);
    press(view, { key: 'ArrowDown', ctrlKey: true, altKey: true });
    expect(rows(view.state.doc).map((r) => r[0])).toEqual(['Name', 'banana!', 'apple']);
    // 一次移动一步撤销(新开的编辑器:历史里只有这一步)
    const b = await open(DOC);
    caretAfter(b.view, 'banana');
    press(b.view, { key: 'ArrowUp', altKey: true });
    undo(b.view.state, b.view.dispatch);
    expect(b.crepe.getMarkdown()).toBe(DOC);
    caretAfter(view, 'Name');
    press(view, { key: 'ArrowDown', altKey: true });
    expect(rows(view.state.doc)[0]).toEqual(['Name', 'Value']);
  });
});

describe('复制多个单元格:纯文本是 TSV(B9)', () => {
  it('2×2 格选区 → 行一行、格间制表符;格内换行换成空格', async () => {
    const { view } = await open('| a | b | c |\n| - | - | - |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n');
    view.dispatch(view.state.tr.insertText('X\nY', posAfter(view, '5')));
    const cellPos = (needle: string): number => view.state.doc.resolve(posAfter(view, needle)).before(-1);
    view.dispatch(view.state.tr.setSelection(CellSelection.create(view.state.doc, cellPos('2'), cellPos('6'))));
    const text = view.someProp('clipboardTextSerializer', (f) => f(view.state.selection.content(), view));
    expect(text).toBe('2\t3\n5X Y\t6');
  });

  it('普通文字选区照旧交给剪贴板插件', async () => {
    const { view } = await open('para text\n');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 5)));
    expect(view.someProp('clipboardTextSerializer', (f) => f(view.state.selection.content(), view))).toBe('para');
  });
});

// 网页表格里 GFM 表示不了的:只有表头行(此前解析成空段落,什么都没粘进去)、合并格(此前下面行的格子左移到错误的列)
describe('粘贴网页表格:只有表头行 / 合并格', () => {
  const pasteAt = async (html: string, plain: string) => {
    const { crepe, view } = await open('x\n');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)));
    paste(view, { 'text/html': html, 'text/plain': plain });
    return { crepe, view };
  };

  it.each([
    ['带 thead', '<table><thead><tr><th>Name</th><th>Age</th></tr></thead></table>'],
    ['不带 thead', '<table><tr><th>Name</th><th>Age</th></tr></table>'],
  ])('只有表头行(%s)→ 粘进一张带空数据行的表', async (_l, html) => {
    const { view } = await pasteAt(html, 'Name\tAge');
    expect(tableCount(view.state.doc)).toBe(1);
    expect(rows(view.state.doc)).toEqual([
      ['Name', 'Age'],
      ['', ''],
    ]);
  });

  // GFM 只有第一行是表头:之后各行的 th 换成 td。此前这些行的表头格放不进数据行,整张表解析不出来,什么都没粘上
  it.each([
    ['全是 th 的多行表', '<table><tr><th>K</th><th>V</th></tr><tr><th>a</th><th>1</th></tr></table>', [['K', 'V'], ['a', '1']]],
    ['首列是 th 的键值表', '<table><tr><th>K</th><td>V</td></tr><tr><th>a</th><td>1</td></tr></table>', [['K', 'V'], ['a', '1']]],
  ])('%s → 第一行是表头,其余是数据行', async (_l, html, want) => {
    const { view } = await pasteAt(html, 'K V');
    expect(tableCount(view.state.doc)).toBe(1);
    expect(rows(view.state.doc)).toEqual(want);
  });

  // 表题(维基百科表格常见)此前留在表里,整张表解析不出来,什么都没粘上
  it('带 <caption> 的表格 → 表题成表前一段,表格照常粘上', async () => {
    const { view } = await pasteAt('<table><caption>C</caption><tr><th>A</th></tr><tr><td>1</td></tr></table>', 'C A 1');
    expect(tableCount(view.state.doc)).toBe(1);
    expect(rows(view.state.doc)).toEqual([['A'], ['1']]);
    expect(view.state.doc.textContent).toContain('C');
  });

  it('格子里嵌套的表带 <caption> → 外层表照常,列不错位', async () => {
    const { view } = await pasteAt(
      '<table><tr><th>A</th></tr><tr><td>1<table><caption>N</caption><tr><td>z</td></tr></table></td></tr></table>',
      'A 1',
    );
    expect(rows(view.state.doc)[0]).toEqual(['A']);
    expect(rows(view.state.doc)).toHaveLength(2);
    expect(rows(view.state.doc)[1]).toHaveLength(1);
  });

  it('rowspan / colspan 展开成网格:被占住的位置补空格子,列不错位', async () => {
    const { view } = await pasteAt(
      '<table><tr><th>A</th><th>B</th><th>C</th></tr>' +
        '<tr><td rowspan="2">a</td><td>b</td><td>c</td></tr>' +
        '<tr><td colspan="2">d</td></tr>' +
        '<tr><td>e</td><td>f</td><td>g</td></tr></table>',
      'A B C',
    );
    expect(rows(view.state.doc)).toEqual([
      ['A', 'B', 'C'],
      ['a', 'b', 'c'],
      ['', 'd', ''],
      ['e', 'f', 'g'],
    ]);
  });

  // 粘到格子里时从所在格起覆盖:补出的空数据行会把原表下一行清空 —— 格内不补
  it('粘到表格格子里:只有表头行的网页表格不补空行,原表下一行不被清空', async () => {
    const { crepe, view } = await open('| Name | Value |\n| --- | --- |\n| apple | 100 |\n| banana | 200 |\n');
    caretAfter(view, 'apple');
    paste(view, { 'text/html': '<table><tr><th>N</th><th>A</th></tr></table>', 'text/plain': 'N\tA' });
    expect(crepe.getMarkdown()).toContain('banana');
    expect(crepe.getMarkdown()).toContain('200');
  });

  it('rowspan 不跨行组(thead / tbody);rowspan="0" 伸到行组末尾', async () => {
    const a = await pasteAt('<table><thead><tr><th rowspan="2">A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>', 'A B');
    expect(rows(a.view.state.doc)).toEqual([
      ['A', 'B'],
      ['1', '2'],
    ]);
    const b = await pasteAt('<table><tr><th>H1</th><th>H2</th></tr><tr><td rowspan="0">a</td><td>b</td></tr><tr><td>c</td></tr></table>', 'H1 H2');
    expect(rows(b.view.state.doc)).toEqual([
      ['H1', 'H2'],
      ['a', 'b'],
      ['', 'c'],
    ]);
  });

  it('只有表头行、表头格里嵌着带数据格的小表 → 外层表照样补空数据行', async () => {
    const { view } = await pasteAt('<table><tr><th>X</th><th><table><tr><td>in</td></tr></table></th></tr></table>', 'X in');
    expect(rows(view.state.doc).length).toBeGreaterThanOrEqual(2);
  });

  it('右侧列被 rowspan 占住、本行格子少 → 补到被占住的列', async () => {
    const { view } = await pasteAt(
      '<table><tr><th>A</th><th>B</th><th>C</th></tr><tr><td>a</td><td>b</td><td rowspan="2">c</td></tr><tr><td>d</td></tr></table>',
      'A B C',
    );
    expect(rows(view.state.doc)).toEqual([
      ['A', 'B', 'C'],
      ['a', 'b', 'c'],
      ['d', '', ''],
    ]);
  });
});

// 选中了格子(CellSelection)粘贴:同 prosemirror-tables 的格子粘贴按格覆盖选区。此前落到 Milkdown 剪贴板插件用切片替换格选区:
// 单格什么也不变(或清空)、多格清空后在表下另起一张表
describe('选中格子后粘贴:按格覆盖选区', () => {
  const DOC = '| Name | Value |\n| --- | --- |\n| apple | 100 |\n| banana | 200 |\n';
  const select = async (from: string, to: string) => {
    const { crepe, view } = await open(DOC);
    const cellPos = (needle: string): number => view.state.doc.resolve(posAfter(view, needle)).before(-1);
    view.dispatch(view.state.tr.setSelection(CellSelection.create(view.state.doc, cellPos(from), cellPos(to))));
    return { crepe, view };
  };

  it.each([
    ['带数据行', '<table><tr><th>N</th><th>A</th></tr><tr><td>x</td><td>y</td></tr></table>'],
    ['只有表头行', '<table><tr><th>N</th><th>A</th></tr></table>'],
  ])('网页表格(%s)粘到 2×2 选区 → 写进选中的格子,不另起表格', async (_l, html) => {
    const { view } = await select('apple', '200');
    paste(view, { 'text/html': html, 'text/plain': 'N\tA' });
    expect(tableCount(view.state.doc)).toBe(1);
    const got = rows(view.state.doc);
    expect(got[0]).toEqual(['Name', 'Value']);
    expect(got[1]).toEqual(['N', 'A']);
    expect(got).toHaveLength(3);
  });

  it('只有表头行的网页表格粘到单个选中格 → 左上格写入,其余格不动', async () => {
    const { view } = await select('apple', 'apple');
    paste(view, { 'text/html': '<table><tr><th>N</th><th>A</th></tr></table>', 'text/plain': 'N\tA' });
    expect(rows(view.state.doc)).toEqual([
      ['Name', 'Value'],
      ['N', '100'],
      ['banana', '200'],
    ]);
  });

  // 选区含表头行:此前平铺把表头格复制进数据行,insertCells 抛错,什么都没粘上
  it.each([
    ['整列(含表头)', 'Name', 'banana', { 'text/plain': 'X' }, [['X', 'Value'], ['X', '100'], ['X', '200']]],
    ['全选', 'Name', '200', { 'text/plain': 'X' }, [['X', 'X'], ['X', 'X'], ['X', 'X']]],
    ['2×2 含表头,HTML 表格', 'Name', '100', { 'text/html': '<table><tr><td>P</td><td>Q</td></tr></table>', 'text/plain': 'P Q' }, [['P', 'Q'], ['P', 'Q'], ['banana', '200']]],
  ])('选区含表头行(%s)→ 按格写入', async (_l, from, to, data, want) => {
    const { view } = await select(from, to);
    paste(view, data);
    expect(rows(view.state.doc)).toEqual(want);
  });

  it('纯文字粘到选中格 → 填进选中格(同 prosemirror-tables)', async () => {
    const { view } = await select('apple', 'banana');
    paste(view, { 'text/plain': 'z' });
    expect(rows(view.state.doc)).toEqual([
      ['Name', 'Value'],
      ['z', '100'],
      ['z', '200'],
    ]);
  });
});

describe('粘贴网页表格:没有对齐的列不写成 `:-`(B10)', () => {
  it('无对齐 → ---;text-align / align 属性照旧', async () => {
    const { crepe, view } = await open('x\n');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)));
    paste(view, {
      'text/html':
        '<table><tr><th>A</th><th style="text-align:center">B</th><th align="right">C</th></tr><tr><td>1</td><td>2</td><td>3</td></tr></table>',
      'text/plain': 'A B C',
    });
    const delim = crepe.getMarkdown().split('\n').find((l) => /^\|[\s:|-]+\|$/.test(l))!;
    expect(delim.replace(/ /g, '').replace(/-+/g, '-')).toBe('|-|:-:|-:|');
  });

  it('cellAlignmentFromDom', () => {
    const td = document.createElement('td');
    expect(cellAlignmentFromDom(td)).toBeNull();
    td.setAttribute('align', 'Center');
    expect(cellAlignmentFromDom(td)).toBe('center');
    td.style.textAlign = 'left';
    expect(cellAlignmentFromDom(td)).toBe('left');
    td.style.textAlign = 'justify';
    expect(cellAlignmentFromDom(td)).toBeNull();
  });

  it('编辑器渲染的无对齐单元格不写 text-align(复制出去的 HTML 粘回来不变成左对齐)', async () => {
    const { view } = await open('| a | b |\n| :- | - |\n| 1 | 2 |\n');
    const cells = [...view.dom.querySelectorAll<HTMLElement>('th, td')];
    expect(cells.map((c) => c.style.textAlign)).toEqual(['left', '', 'left', '']);
  });
});

describe('宽表格:表格自己横向滚动,换格后所在格露出来(B5)', () => {
  it('样式:实际表格容器 .milkdown-table-block .table-wrapper 横向滚动', () => {
    const css = readFileSync(path.resolve(__dirname, '../../styles/milkdown-font-override.css'), 'utf8');
    expect(css).toMatch(/\.milkdown-table-block \.table-wrapper \{\s*overflow-x: auto;/);
  });

  it('换到可视区外的格 → 横向滚到能看见(不动纵向);Tab 换格触发', async () => {
    const { view } = await open('| a | b | c |\n| - | - | - |\n| 1 | 2 | 3 |\n');
    const wrapper = view.dom.querySelector<HTMLElement>('.table-wrapper')!;
    const cells = [...view.dom.querySelectorAll<HTMLElement>('td')];
    Object.defineProperty(wrapper, 'scrollWidth', { value: 600 });
    Object.defineProperty(wrapper, 'clientWidth', { value: 200 });
    let scroll = 0; // jsdom 不实现滚动位置
    Object.defineProperty(wrapper, 'scrollLeft', { get: () => scroll, set: (v: number) => (scroll = v) });
    const box = (left: number, width: number) => () =>
      ({ left: left - wrapper.scrollLeft, right: left - wrapper.scrollLeft + width, top: 0, bottom: 20, width, height: 20 }) as DOMRect;
    wrapper.getBoundingClientRect = () => ({ left: 0, right: 200, top: 0, bottom: 100, width: 200, height: 100 }) as DOMRect;
    cells.forEach((c, i) => (c.getBoundingClientRect = box(i * 200, 200)));
    caretAfter(view, '1');
    press(view, { key: 'Tab' });
    press(view, { key: 'Tab' });
    expect(wrapper.scrollLeft).toBe(400);
    press(view, { key: 'Tab', shiftKey: true });
    expect(wrapper.scrollLeft).toBe(200);
    // 直接调用:格比可视区宽 → 左缘对齐
    cells[0]!.getBoundingClientRect = box(0, 300);
    revealCell(view, view.state.doc.resolve(posAfter(view, '1')).before(-1));
    expect(wrapper.scrollLeft).toBe(0);
  });
});
