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
import { configureSourceBlocks } from '../../panels/Editor/milkdown-source-blocks';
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

  it('表格外的多行粘贴照旧(多段)', async () => {
    const { view } = await open(DOC);
    caretAfter(view, 'tail');
    paste(view, { 'text/plain': 'p1\n\np2' });
    expect(view.state.doc.lastChild!.textContent).toBe('p2');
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
