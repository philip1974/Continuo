// Markdown 编辑模式(Milkdown)的表格编辑(BDD: src/__tests__/milkdown-table-editing/):
//  - 格内粘贴:GFM 单元格只能是一行行内内容(格内容 schema 只有一个段落;文字里的换行写出来就把这一行拆断)。粘贴的多行纯文本 /
//    列表 / 多段 HTML 压成一段行内内容(段与段、换行处各换成一个空格,块结构扁平化,标记保留)再插入 —— 此前多行纯文本在编辑器里
//    看着正常、保存时换行写进表格行(重开后拆行错位),列表当场拆成两张表,多段 HTML 多出列。粘贴内容里有表格(从表格 / 电子表格 /
//    网页复制的格子、Markdown 表格源码)→ 取出各格(每格同样压成一行)按格子粘贴(prosemirror-tables:从所在格起覆盖,超出的行列
//    扩出来;原表各列对齐不变)—— 此前交给默认粘贴,把原表从光标处拆成多张表。压平后什么都没有(分隔线 `---` 这类没有行内内容的块):
//    纯文本照字面插入(`---` 作文字,Typora 同),没有纯文本就吞掉,不落到默认粘贴(拆表)。
//  - 回车:到下一行同一列(电子表格 / Notion / Typora 同);末行 → 表格末尾加一行(对齐随表头列)并进入同一列。⌘Enter 仍是跳出
//    表格(上游 ExitTable),⇧Enter 照旧(格内硬换行)。
//  - 行列快捷键(Typora 的 ⌘Enter 插入行与「⌘Enter 跳出表格」冲突,插入行改用 ⌥⌘Enter;⇧⌘⌫ 删除行同 Typora):
//    ⌥⌘Enter 在下方插入行、⌥⇧⌘Enter 在上方插入行(表头上方不插),⇧⌘⌫ 删除所在行(表头与唯一的数据行不删;光标进下一行同列,
//    删末行 → 上一行同列),⌥⇧⌘⌫ 删除所在列(唯一的列不删;光标留在同一行的相邻列),⌥⇧⌘→ / ← 在右 / 左插入列(新列无对齐标记)。
//    移动行见 milkdown-block-move(⌥↑↓ / ⌥⌘↑↓)。
//  - 复制多个单元格(CellSelection):纯文本写成 TSV(行内换行 / 制表符换成空格;粘进电子表格仍是格子),HTML 照旧。
//  - 换格后(Tab / 回车 / 方向键 / 点击)所在格在表格自身的横向滚动区里露出来(只动横向,不动纵向)。

