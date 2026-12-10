// ↓ / ↑ / PageDown / PageUp(及 mac ⌃N / ⌃P / ⌃V / ⌃↓ / ⌃↑)有选区、不扩选时:从选区终点(向下)/ 起点(向上)照常移动一行 / 一页
//(VSCode MoveOperations.moveDown / moveUp:hasSelection && !inSelectionMode 时以 selection.end / start 为基准移 linesCount 行;
// CursorPageDown / CursorPageUp 走同一路径,linesCount = 页高)。CodeMirror 的 cursorByLine / cursorByPage 对非空选区只收成光标
//(rangeEnd)不移动:选中后按 ↓ 仍在原行、PageDown 要按两次。←/→ 有选区时只收起不移动,VSCode 与 CodeMirror 相同,不改。
// 多光标逐个处理(空光标照常移动,保留 goal column);收到选区头部那一端时沿用其 goal column(⇧↓ 选出的选区再按 ↓ 列不漂移)。
// Shift 扩选版本(selectLineDown 等)不变。
// Ported from codemirror/commands (MIT, © Marijn Haverbeke and others; see LICENSE-3RD-PARTY.md):src/commands.ts 的
// cursorByLine / pageInfo / cursorByPage(非空选区先收到终点 / 起点再照常移动)。
// BDD: src/__tests__/editor-text-commands/

import { EditorSelection, type SelectionRange } from '@codemirror/state';
import { EditorView, type Command, type KeyBinding } from '@codemirror/view';
import { cursorLineDown, cursorLineUp, cursorPageDown, cursorPageUp } from '@codemirror/commands';

/**
 * 非空选区收到移动方向那一端(向下 to、向上 from)的光标;收到头部时保留 goal column。
 * 自动换行下端点正好在折行点时,保留它属于哪一视觉行(VSCode 在视图坐标里移动):头部用自己的 assoc(⇧End 的 -1 = 上一视觉行行尾),
 * anchor 一端按位置推断 —— 终点属于上一视觉行行尾(-1)、起点属于下一视觉行行首(1),与 CodeMirror moveVertically 对非空选区的取法
 * 相同。assoc 置 0 会被 moveVertically 按方向猜成另一视觉行,多移一行。
 * goal column 只取 > 1 的:CodeMirror 鼠标拖选(basicMouseSelection,至 6.44.2 仍是)把 assoc 误传成 goalColumn
 *(`EditorSelection.range(from, to, range.assoc)`),拖选出的选区 goal 是 -1 / 0 / 1 px,沿用会让 ↓ 落到下一行行首、折行点上原地不动;
 * 真实 goal 为 0 / 1 px 时与按端点坐标重算的结果相同。
 */
function moveStart(range: SelectionRange, forward: boolean): SelectionRange {
  if (range.empty) return range;
  const pos = forward ? range.to : range.from;
  const isHead = pos === range.head;
  const goal = isHead && range.goalColumn !== undefined && range.goalColumn > 1 ? range.goalColumn : undefined;
  return EditorSelection.cursor(pos, isHead ? range.assoc : forward ? -1 : 1, undefined, goal);
}

function moveSel(view: EditorView, how: (range: SelectionRange) => SelectionRange): boolean {
  const { state } = view;
  const selection = EditorSelection.create(state.selection.ranges.map(how), state.selection.mainIndex);
  if (selection.eq(state.selection, true)) return false;
  view.dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select' }));
  return true;
}

function cursorByLine(view: EditorView, forward: boolean): boolean {
  return moveSel(view, (range) => {
    const start = moveStart(range, forward);
    const moved = view.moveVertically(start, forward);
    return moved.head !== start.head ? moved : view.moveToLineBoundary(start, forward);
  });
}

function pageInfo(view: EditorView): { marginTop: number; selfScroll: boolean; marginBottom: number; height: number } {
  const selfScroll = view.scrollDOM.clientHeight < view.scrollDOM.scrollHeight - 2;
  let marginTop = 0;
  let marginBottom = 0;
  let height: number;
  if (selfScroll) {
    for (const source of view.state.facet(EditorView.scrollMargins)) {
      const margins = source(view);
      if (margins?.top) marginTop = Math.max(margins.top, marginTop);
      if (margins?.bottom) marginBottom = Math.max(margins.bottom, marginBottom);
    }
    height = view.scrollDOM.clientHeight - marginTop - marginBottom;
  } else {
    height = (view.dom.ownerDocument.defaultView ?? window).innerHeight;
  }
  return { marginTop, marginBottom, selfScroll, height: Math.max(view.defaultLineHeight, height - 5) };
}

function cursorByPage(view: EditorView, forward: boolean): boolean {
  const page = pageInfo(view);
  const { state } = view;
  const starts = state.selection.ranges.map((r) => moveStart(r, forward));
  const selection = EditorSelection.create(
    starts.map((r) => view.moveVertically(r, forward, page.height)),
    state.selection.mainIndex,
  );
  if (selection.eq(state.selection)) return false;
  let effect;
  if (page.selfScroll) {
    // 光标在视口内 → 翻页后保持它在屏幕上的位置(按移动起点量)
    const startPos = view.coordsAtPos(starts[state.selection.mainIndex]!.head);
    const scrollRect = view.scrollDOM.getBoundingClientRect();
    const scrollTop = scrollRect.top + page.marginTop;
    const scrollBottom = scrollRect.bottom - page.marginBottom;
    if (startPos && startPos.top > scrollTop && startPos.bottom < scrollBottom)
      effect = EditorView.scrollIntoView(selection.main.head, { y: 'start', yMargin: startPos.top - scrollTop });
  }
  view.dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select' }), { effects: effect });
  return true;
}

export const cursorLineDownFromSelection: Command = (view) => cursorByLine(view, true);
export const cursorLineUpFromSelection: Command = (view) => cursorByLine(view, false);
export const cursorPageDownFromSelection: Command = (view) => cursorByPage(view, true);
export const cursorPageUpFromSelection: Command = (view) => cursorByPage(view, false);

const REPLACEMENTS = new Map<Command, Command>([
  [cursorLineDown, cursorLineDownFromSelection],
  [cursorLineUp, cursorLineUpFromSelection],
  [cursorPageDown, cursorPageDownFromSelection],
  [cursorPageUp, cursorPageUpFromSelection],
]);

/** 键表里 CodeMirror 的 cursorLine* / cursorPage*(不扩选的 run)换成上面的版本,shift 扩选不变(纯函数)。 */
export function withVscodeVerticalMove(bindings: readonly KeyBinding[]): KeyBinding[] {
  return bindings.map((b) => {
    const run = b.run && REPLACEMENTS.get(b.run);
    return run ? { ...b, run } : b;
  });
}
