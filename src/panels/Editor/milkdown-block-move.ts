// Markdown 编辑模式(Milkdown)的块移动与任务勾选键(BDD: src/__tests__/milkdown-list-keys/):
//  - ⌥↑ / ⌥↓:把光标(选区)所在的「单位」与上 / 下一个同级兄弟对调 —— 对应源码模式(CodeMirror)⌥↑ / ⌥↓ 移动行:
//    表格里是所在行(表头不动,数据行不移进表头),列表里是所在列表项(在同一列表内,带着子列表),其余是所在块(文档顶层或引用里的
//    段落 / 标题 / 代码块 / 整个列表……)。选区跨同级的多个单位 → 一起移动。到头不动。一步事务,撤销一次还原;光标跟着走。
//    表格里另有 ⌥⌘↑ / ⌥⌘↓(同一移动,只在表格里生效)。
//  - ⌘Enter(Windows / Linux:Ctrl+Enter)在任务列表项里:切换勾选(Notion 同键)。表格里 ⌘Enter 是跳出表格,不受影响。

import { Fragment, type Node as PmNode, type ResolvedPos } from '@milkdown/kit/prose/model';
import { NodeSelection, TextSelection, type EditorState, type Transaction } from '@milkdown/kit/prose/state';

type Dispatch = ((tr: Transaction) => void) | undefined;

const ROWS = new Set(['table_row', 'table_header_row']);
const CONTAINERS = new Set(['doc', 'blockquote']);

/** 从内向外第一个可移动单位的深度:表格行 / 列表项 / 文档顶层或引用里的块。 */
function unitDepth($pos: ResolvedPos, rowsOnly: boolean): number {
  for (let d = $pos.depth; d > 0; d -= 1) {
    const name = $pos.node(d).type.name;
    if (ROWS.has(name)) return d;
    if (rowsOnly) continue;
    if (name === 'list_item' || CONTAINERS.has($pos.node(d - 1).type.name)) return d;
  }
  return -1;
}

/** ⌥↑ / ⌥↓(dir = -1 / 1)。rowsOnly:只移动表格行(⌥⌘↑ / ⌥⌘↓)。 */
export function moveBlock(dir: -1 | 1, rowsOnly = false) {
  return (state: EditorState, dispatch: Dispatch): boolean => {
    const sel = state.selection;
    if (!(sel instanceof TextSelection) && !(sel instanceof NodeSelection)) return false;
    const { $from, $to } = sel;
    const d = unitDepth($from, rowsOnly);
    if (d < 0) return false;
    const parentStart = $from.start(d - 1);
    if ($to.depth < d || $to.start(d - 1) !== parentStart) return true; // 选区跨出同一容器:不动
    const parent = $from.node(d - 1);
    const first = $from.index(d - 1);
    const last = $to.index(d - 1);
    const unit = parent.child(first);
    const sibIndex = dir < 0 ? first - 1 : last + 1;
    if (sibIndex < 0 || sibIndex >= parent.childCount) return true;
    const sibling = parent.child(sibIndex);
    // 表格:表头不动,数据行不移进表头
    if (ROWS.has(unit.type.name) && (sibling.type !== unit.type || unit.type.name === 'table_header_row')) return true;
    if (!dispatch) return true;
    const offsetOf = (index: number): number => {
      let pos = parentStart;
      for (let i = 0; i < index; i += 1) pos += parent.child(i).nodeSize;
      return pos;
    };
    const moved: PmNode[] = [];
    for (let i = first; i <= last; i += 1) moved.push(parent.child(i));
    const from = offsetOf(Math.min(first, sibIndex));
    const to = offsetOf(Math.max(last, sibIndex) + 1);
    const delta = dir < 0 ? -sibling.nodeSize : sibling.nodeSize;
    const tr = state.tr.replaceWith(from, to, Fragment.fromArray(dir < 0 ? [...moved, sibling] : [sibling, ...moved]));
    tr.setSelection(
      sel instanceof NodeSelection
        ? NodeSelection.create(tr.doc, sel.from + delta)
        : TextSelection.create(tr.doc, sel.anchor + delta, sel.head + delta),
    );
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/** ⌘Enter 在任务列表项里:切换勾选。最近的列表项不是任务项 → false。 */
export function toggleTaskItem(state: EditorState, dispatch: Dispatch): boolean {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d -= 1) {
    const node = $from.node(d);
    if (node.type.name !== 'list_item') continue;
    if (node.attrs.checked == null) return false;
    dispatch?.(state.tr.setNodeMarkup($from.before(d), undefined, { ...node.attrs, checked: !node.attrs.checked }));
    return true;
  }
  return false;
}