import type { Ctx } from '@milkdown/kit/ctx';
import { parserCtx, schemaCtx } from '@milkdown/kit/core';
import { addRowWithAlignment } from '@milkdown/kit/preset/gfm';
import { DOMParser, Fragment, Slice, type Node as PmNode, type ResolvedPos, type Schema } from '@milkdown/kit/prose/model';
import { Selection, TextSelection, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import {
  CellSelection,
  TableMap,
  addColumnAfter,
  addColumnBefore,
  deleteColumn,
  deleteRow,
  handlePaste as pasteCells,
  isInTable,
  selectedRect,
  type TableRect,
} from '@milkdown/kit/prose/tables';
import type { EditorView } from '@milkdown/kit/prose/view';
import { EDITOR_CLIPBOARD_MIME } from './codemirror-clipboard';

type Dispatch = ((tr: Transaction) => void) | undefined;

const NEWLINE_RUN = /[ \t]*(?:\r\n|\r|\n)[ \t]*/g;

/** 位置所在的表格单元格(格内段落的父节点)深度;不在格内 → -1。 */
function cellDepth($pos: ResolvedPos): number {
  for (let d = $pos.depth; d > 0; d -= 1) {
    const role = $pos.node(d).type.spec.tableRole as string | undefined;
    if (role === 'cell' || role === 'header_cell') return d;
  }
  return -1;
}

/** 行内叶子(公式、行内 HTML)的值里的换行换成空格(格内一行;公式原文随之作废,按新值写)。 */
function singleLineAtom(node: PmNode): PmNode {
  const value = node.attrs.value as unknown;
  if (typeof value !== 'string' || !/[\r\n]/.test(value)) return node;
  const attrs: Record<string, unknown> = { ...node.attrs, value: value.replace(NEWLINE_RUN, ' ') };
  if ('raw' in attrs) attrs.raw = null;
  return node.type.create(attrs, node.content, node.marks);
}

/** 片段压成一段行内内容:文本块之间、文字里(及公式 / 行内 HTML 里)的换行处各一个空格;硬换行换成空格;非行内的叶子(分隔线等)丢掉。 */
export function flattenToInline(content: Fragment, schema: Schema): PmNode[] {
  // 只有行内内容的片段(单元格的 HTML 按 schema 解析所得)当作一段
  if (content.firstChild?.isInline) content = Fragment.from(schema.nodes.paragraph!.create(null, content));
  const blocks: PmNode[][] = [];
  content.descendants((node) => {
    if (!node.isTextblock) return true;
    const inline: PmNode[] = [];
    node.forEach((child) => {
      if (child.isText) {
        const text = child.text!.replace(NEWLINE_RUN, ' ');
        if (text) inline.push(schema.text(text, node.type.spec.code ? [] : child.marks));
      } else if (child.type.name === 'hardbreak') inline.push(schema.text(' '));
      else if (child.isInline) inline.push(singleLineAtom(child));
    });
    if (inline.length > 0) blocks.push(inline);
    return false;
  });
  return blocks.flatMap((inline, i) => (i === 0 ? inline : [schema.text(' '), ...inline]));
}

function containsTable(content: Fragment): boolean {
  let found = false;
  content.descendants((node) => {
    if (node.type.spec.tableRole) found = true;
    return !found;
  });
  return found;
}

/** 选区(同一格内的文字选区 / 光标)在表格单元格里 → 粘贴的内容压成一段行内内容插入(handlePaste;不归自己 → false)。 */
export function pasteIntoTableCell(ctx: Ctx, view: EditorView, event: ClipboardEvent): boolean {
  if (!view.editable) return false;
  const { selection } = view.state;
  if (!(selection instanceof TextSelection) || !selection.$from.sameParent(selection.$to)) return false;
  if (cellDepth(selection.$from) < 0) return false;
  const data = event.clipboardData;
  if (!data || data.files.length > 0) return false;
  const text = data.getData('text/plain');
  const html = data.getData('text/html');
  const schema = ctx.get(schemaCtx);
  let content: Fragment | null = null;
  let template: HTMLTemplateElement | null = null;
  // 网页 / 编辑器自身的 HTML 按 schema 解析(不用 ProseMirror 按格内上下文解析的片段:表格粘贴规则已把多段拆成多个格);
  // 纯文本(及代码编辑器复制的内容)同剪贴板插件按 Markdown 解析
  if (html && data.getData(EDITOR_CLIPBOARD_MIME) === '') {
    template = document.createElement('template');
    template.innerHTML = view.someProp('transformPastedHTML', (f) => f(html, view)) ?? html;
    content = DOMParser.fromSchema(schema).parseSlice(template.content).content;
  } else if (text) content = parseMarkdown(ctx, text);
  // 格子:HTML 里的表格;否则纯文本是 Markdown 表格源码(如从别的代码编辑器复制,随附的 HTML 只是高亮)
  const grid =
    (template && htmlTableGrid(template.content, schema)) ??
    tableGrid((template ? text && parseMarkdown(ctx, text) : content) || Fragment.empty, schema);
  if (grid) return pasteGrid(view, grid, event);
  if (!content) return false;
  let inline = flattenToInline(content, schema);
  if (inline.length === 0) {
    // 压平后为空(`---` 等):照字面插入纯文本;没有就吞掉(交给默认粘贴会在格内插入块,把表格拆开)
    const literal = text.replace(NEWLINE_RUN, ' ').trim();
    if (!literal) return true;
    inline = [schema.text(literal)];
  }
  const paragraph = schema.nodes.paragraph!.create(null, inline);
  view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(paragraph), 1, 1)).scrollIntoView());
  return true;
}

