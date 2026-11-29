// Markdown 编辑模式(Milkdown)的表格编辑(BDD: src/__tests__/milkdown-table-editing/):
//  - 格内粘贴:GFM 单元格只能是一行行内内容(格内容 schema 只有一个段落;文字里的换行写出来就把这一行拆断)。粘贴的多行纯文本 /
//    列表 / 多段 HTML 压成一段行内内容(段与段、换行处各换成一个空格,块结构扁平化,标记保留)再插入 —— 此前多行纯文本在编辑器里
//    看着正常、保存时换行写进表格行(重开后拆行错位),列表当场拆成两张表,多段 HTML 多出列。粘贴内容里有表格(从表格 / 电子表格复制的
//    格子)仍交给 prosemirror-tables 按格子粘贴。
//  - 回车:到下一行同一列(电子表格 / Notion / Typora 同);末行 → 表格末尾加一行(对齐随表头列)并进入同一列。⌘Enter 仍是跳出
//    表格(上游 ExitTable),⇧Enter 照旧(格内硬换行)。
//  - 行列快捷键(Typora 的 ⌘Enter 插入行与「⌘Enter 跳出表格」冲突,插入行改用 ⌥⌘Enter;⇧⌘⌫ 删除行同 Typora):
//    ⌥⌘Enter 在下方插入行、⌥⇧⌘Enter 在上方插入行(表头上方不插),⇧⌘⌫ 删除所在行(表头与唯一的数据行不删),⌥⇧⌘⌫ 删除所在列
//   (唯一的列不删),⌥⇧⌘→ / ← 在右 / 左插入列(新列无对齐标记)。移动行见 milkdown-block-move(⌥↑↓ / ⌥⌘↑↓)。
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

/** 片段压成一段行内内容:文本块之间、文字里的换行处各一个空格;硬换行换成空格;非行内的叶子(分隔线等)丢掉。 */
export function flattenToInline(content: Fragment, schema: Schema): PmNode[] {
  const blocks: PmNode[][] = [];
  content.descendants((node) => {
    if (!node.isTextblock) return true;
    const inline: PmNode[] = [];
    node.forEach((child) => {
      if (child.isText) {
        const text = child.text!.replace(NEWLINE_RUN, ' ');
        if (text) inline.push(schema.text(text, node.type.spec.code ? [] : child.marks));
      } else if (child.type.name === 'hardbreak') inline.push(schema.text(' '));
      else if (child.isInline) inline.push(child);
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
  // 网页 / 编辑器自身的 HTML 按 schema 解析(不用 ProseMirror 按格内上下文解析的片段:表格粘贴规则已把多段拆成多个格);
  // 纯文本(及代码编辑器复制的内容)同剪贴板插件按 Markdown 解析
  if (html && data.getData(EDITOR_CLIPBOARD_MIME) === '') {
    const template = document.createElement('template');
    template.innerHTML = view.someProp('transformPastedHTML', (f) => f(html, view)) ?? html;
    content = DOMParser.fromSchema(schema).parseSlice(template.content).content;
  } else if (text) {
    const doc = ctx.get(parserCtx)(text) as unknown;
    if (doc && typeof doc === 'object') content = (doc as PmNode).content;
  }
  if (!content || containsTable(content)) return false;
  const inline = flattenToInline(content, schema);
  if (inline.length === 0) return false;
  const paragraph = schema.nodes.paragraph!.create(null, inline);
  view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(paragraph), 1, 1)).scrollIntoView());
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

/** ⇧⌘⌫:删除所在行(表头、唯一的数据行不删 —— GFM 表格须有表头且至少一行数据)。 */
export function tableDeleteRow(state: EditorState, dispatch: Dispatch): boolean {
  const rect = textRect(state);
  if (!rect) return false;
  if (rect.top === 0 || rect.map.height <= 2) return true;
  return deleteRow(state, dispatch) || true;
}

/** ⌥⇧⌘⌫:删除所在列(唯一的列不删)。 */
export function tableDeleteColumn(state: EditorState, dispatch: Dispatch): boolean {
  const rect = textRect(state);
  if (!rect) return false;
  if (rect.map.width <= 1) return true;
  return deleteColumn(state, dispatch) || true;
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