function parseMarkdown(ctx: Ctx, text: string): Fragment | null {
  const doc = ctx.get(parserCtx)(text) as unknown;
  return doc && typeof doc === 'object' ? (doc as PmNode).content : null;
}

/** 粘贴的格子:各行各格的行内内容。 */
type Grid = PmNode[][][];

/** HTML 里第一张表格的格子(按 DOM 的 tr / td·th 取:电子表格的 HTML 没有表头行,按 schema 解析会补出空表头;每格按 schema 解析后压平)。 */
function htmlTableGrid(root: DocumentFragment, schema: Schema): Grid | null {
  const table = root.querySelector('table');
  if (!table) return null;
  const parser = DOMParser.fromSchema(schema);
  const grid: Grid = [];
  for (const row of Array.from(table.rows)) {
    if (row.closest('table') !== table) continue; // 嵌套表格的行
    grid.push(Array.from(row.cells, (cell) => flattenToInline(parser.parseSlice(cell).content, schema)));
  }
  return grid.length > 0 ? grid : null;
}

/** 片段里第一张表格(Markdown 表格源码解析所得)的格子;没有表格 → null。 */
function tableGrid(content: Fragment, schema: Schema): Grid | null {
  if (!containsTable(content)) return null;
  let table: PmNode | null = null;
  content.descendants((node) => {
    if (!table && node.type.spec.tableRole === 'table') table = node;
    return !table;
  });
  const grid: Grid = [];
  (table as PmNode | null)?.forEach((row) => {
    const cells: PmNode[][] = [];
    row.forEach((cell) => cells.push(flattenToInline(cell.content, schema)));
    grid.push(cells);
  });
  return grid.length > 0 ? grid : null;
}

/**
 * 扩出来的列(第 `width` 列起)各格不带对齐:prosemirror-tables 的 growTable 补的空格(如粘到数据行时新列的表头格)用 schema 默认的
 * `alignment: 'left'`,Milkdown 又把数据行各格同步成表头的对齐 → 新列写成 `:-`(第七十四轮审计 A2)。表头格置空后同步也随之为空。
 */
function clearNewColumnAlignment(tr: Transaction, tableStart: number, width: number): void {
  const table = tr.doc.nodeAt(tableStart - 1);
  if (!table || table.type.spec.tableRole !== 'table') return;
  const map = TableMap.get(table);
  const seen = new Set<number>();
  for (let row = 0; row < map.height; row += 1) {
    for (let col = width; col < map.width; col += 1) {
      const pos = map.map[row * map.width + col]!;
      if (seen.has(pos)) continue;
      seen.add(pos);
      const cell = table.nodeAt(pos);
      // 跨进原有列的合并格不动(GFM 表格没有合并格,防御)
      if (!cell || cell.attrs.alignment == null || map.findCell(pos).left < width) continue;
      tr.setNodeMarkup(tableStart + pos, undefined, { ...cell.attrs, alignment: null });
    }
  }
}

/**
 * 格子从所在格起按格粘贴(prosemirror-tables 的 handlePaste / insertCells:覆盖,超出原表的行列扩出来)。落在表头行的格用表头格类型
 *(表头行只能放表头格);每格沿用所在列的对齐(新列无对齐)。粘完光标在最后一格末尾。
 */
function pasteGrid(view: EditorView, grid: Grid, event: ClipboardEvent): boolean {
  const { schema } = view.state;
  const rect = selectedRect(view.state);
  const { map, table } = rect;
  const width = Math.max(1, ...grid.map((cells) => cells.length));
  const alignment = (col: number): unknown => {
    if (col >= map.width) return null;
    return table.nodeAt(map.map[col]!)?.attrs.alignment ?? null;
  };
  const types = schema.nodes;
  const rows = grid.map((cells, i) => {
    const cellType = rect.top + i === 0 ? types.table_header! : types.table_cell!;
    const filled = Array.from({ length: width }, (_, j) =>
      cellType.create({ alignment: alignment(rect.left + j) }, types.paragraph!.create(null, cells[j] ?? [])),
    );
    return types.table_row!.create(null, filled);
  });
  const slice = new Slice(Fragment.from(types.table!.create(null, rows)), 0, 0);
  // insertCells 粘完选中粘贴的格子(CellSelection):接着打字会清掉其余格子 → 光标收到最后一格末尾(同普通粘贴光标在插入内容之后)
  const dispatch = (tr: Transaction): void => {
    clearNewColumnAlignment(tr, rect.tableStart, map.width);
    const sel = tr.selection;
    if (sel instanceof CellSelection) {
      const end = sel.$headCell.pos + sel.$headCell.nodeAfter!.nodeSize - 1;
      tr.setSelection(Selection.near(tr.doc.resolve(end), -1));
    }
    view.dispatch(tr.scrollIntoView());
  };
  pasteCells({ state: view.state, dispatch } as EditorView, event, slice);
  return true;
}

/** 复制多个单元格的纯文本:TSV(一行一行,格间制表符;格内换行 / 制表符换成空格)。不是格选区 → null。 */
export function cellSelectionText(selection: Selection): string | null {
  if (!(selection instanceof CellSelection)) return null;
  const $anchor = selection.$anchorCell;
  const table = $anchor.node(-1);
  const start = $anchor.start(-1);
  const map = TableMap.get(table);
  const rect = map.rectBetween($anchor.pos - start, selection.$headCell.pos - start);
  const lines: string[] = [];
  for (let row = rect.top; row < rect.bottom; row += 1) {
    const cells: string[] = [];
    for (let col = rect.left; col < rect.right; col += 1) {
      const cell = table.nodeAt(map.map[row * map.width + col]!);
      cells.push(cell ? cell.textBetween(0, cell.content.size, ' ', ' ').replace(/[\t\r\n]+/g, ' ') : '');
    }
    lines.push(cells.join('\t'));
  }
  return lines.join('\n');
}

/** 光标收到表格第 `row` 行第 `col` 列的格末。 */
function caretToCell(tr: Transaction, tableStart: number, row: number, col: number): Transaction {
  const table = tr.doc.nodeAt(tableStart - 1)!;
  const map = TableMap.get(table);
  const pos = tableStart + map.map[row * map.width + Math.min(col, map.width - 1)]!;
  const cell = tr.doc.nodeAt(pos)!;
  return tr.setSelection(Selection.near(tr.doc.resolve(pos + cell.nodeSize - 2), -1));
}

function textRect(state: EditorState): TableRect | null {
  if (!(state.selection instanceof TextSelection) || !isInTable(state)) return null;
  return selectedRect(state);
}

/** 回车:下一行同一列;末行 → 加一行(对齐随表头列)后进入同一列。 */
export function tableEnter(ctx: Ctx, state: EditorState, dispatch: Dispatch): boolean {
  const rect = textRect(state);
  if (!rect) return false;
  if (!dispatch) return true;
  let tr = state.tr;
  if (rect.bottom >= rect.map.height) tr = addRowWithAlignment(ctx, tr, rect, rect.bottom);
  dispatch(caretToCell(tr, rect.tableStart, rect.bottom, rect.left).scrollIntoView());
  return true;
}

/** ⌥⌘Enter / ⌥⇧⌘Enter:在所在行下方 / 上方插入一行并进入同一列(表头上方不插)。 */
export function tableInsertRow(ctx: Ctx, below: boolean) {
  return (state: EditorState, dispatch: Dispatch): boolean => {
    const rect = textRect(state);
    if (!rect) return false;
    const at = below ? rect.bottom : rect.top;
    if (at === 0) return true;
    if (dispatch) dispatch(caretToCell(addRowWithAlignment(ctx, state.tr, rect, at), rect.tableStart, at, rect.left).scrollIntoView());
    return true;
  };
}

/**
 * ⇧⌘⌫:删除所在行(表头、唯一的数据行不删 —— Milkdown 的表格须有表头且至少一行数据;Typora 同样不删到只剩表头)。
 * 光标进顶上来的下一行同一列;删的是末行 → 上一行同一列(不用删除后映射的位置:删末行时它落到表格后面)。
 */
export function tableDeleteRow(state: EditorState, dispatch: Dispatch): boolean {
  const rect = textRect(state);
  if (!rect) return false;
  if (rect.top === 0 || rect.map.height <= 2) return true;
  if (!dispatch) return true;
  const row = rect.top < rect.map.height - 1 ? rect.top : rect.top - 1;
  deleteRow(state, (tr) => dispatch(caretToCell(tr, rect.tableStart, row, rect.left).scrollIntoView()));
  return true;
}

/** ⌥⇧⌘⌫:删除所在列(唯一的列不删)。光标留在同一行:补上来的右侧列;删的是最后一列 → 左侧列。 */
export function tableDeleteColumn(state: EditorState, dispatch: Dispatch): boolean {
  const rect = textRect(state);
  if (!rect) return false;
  if (rect.map.width <= 1) return true;
  if (!dispatch) return true;
  const col = rect.left < rect.map.width - 1 ? rect.left : rect.left - 1;
  deleteColumn(state, (tr) => dispatch(caretToCell(tr, rect.tableStart, rect.top, col).scrollIntoView()));
  return true;
}

/** ⌥⇧⌘→ / ←:在右 / 左插入一列(新列不带对齐标记,写成 `---`)。 */
export function tableInsertColumn(after: boolean) {
  return (state: EditorState, dispatch: Dispatch): boolean => {
    const rect = textRect(state);
    if (!rect) return false;
    if (!dispatch) return true;
    const col = after ? rect.right : rect.left;
    const add = after ? addColumnAfter : addColumnBefore;
    add(state, (tr) => {
      const table = tr.doc.nodeAt(rect.tableStart - 1)!;
      const map = TableMap.get(table);
      for (let row = 0; row < map.height; row += 1) {
        const pos = rect.tableStart + map.map[row * map.width + col]!;
        const cell = tr.doc.nodeAt(pos);
        if (cell) tr.setNodeMarkup(pos, undefined, { ...cell.attrs, alignment: null });
      }
      dispatch(caretToCell(tr, rect.tableStart, rect.top, col).scrollIntoView());
    });
    return true;
  };
}

/** 所在单元格(光标 / 文字选区的头)在文档里的位置;不在格内 → null。 */
function headCellPos(state: EditorState): number | null {
  const { $head } = state.selection;
  const d = cellDepth($head);
  return d < 0 ? null : $head.before(d);
}

/**
 * 所在格移进表格横向滚动区的可视范围(只动横向;格比可视区宽时让左缘对齐)。表格不横向溢出 / 拿不到 DOM → 不动。
 */
export function revealCell(view: EditorView, cellPos: number): void {
  const cell = view.nodeDOM(cellPos);
  if (!(cell instanceof HTMLElement)) return;
  const wrapper = cell.closest<HTMLElement>('.table-wrapper');
  if (!wrapper || wrapper.scrollWidth <= wrapper.clientWidth) return;
  const box = wrapper.getBoundingClientRect();
  const rect = cell.getBoundingClientRect();
  if (rect.left < box.left) wrapper.scrollLeft -= box.left - rect.left;
  else if (rect.right > box.right) wrapper.scrollLeft += Math.min(rect.right - box.right, rect.left - box.left);
}

/** 插件视图:选区换到另一个单元格后让它露出来。 */
export function createCellReveal(): { update(view: EditorView, prev: EditorState): void } {
  return {
    update(view, prev) {
      if (prev.selection.eq(view.state.selection)) return;
      const pos = headCellPos(view.state);
      if (pos === null || (prev.doc === view.state.doc && headCellPos(prev) === pos)) return;
      revealCell(view, pos);
    },
  };
}
