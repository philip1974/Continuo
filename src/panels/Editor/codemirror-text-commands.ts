// 文本编辑命令(editor-text-commands 的命令 id)→ CodeMirror 命令。引擎 chunk:CodeEditor 创建视图时调用 codeEditorTextCommands(),
// 登记实现并给 .cm-editor 打上 CodeEditor 标记(editorTextFocus 据此认出代码编辑器,Milkdown 代码块里的 CodeMirror 没有);
// 冲突比较两侧、搜索编辑器结果用 textCommandTarget()(同样的标记与命令状态,不带 Markdown 源码标记)。
// ROUTED_KEYMAP_COMMANDS 是 basicSetup 键表里改由注册表分发的 CodeMirror 命令(codemirror-basic-setup 去掉它们的键)。
// BDD: src/__tests__/editor-text-commands/

import { EditorView, keymap, ViewPlugin, type Command, type Decoration } from '@codemirror/view';
import {
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  type Extension,
  type RangeSet,
  type SelectionRange,
  type Text,
  type Transaction,
} from '@codemirror/state';
import {
  addCursorAbove,
  addCursorBelow,
  copyLineDown,
  copyLineUp,
  cursorLineBoundaryForward,
  cursorLineEnd,
  cursorMatchingBracket,
  deleteLine,
  indentLess,
  indentMore,
  insertBlankLine,
  moveLineDown,
  moveLineUp,
  redoSelection,
  selectLine,
  selectLineBoundaryForward,
  selectLineEnd,
  selectParentSyntax,
  toggleBlockComment,
  toggleComment,
  undoSelection,
} from '@codemirror/commands';
import { toggleBlockCommentAtCursor, toggleLineComment } from './codemirror-comment-commands';
import {
  codeFolding,
  foldable,
  foldAll,
  foldCode,
  foldEffect,
  foldedRanges,
  foldState,
  forceParsing,
  getIndentation,
  IndentContext,
  indentString,
  language,
  unfoldAll,
  unfoldCode,
  unfoldEffect,
  syntaxTree,
  syntaxTreeAvailable,
} from '@codemirror/language';
import { indentLines, outdentLines } from './codemirror-shift-command';
import { copyLinesDown, copyLinesUp, deleteLines, moveLinesDown, moveLinesUp } from './codemirror-line-operations';
import { languageIdentity } from './codemirror-long-line';
import { nonCodeRanges } from './codemirror-non-code';
import { languageCloseBracketsAt, ownCloseBrackets } from './codemirror-language-config';
import { cursorRedo, cursorUndo, cursorUndoStacks, sameCursorPositions } from './codemirror-cursor-undo';
import {
  findNext,
  findPrevious,
  openSearchPanel,
  selectNextOccurrence,
  selectSelectionMatches,
} from '@codemirror/search';
import { findNextMatch, findPreviousMatch, openFindPanel, openReplacePanel } from './codemirror-find';
import { addSelectionToNextFindMatch, selectHighlights } from './codemirror-occurrence-commands';
import { MERGE_CONFLICT_RUNNERS } from './codemirror-merge-conflict';
import { MARKDOWN_SOURCE_ATTR, TEXT_EDITOR_ATTR } from '@/lib/editor-text-focus';
import { registerTextCommandRunner } from './editor-text-commands';
import { indexAtVisibleColumn, visibleColumnAt } from './visible-columns';
import { selectionRestoredByHistory } from './codemirror-undo-stops';
import { expandEmmetAbbreviation } from './codemirror-emmet';
import {
  expandSelection,
  formatDocument,
  languageCommandsExtension,
  nextDiagnosticCommand,
  nextProblem,
  quickFix,
  renameSymbol,
  revealDefinition,
  shrinkSelection,
  startCompletionCommand,
} from './codemirror-language-commands';

/**
 * 在每个光标所在行的上方插入一行,光标落到新行(VSCode cursorTypeEditOperations.lineInsertBefore;CodeMirror 无对应命令):
 * 第 1 行 → 在行首插入一个空行;其余行 → 等于在上一行行尾回车,新行缩进按语言规则算(同 CodeMirror 回车的 getIndentation,
 * 算不出时沿用上一行缩进)—— 不是沿用光标所在行的缩进(`}` 行上方应缩进到块内)。
 * 多个光标同在第 1 行:各插一个空行、各占一行(VSCode ReplaceCommandWithoutChangingPosition 各取自己那次插入的起点)——
 * changeByRange 把它们都映射到 0 并成一个,所以事后把这几个光标逐行摆开。
 */
export const insertLineBefore: Command = (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  const spec = state.changeByRange((range) => {
    const line = state.doc.lineAt(range.head);
    if (line.number === 1) {
      return { changes: { from: 0, insert: state.lineBreak }, range: EditorSelection.cursor(0) };
    }
    const prev = state.doc.line(line.number - 1);
    const cx = new IndentContext(state, { simulateBreak: prev.to, simulateDoubleBreak: false });
    const computed = getIndentation(cx, prev.to);
    const indent = computed === null ? /^[ \t]*/.exec(prev.text)![0] : indentString(state, computed);
    return {
      changes: { from: prev.to, insert: state.lineBreak + indent },
      range: EditorSelection.cursor(prev.to + state.lineBreak.length + indent.length),
    };
  });
  const onFirstLine = state.selection.ranges.filter((r) => state.doc.lineAt(r.head).number === 1).length;
  const rest = spec.selection.ranges.filter((r) => r.head > 0);
  const selection =
    onFirstLine > 1
      ? EditorSelection.create(
          [...Array.from({ length: onFirstLine }, (_, k) => EditorSelection.cursor(k * state.lineBreak.length)), ...rest],
          Math.min(state.selection.mainIndex, onFirstLine + rest.length - 1),
        )
      : spec.selection;
  view.dispatch(
    state.update(
      { changes: spec.changes, selection },
      // 不记作 input:那是回车(codemirror-undo-stops 按输入合并),插入行是其它编辑(VSCode 前后 pushUndoStop)
      { scrollIntoView: true, userEvent: 'input.insertline' },
    ),
  );
  return true;
};

/**
 * 在每个光标所在行的下方插入一行,光标落到新行(VSCode cursorTypeEditOperations.lineInsertAfter:在选区光标端(positionLineNumber,
 * 反向选区即起点所在行)那一行的行尾回车,不删任何内容;新行缩进按语言规则算,算不出时沿用该行缩进)。CodeMirror 的 insertBlankLine
 * 改到选区末行行尾回车,却按选区首行判断「光标前全是空白」把起点提到首行行首,替换掉中间整段正文。
 * Ported from microsoft/vscode src/vs/editor/common/cursor/cursorTypeEditOperations.ts(lineInsertAfter),MIT License,
 * © Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
export const insertLineAfter: Command = (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  view.dispatch(
    state.update(
      state.changeByRange((range) => {
        const line = state.doc.lineAt(range.head);
        const cx = new IndentContext(state, { simulateBreak: line.to, simulateDoubleBreak: false });
        const computed = getIndentation(cx, line.to);
        const indent = computed === null ? /^[ \t]*/.exec(line.text)![0] : indentString(state, computed);
        return {
          changes: { from: line.to, insert: state.lineBreak + indent },
          range: EditorSelection.cursor(line.to + state.lineBreak.length + indent.length),
        };
      }),
      { scrollIntoView: true, userEvent: 'input.insertline' },
    ),
  );
  return true;
};


/**
 * 转到括号(⇧⌘\;VSCode BracketMatchingController.jumpToBracket):每个选区取起点 ——
 * 贴着一对括号(紧挨着左侧或右侧;两边都是括号时取右边那个)→ 跳到另一个括号的**起点**(`f|(a, b)` → `f(a, b|)`,
 * `f(a, b|)` → `f|(a`;`(|)` 贴着右括号 → 左括号起点);不贴着括号 → 包住它的最内层括号对的右括号起点(`{ x|; }` → `{ x; |}`);
 * 也没有 → 其后第一个括号的起点;都没有 → 收成起点处的光标。CodeMirror 的 cursorMatchingBracket 只认贴着的括号且落在括号另一侧。
 * Ported from microsoft/vscode src/vs/editor/contrib/bracketMatching/browser/bracketMatching.ts(jumpToBracket)、
 * src/vs/editor/common/model/bracketPairsTextModelPart/bracketPairsImpl.ts(matchBracket / findEnclosingBrackets / findNextBracket),
 * MIT License,© Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
export const jumpToBracket: Command = (view) => {
  const { state } = view;
  const targets = bracketJumpTargets(state, state.selection.ranges.map((r) => r.from));
  const ranges = state.selection.ranges.map((r, i) => EditorSelection.cursor(targets[i] ?? r.from));
  view.dispatch({
    selection: EditorSelection.create(ranges, state.selection.mainIndex),
    scrollIntoView: true,
    userEvent: 'select',
  });
  return true;
};

/** 向前找外层括号 / 向后找下一个括号的扫描上限(字符数;VSCode 这两步有时间上限)。 */
const BRACKET_SCAN_LIMIT = 100_000;
const OPEN_BRACKETS = '([{';
const CLOSE_BRACKETS = ')]}';

/** [from, to) 里不在非代码区间(字符串 / 注释 / 正则等,见 codemirror-non-code)中的括号:位置与字符(升序)。 */
function codeBrackets(state: EditorState, from: number, to: number): { at: number[]; ch: string[] } {
  const skip = nonCodeRanges(state, from, to);
  const all = ownCloseBrackets(state) === ')]}';
  const at: number[] = [];
  const ch: string[] = [];
  let r = 0;
  let p = from;
  for (const iter = state.doc.iterRange(from, to); !iter.next().done; ) {
    const text = iter.value;
    for (let i = 0; i < text.length; i++, p++) {
      const c = text[i]!;
      if (c !== '(' && c !== ')' && c !== '[' && c !== ']' && c !== '{' && c !== '}') continue;
      while (r < skip.length && skip[r + 1]! <= p) r += 2;
      if (r < skip.length && skip[r]! <= p) continue;
      // 语言 brackets 里没有的括号(HTML 正文的 `[]`、JSON 的 `()`)不算(VSCode 括号对按语言配置)
      if (!all && !languageCloseBracketsAt(state, p).includes(CLOSE_BRACKETS[Math.max(OPEN_BRACKETS.indexOf(c), CLOSE_BRACKETS.indexOf(c))]!)) {
        continue;
      }
      at.push(p);
      ch.push(c);
    }
  }
  return { at, ch };
}

/** 一个扫描窗口里配上对的括号(左括号起点含插值 `${` 的 `$`、左括号末端、右括号起点)与全部括号的起点(升序)。 */
interface BracketPairs {
  readonly pairs: readonly (readonly [open: number, openEnd: number, close: number])[];
  readonly starts: readonly number[];
}

/**
 * [from, to) 里的代码括号用栈配对:右括号配栈里最近的同类左括号,其上没配上的左括号作废;找不到同类左括号的右括号不配对。
 */
function bracketPairsIn(state: EditorState, from: number, to: number): BracketPairs {
  const { at, ch } = codeBrackets(state, from, to);
  const stack: number[] = []; // 未配对左括号在 at 里的下标
  const openCount = [0, 0, 0];
  const pairs: [number, number, number][] = [];
  for (let i = 0; i < at.length; i++) {
    const kind = CLOSE_BRACKETS.indexOf(ch[i]!);
    if (kind < 0) {
      stack.push(i);
      openCount[OPEN_BRACKETS.indexOf(ch[i]!)]!++;
      continue;
    }
    if (openCount[kind] === 0) continue;
    let j: number;
    do {
      j = stack.pop()!;
      openCount[OPEN_BRACKETS.indexOf(ch[j]!)]!--;
    } while (ch[j] !== OPEN_BRACKETS[kind]);
    // 模板字符串插值的 `${` 是一个两字符括号(VSCode JS / TS brackets ["${", "}"]):起点在 `$`
    pairs.push([interpolationStart(state, at[j]!), at[j]! + 1, at[i]!]);
  }
  return { pairs, starts: at.map((p) => interpolationStart(state, p)) };
}

/**
 * 各位置转到括号的落点:前后各 BRACKET_SCAN_LIMIT 字符的窗口相互重叠的位置归成一簇,每簇在窗口并集里扫一次括号并配对
 *(见 bracketPairsIn)再一遍扫过 —— 多光标与光标数 × 文档长度无关,相距很远的光标也不连带扫中间的整段(VSCode 走括号对树,
 * 各光标只看附近)。
 */
function bracketJumpTargets(state: EditorState, positions: readonly number[]): (number | null)[] {
  const out: (number | null)[] = positions.map(() => null);
  const order = positions.map((_, i) => i).sort((x, y) => positions[x]! - positions[y]!);
  for (let k = 0; k < order.length; ) {
    let end = k + 1;
    while (end < order.length && positions[order[end]!]! - positions[order[end - 1]!]! <= 2 * BRACKET_SCAN_LIMIT) end++;
    bracketJumpCluster(state, positions, order.slice(k, end), out);
    k = end;
  }
  return out;
}

/** 一簇位置(order:按位置升序的下标)的落点写进 out。 */
function bracketJumpCluster(
  state: EditorState,
  positions: readonly number[],
  order: readonly number[],
  out: (number | null)[],
): void {
  const { doc } = state;
  const from = Math.max(0, positions[order[0]!]! - BRACKET_SCAN_LIMIT);
  const to = Math.min(doc.length, positions[order[order.length - 1]!]! + BRACKET_SCAN_LIMIT);
  const { pairs, starts } = bracketPairsIn(state, from, to);
  // 贴着的括号:左括号范围 [o, oEnd](含插值 `${` 的 `$`)、右括号范围 [c, c + 1] 包住 pos
  const openAt = new Map<number, readonly [number, number]>(); // o → [oEnd, c]
  const closeAt = new Map<number, number>(); // c → o
  for (const [o, oEnd, c] of pairs) {
    openAt.set(o, [oEnd, c]);
    closeAt.set(c, o);
  }
  // 包住 pos 的最内层括号对(o < pos ≤ c,左括号最靠后的):配对结果互相嵌套,按左括号升序入栈、右括号在 pos 前的出栈,栈顶即是
  const byOpen = [...pairs].sort((x, y) => x[0] - y[0]);
  const stack: (readonly [number, number, number])[] = [];
  let next = 0;
  let after = 0;
  for (const i of order) {
    const pos = positions[i]!;
    let touchingStart = -1;
    let touchingAt = -1;
    // 起点最大的优先(VSCode matchBracket 的 findLastMaxBy);落在另一个括号的起点
    for (let start = pos; start >= pos - 2; start--) {
      const open = openAt.get(start);
      if (open && pos <= open[0] && start > touchingStart) {
        touchingStart = start;
        touchingAt = open[1];
      }
      if (start >= pos - 1) {
        const o = closeAt.get(start);
        if (o !== undefined && start > touchingStart) {
          touchingStart = start;
          touchingAt = o;
        }
      }
    }
    if (touchingAt >= 0) {
      out[i] = touchingAt;
      continue;
    }
    while (next < byOpen.length && byOpen[next]![0] < pos) stack.push(byOpen[next++]!);
    while (stack.length > 0 && stack[stack.length - 1]![2] < pos) stack.pop();
    const enclosing = stack[stack.length - 1];
    if (enclosing) {
      out[i] = enclosing[2];
      continue;
    }
    // 其后第一个括号(VSCode findNextBracket 不论是否配对)
    while (after < starts.length && starts[after]! < pos) after++;
    out[i] = after < starts.length ? starts[after]! : null;
  }
}

/** `{` 是模板字符串插值 `${` 的一部分 → `$` 的位置;否则原位置。 */
function interpolationStart(state: EditorState, p: number): number {
  if (p === 0 || state.doc.sliceString(p - 1, p + 1) !== '${') return p;
  return syntaxTree(state).resolveInner(p, 1).name === 'InterpolationStart' ? p - 1 : p;
}

// 可见列换算挪到 visible-columns(Quick Open 转到行也用,不把本模块拖进启动包)
export { deleteLines, indexAtVisibleColumn, visibleColumnAt };

/**
 * 加光标后的光标状态,按选区对象记(之后任何选区变动即失效),连同当时的文档:撤销历史会把同一个选区对象恢复回来,
 * 文档已不是同一个 → 失效(VSCode 撤销时 fromModelSelections 重设光标,剩余列清零)。
 * - left:各选区端点的剩余可见列(VSCode leftoverVisibleColumns);
 * - order:各选区在 VSCode 光标数组中的先后(值越小越靠前;CodeMirror 按位置排序,数组顺序要另记)。
 */
const addCursorStates = new WeakMap<
  EditorSelection,
  { doc: Text; left: readonly (readonly [number, number])[]; order: readonly number[] }
>();

/**
 * 在上方 / 下方添加光标(⌥⌘↑ / ⌥⌘↓):VSCode CursorMoveCommands.addCursorUp / addCursorDown(insertCursorAbove / Below 默认
 * logicalLine = true)—— 每个选区的锚点与光标各按逻辑行平移一行(MoveOperations.translateUp / translateDown → vertical:同一可见列,
 * 短行记住剩余列,首 / 末行不动),选区形状不变;新选区追加在后面,primary 仍是原光标(Esc 回到原光标、状态栏显示原光标位置),
 * 重合的选区合并;滚动跟随最上 / 最下的光标(revealTopMostCursor / revealBottomMostCursor)。
 * Ported from microsoft/vscode src/vs/editor/common/cursor/cursorMoveCommands.ts(addCursorUp / addCursorDown)、
 * cursorMoveOperations.ts(translateUp / translateDown / vertical)、src/vs/editor/common/core/cursorColumns.ts
 *(visibleColumnFromColumn / columnFromVisibleColumn),MIT License,© Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
function addCursorVertically(view: EditorView, forward: boolean): boolean {
  const { state } = view;
  const { doc, tabSize } = state;
  const prevState = addCursorStates.get(state.selection);
  const prev = prevState?.doc === state.doc ? prevState : undefined;
  // 记录还在但文档已变(撤销把同一个选区对象连同它的目标列恢复回来)→ 剩余列一律为 0,也不从目标列折算
  // 撤销 / 重做恢复出的选区(它的目标列也是旧的)同样为 0
  const prevLeftover =
    prev?.left ?? (prevState || selectionRestoredByHistory(state) ? state.selection.ranges.map(() => [0, 0] as const) : undefined);
  /** pos(剩余列 left)平移一行后的位置与剩余列。 */
  const translate = (pos: number, left: number): readonly [number, number] => {
    const line = doc.lineAt(pos);
    const target = line.number + (forward ? 1 : -1);
    if (target < 1 || target > doc.lines) return [pos, left];
    const goal = visibleColumnAt(line.text, pos - line.from, tabSize) + left;
    const to = doc.line(target);
    const index = indexAtVisibleColumn(to.text, goal, tabSize);
    return [to.from + index, goal - visibleColumnAt(to.text, index, tabSize)];
  };
  const charWidth = view.defaultCharacterWidth;
  const contentLeft = view.contentDOM.getBoundingClientRect().left;
  /**
   * pos 所在视觉行(自动换行的续行从折行点起)的起点,及其距内容区左缘的像素(.cm-line 左内边距):CodeMirror moveVertically 记的
   * goalColumn 是 coordsAtPos − 内容区左缘,相对视觉行、含内边距;其余按可见列 × 字宽换算(全角字形实际宽不等于 2 × 字宽,按像素算
   * 会逐字累积偏列)。量不到(未布局)= 逻辑行首、0,同它的兜底口径。
   */
  const visualStart = (pos: number, assoc = 0): { from: number; pad: number } => {
    // assoc:光标正好在折行点时属于哪一视觉行(↓ 落到折行点上是 -1 = 上一视觉行行尾);0 会归到续行,可见列算成 0
    const from = view.moveToLineBoundary(EditorSelection.cursor(pos, assoc), false, true).head;
    const coords = view.coordsAtPos(from, 1);
    return { from, pad: coords ? coords.left - contentLeft : 0 };
  };
  /** pos 距其视觉行起点的可见列。 */
  const columnOf = (pos: number, from: number): number => {
    const line = doc.lineAt(pos);
    return visibleColumnAt(line.text, pos - line.from, tabSize) - visibleColumnAt(line.text, from - line.from, tabSize);
  };
  /** 普通 ↑ / ↓ 记在光标上的目标列(goalColumn,像素)→ 剩余可见列;只认 > 1(同 codemirror-vertical-move)。 */
  const goalLeft = (range: SelectionRange): number => {
    if (range.goalColumn === undefined || range.goalColumn <= 1 || !(charWidth > 0)) return 0;
    const start = visualStart(range.head, range.assoc);
    return Math.max(0, Math.round((range.goalColumn - start.pad) / charWidth) - columnOf(range.head, start.from));
  };
  const candidates: { range: SelectionRange; left: readonly [number, number] }[] = [];
  state.selection.ranges.forEach((range, i) => {
    const head = prevLeftover?.[i]?.[1] ?? goalLeft(range);
    candidates.push({ range, left: [prevLeftover?.[i]?.[0] ?? (range.empty ? head : 0), head] });
  });
  const originals = candidates.length;
  // VSCode addCursorUp / Down 的结果数组:主光标与它平移出的新光标在最前,其余原光标各自紧跟它的新光标;合并时下标小的留下
  //(cursorCollection.normalize)。这里给每个候选记它在那个数组里的下标
  // 上一次加光标记下的数组顺序(没有 = 主光标在前、其余按位置)
  const main = state.selection.mainIndex;
  const prevOrder = prev?.order;
  const byOrder = candidates
    .map((_, i) => i)
    .sort((x, y) => (x === main ? -1 : y === main ? 1 : (prevOrder?.[x] ?? x) - (prevOrder?.[y] ?? y)));
  const rank: number[] = new Array<number>(originals);
  byOrder.forEach((i, p) => (rank[i] = 2 * p));
  for (let i = 0; i < originals; i++) {
    const { range, left } = candidates[i]!;
    const [anchor, anchorLeft] = translate(range.anchor, left[0]);
    const [head, headLeft] = translate(range.head, left[1]);
    // 剩余列也交给新光标的 goalColumn:接着按普通 ↑ / ↓ 照样带着它走(VSCode 光标的 leftoverVisibleColumns 两种移动共用)
    let goal: number | undefined;
    if (headLeft > 0 && charWidth > 0) {
      const start = visualStart(head);
      goal = start.pad + (columnOf(head, start.from) + headLeft) * charWidth;
    }
    candidates.push({ range: EditorSelection.range(anchor, head, goal), left: [anchorLeft, headLeft] });
    rank[originals + i] = rank[i]! + 1;
  }
  const selection = EditorSelection.create(
    candidates.map((c) => c.range),
    state.selection.mainIndex,
  );
  // 按 VSCode cursorCollection.normalize 分组:按起点、再按终点排序(compareRangesUsingStarts);两个里有一个为空时相接也并,
  // 都非空要重叠;每组留下 VSCode 数组下标最小者。组里全是同一选区 → 留下者剩余列照旧;并进了不同的选区 → 清零(fromModelSelection)
  const order = candidates
    .map((_, i) => i)
    .sort((x, y) => candidates[x]!.range.from - candidates[y]!.range.from || candidates[x]!.range.to - candidates[y]!.range.to);
  const groups: { from: number; to: number; winner: number; mixed: boolean }[] = [];
  for (const i of order) {
    const r = candidates[i]!.range;
    const g = groups[groups.length - 1];
    if (g && (r.empty || g.from === g.to ? r.from <= g.to : r.from < g.to)) {
      const w = candidates[g.winner]!.range;
      if (w.anchor !== r.anchor || w.head !== r.head) g.mixed = true;
      if (rank[i]! < rank[g.winner]!) g.winner = i;
      g.to = Math.max(g.to, r.to);
    } else groups.push({ from: r.from, to: r.to, winner: i, mixed: false });
  }
  // CodeMirror 的归一化个别情况与 VSCode 并法不同:对不上的选区剩余列清零、排到最后
  const groupOf = selection.ranges.map((r) => groups.find((g) => g.from === r.from && g.to === r.to));
  const order2 = groupOf.map((g, k) => (g ? rank[g.winner]! : 2 * candidates.length + k));
  const leftover = selection.ranges.map((r, k) => {
    const g = groupOf[k];
    const keep = g && !g.mixed ? candidates[g.winner]! : undefined;
    return keep && keep.range.anchor === r.anchor && keep.range.head === r.head ? keep.left : ([0, 0] as const);
  });
  // 新光标全并回已有光标(只是合并后丢了目标列)→ 没变化:不派发、⌘U 不多记一步(VSCode 光标状态相同不发事件),
  // 但 VSCode 照样 setStates + normalize,剩余列与数组顺序按这次的结果记在当前选区上
  const same = sameCursorPositions(selection, state.selection);
  const target = same ? state.selection : selection;
  addCursorStates.set(target, { doc: state.doc, left: leftover, order: order2 });
  if (same) return false;
  const edge = forward ? selection.ranges[selection.ranges.length - 1]! : selection.ranges[0]!;
  view.dispatch({ selection, effects: EditorView.scrollIntoView(edge.head), userEvent: 'select' });
  return true;
}

export const insertCursorAbove: Command = (view) => addCursorVertically(view, false);
export const insertCursorBelow: Command = (view) => addCursorVertically(view, true);

/**
 * 选中行(VSCode expandLineSelection):每个选区扩到「起始行行首 → 结束行的下一行行首」(末行到文档末尾)。已是整行选区时
 * 结束位置在下一行行首 → 再按一次多选一行(CodeMirror 的 selectLine 不会向下扩展)。之后滚到主选区光标端(VSCode revealAllCursors;
 * 连按扩到视口外时跟过去)。
 */
export const expandLineSelection: Command = ({ state, dispatch }) => {
  const { doc } = state;
  const ranges = state.selection.ranges.map((r) =>
    EditorSelection.range(doc.lineAt(r.from).from, Math.min(doc.lineAt(r.to).to + 1, doc.length)),
  );
  dispatch(state.update({ selection: EditorSelection.create(ranges, state.selection.mainIndex), scrollIntoView: true, userEvent: 'select' }));
  return true;
};

/**
 * 包住 pos 的最内层可折叠区域(VSCode editor.fold 的目标):从 pos 所在行往上逐行找可折叠区域,第一个延伸到该行的即最内层
 *(区域按行嵌套)。区域含首行(折叠起点在首行行尾)与末行(`}` 所在行);已折叠的跳过,取外一层(VSCode 同:折叠未折叠的最内层)。
 */
export function enclosingFoldRange(
  state: EditorState,
  pos: number,
  above?: EnclosingFoldHint,
  budget?: { left: number },
): { from: number; to: number } | null | undefined {
  const folded = foldedRanges(state);
  const at = state.doc.lineAt(pos);
  for (let line = at; ; line = state.doc.lineAt(line.from - 1)) {
    // 走到上一个(更靠上的)光标所在行:它往上找过的行里没有延伸到它那一行的未折叠区域,也就不会延伸到这一行 → 直接看它的结果
    if (above && line.number === above.line) {
      if (!above.range) return null;
      if (above.range.to >= at.from) return above.range;
      line = state.doc.lineAt(above.range.from);
      if (line.from === 0) return null;
      continue;
    }
    // 给了预算:逐行查的次数用完 → undefined(调用方改用自上而下扫一遍)
    if (budget && --budget.left < 0) return undefined;
    const range = foldable(state, line.from, line.to);
    if (range && range.to >= at.from) {
      let isFolded = false;
      // 起点在同一行、终点相同即同一个区域:在 `{` 后的折叠起点上打过字的折叠,起点在新文字之后(dropStaleFoldsFilter 保留)
      folded.between(range.from, line.to, (from, to) => {
        if (from >= range.from && from <= line.to && to === range.to) isFolded = true;
      });
      if (!isFolded) return range;
    }
    if (line.from === 0) return null;
  }
}

/** 多光标 ⌥⌘[ 给逐个往上找设预算的光标数门槛(少量光标不设预算,逐个找的总代价有限)。 */
const FOLD_SWEEP_MIN_CURSORS = 32;
/** 预算在「2 × 光标所跨行数」之外另给的余量(各光标往上找到包住它的区域首行要多走的行)。 */
const FOLD_WALK_BUDGET_SLACK = 20_000;

/**
 * 各位置(升序)的 enclosingFoldRange,一遍自上而下扫到最后一个位置所在行:每行的可折叠区域入栈;某行的结果 = 栈里起点最靠后、
 * 延伸到该行且未折叠的区域(即逐行往上找时第一个遇到的),栈顶已结束的出栈。总代价与扫过的行数同阶(VSCode 二分查找区域表)。
 */
function enclosingFoldRangesSweep(state: EditorState, positions: readonly number[]): ({ from: number; to: number } | null)[] {
  const { doc } = state;
  const folded = foldedRanges(state);
  const isFolded = (range: { from: number; to: number }, line: { from: number; to: number }): boolean => {
    let hit = false;
    folded.between(range.from, line.to, (from, to) => {
      if (from >= range.from && from <= line.to && to === range.to) hit = true;
    });
    return hit;
  };
  const stack: { from: number; to: number; folded: boolean }[] = [];
  const out: ({ from: number; to: number } | null)[] = [];
  let lineNo = 1;
  for (const pos of positions) {
    const at = doc.lineAt(pos);
    for (; lineNo <= at.number; lineNo++) {
      const line = doc.line(lineNo);
      const range = foldable(state, line.from, line.to);
      if (range) stack.push({ from: range.from, to: range.to, folded: isFolded(range, line) });
    }
    while (stack.length > 0 && stack[stack.length - 1]!.to < at.from) stack.pop();
    let result: { from: number; to: number } | null = null;
    for (let k = stack.length - 1; k >= 0; k--) {
      const e = stack[k]!;
      if (e.to >= at.from && !e.folded) {
        result = { from: e.from, to: e.to };
        break;
      }
    }
    out.push(result);
  }
  return out;
}

/** 上一个光标的查找结果(行号与找到的区域),供下面的光标往上找到这一行时直接接上。 */
interface EnclosingFoldHint {
  readonly line: number;
  readonly range: { from: number; to: number } | null;
}

/**
 * 折叠(VSCode editor.fold):每个选区各折叠包住其起始行(上端,VSCode getSelectedLines 取 startLineNumber)的最内层区域
 *(CodeMirror 的 foldCode 按 head、只认从该行开始的区域,且只折一个;从上往下的选区会折到终点处)。
 * 选区端点落在被折叠的内容里 → 移到折叠起点(首行行尾),不藏在占位符后面(foldSelectionGuard)。
 */
export const foldEnclosing: Command = (view) => {
  const { state } = view;
  const ranges: { from: number; to: number }[] = [];
  const seen = new Set<string>();
  // 选区按位置升序(EditorSelection 已排序):下面的光标往上找时接上上一个光标的结果,多光标总代价与行数同阶,而不是光标数 × 回走行数
  // (VSCode getAllRegionsAtLine 二分查找)
  // 先逐个往上找(接上上一个光标的结果);光标很多时给逐行查的次数设预算(与光标所跨的行数同阶):兄弟小区域间交替的光标每个都要
  // 越过前面的兄弟往上找,超出预算就改为从文档开头往下扫一遍(栈里放已开始、还没结束的区域)。光标都在大文件末尾时逐个找很快,
  // 不必从第 1 行读起
  const sel = state.selection.ranges;
  const budget =
    sel.length > FOLD_SWEEP_MIN_CURSORS
      ? { left: 2 * (state.doc.lineAt(sel[sel.length - 1]!.from).number - state.doc.lineAt(sel[0]!.from).number + 1) + FOLD_WALK_BUDGET_SLACK }
      : undefined;
  let found: ({ from: number; to: number } | null)[] = [];
  let above: EnclosingFoldHint | undefined;
  for (const { from } of sel) {
    const line = state.doc.lineAt(from).number;
    const range = above && above.line === line ? above.range : enclosingFoldRange(state, from, above, budget);
    if (range === undefined) {
      found = enclosingFoldRangesSweep(state, sel.map((r) => r.from));
      break;
    }
    above = { line, range };
    found.push(range);
  }
  for (const range of found) {
    if (range && !seen.has(`${range.from}:${range.to}`)) {
      seen.add(`${range.from}:${range.to}`);
      ranges.push(range);
    }
  }
  if (ranges.length === 0) return false;
  const first = ranges[0]!;
  const effects: StateEffect<unknown>[] = ranges.map((r) => foldEffect.of(r));
  effects.push(
    EditorView.announce.of(
      `${state.phrase('Folded lines')} ${state.doc.lineAt(first.from).number} ${state.phrase('to')} ${state.doc.lineAt(first.to).number}.`,
    ),
  );
  if (!state.field(foldState, false)) effects.push(StateEffect.appendConfig.of(codeFolding()));
  view.dispatch({ effects });
  return true;
};

/**
 * 展开(VSCode editor.unfold = setCollapseStateLevelsDown(model, false, 1, 选区起始行)):每个选区取起始行(上端)所在的显示行
 *(折叠首行连同接在占位符后的 `}` 行),展开从这一行开始的折叠(同 CodeMirror unfoldCode 的 findFold,只是它按 head:
 * 从上往下的选区展开的是终点处的折叠,起点处的不展开)。
 */
export const unfoldAtSelectionStart: Command = (view) => {
  const { state } = view;
  const folded = foldedRanges(state);
  const found: { from: number; to: number }[] = [];
  for (const { from } of state.selection.ranges) {
    const line = view.lineBlockAt(from);
    const hits: { from: number; to: number }[] = [];
    folded.between(line.from, line.to, (from, to) => void hits.push({ from, to }));
    // 一条显示行上接着几个折叠(`if {…} else {…}`):先取从光标所在文档行开始的(VSCode getRegionAtLine(起始行)),没有再取最前的
    const own = state.doc.lineAt(from);
    const range =
      hits.find((r) => r.from >= own.from && r.from <= own.to) ??
      hits.reduce<{ from: number; to: number } | null>((m, r) => (!m || r.from < m.from ? r : m), null);
    if (range && !found.some((r) => r.from === range.from && r.to === range.to)) found.push(range);
  }
  if (found.length === 0) return false;
  view.dispatch({
    effects: found.flatMap((r) => [
      unfoldEffect.of(r),
      EditorView.announce.of(
        `${state.phrase('Unfolded lines')} ${state.doc.lineAt(r.from).number} ${state.phrase('to')} ${state.doc.lineAt(r.to).number}.`,
      ),
    ]),
  });
  return true;
};

/**
 * 折叠终点就是被藏起的行的行尾(Markdown 节、缩进折叠:整行藏起;括号折叠终点在 `}` 前,那一行看得见):终点上的光标同样藏在
 * 占位符后(VSCode 折叠按行隐藏,该行被隐藏;此前转到行 `:N:99` / 后退落到节末行行尾时不展开,打字改到看不见的行)。
 */
function foldEndsAtHiddenLineEnd(doc: Text, from: number, to: number): boolean {
  const line = doc.lineAt(to);
  return line.to === to && line.from > from;
}

/**
 * pos 落在折叠内容里(严格在某个折叠区间内,或在本次新加的折叠藏起的末行行尾)→ 包住它的最外层折叠起点(首行行尾);否则 null。
 * 已有折叠的终点上的光标(折叠首行按 End 落到那里)不算:折叠别处时不挪它。
 */
function hiddenPosTarget(folded: RangeSet<Decoration>, pos: number, doc: Text, added: readonly { from: number; to: number }[]): number | null {
  let outer: number | null = null;
  folded.between(pos, pos, (from, to) => {
    const endHidden = pos === to && added.some((r) => r.from === from && r.to === to) && foldEndsAtHiddenLineEnd(doc, from, to);
    const hidden = from < pos && (pos < to || endHidden);
    if (hidden && (outer === null || from < outer)) outer = from;
  });
  return outer;
}

/**
 * 折叠后选区两端都不留在折叠内容里(VSCode HiddenRangeModel.adjustSelections,隐藏区域每次变化都调整):anchor / head 各自检查,
 * 落在折叠内容里的那端移到包住它的最外层折叠起点(首行行尾),另一端不动;多光标各自处理。任何加折叠的事务都经过这里
 *(折叠 / 全部折叠 / 点击折叠栏 / 恢复折叠)。此前只有命令检查 head 并整个换成光标:anchor 留在折叠里,打字会改到看不见的代码。
 */
export const foldSelectionGuard: Extension = EditorState.transactionFilter.of((tr) => {
  if (!tr.effects.some((e) => e.is(foldEffect))) return tr;
  const folded = foldedRanges(tr.state);
  const added = tr.effects.filter((e) => e.is(foldEffect)).map((e) => e.value as { from: number; to: number });
  const { ranges, mainIndex } = tr.newSelection;
  let moved = false;
  const adjusted = ranges.map((r) => {
    const anchor = hiddenPosTarget(folded, r.anchor, tr.state.doc, added);
    const head = hiddenPosTarget(folded, r.head, tr.state.doc, added);
    if (anchor === null && head === null) return r;
    moved = true;
    return EditorSelection.range(anchor ?? r.anchor, head ?? r.head);
  });
  if (!moved) return tr;
  return [tr, { selection: EditorSelection.create(adjusted, mainIndex), scrollIntoView: true, sequential: true }];
});

// 正在执行「到行尾」(End / ⌘→ / ⌃E,同 CodeMirror standardKeymap / emacsStyleKeymap 的键):它与 ⌘↓ / 查找 / 全选等的事务
// 形状相同(userEvent select*),落到折叠终点时只能按命令区分
let lineEndMoves = 0;
const asLineEndMove =
  (cmd: Command): Command =>
  (view) => {
    lineEndMoves += 1;
    try {
      return cmd(view);
    } finally {
      lineEndMoves -= 1;
    }
  };
const lineEndMoveKeymap = Prec.high(
  keymap.of([
    { key: 'End', run: asLineEndMove(cursorLineBoundaryForward), shift: asLineEndMove(selectLineBoundaryForward), preventDefault: true },
    {
      mac: 'Cmd-ArrowRight',
      run: asLineEndMove(cursorLineBoundaryForward),
      shift: asLineEndMove(selectLineBoundaryForward),
      preventDefault: true,
    },
    { mac: 'Ctrl-e', run: asLineEndMove(cursorLineEnd), shift: asLineEndMove(selectLineEnd), preventDefault: true },
  ]),
);

/**
 * 折叠首行上按 End(每个光标)/ 单击占位符右侧(主光标)落到藏起的末行行尾(折叠终点,CodeMirror 画在首行占位符之后)→ 换到首行
 * 行尾,折叠不动(VSCode 隐藏区域按整行,End 停在首行行尾)。此前光标留在终点:看着在首行,⌘C / ⌘X / ⌥↑↓ / ⇧⌘K 等行命令却作用于
 * 藏起的末行。其它到达终点的(⌘↓、全选、查找、光标撤销、程序化跳转)选区不改,按隐藏处理(展开)。
 */
function visibleFoldEndSelection(tr: Transaction, folded: RangeSet<Decoration>): EditorSelection | null {
  const lineEnd = lineEndMoves > 0 && tr.isUserEvent('select');
  const pointer = tr.isUserEvent('select.pointer');
  if (!lineEnd && !pointer) return null;
  const doc = tr.state.doc;
  const startRanges = tr.startState.selection.ranges;
  let changed = false;
  const ranges = tr.newSelection.ranges.map((r, i) => {
    if (!lineEnd && i !== tr.newSelection.mainIndex) return r;
    let target: number | null = null;
    folded.between(r.head, r.head, (from, to) => {
      if (to !== r.head || !foldEndsAtHiddenLineEnd(doc, from, to)) return;
      const firstLine = doc.lineAt(from);
      // End 只认从该折叠首行出发的:旧选区里有光标在这一行(同一行的几个光标按 End 后合并,新旧选区下标不一一对应)
      if (lineEnd && !startRanges.some((s0) => tr.startState.doc.lineAt(s0.head).number === firstLine.number)) return;
      target = firstLine.to;
    });
    if (target === null) return r;
    changed = true;
    return r.empty ? EditorSelection.cursor(target) : EditorSelection.range(r.anchor, target);
  });
  return changed ? EditorSelection.create(ranges, tr.newSelection.mainIndex) : null;
}

/**
 * 选区变化后,任何选区(不只主光标)的起点(anchor)落在折叠内容里 → 展开包住它的所有折叠(VSCode FoldingController.revealCursor:
 * 遍历全部选区,selectionStartLineNumber 被隐藏时展开包住该行的已折叠区域)。CodeMirror 的 foldState 只在主光标落进折叠时展开:
 * ⌥⌘↓ / ⌘D / ⇧⌘L / ⌥ 单击 / 查找全选等加出来的非主选区留在折叠里,打字改到看不见的代码。加折叠的事务不在此处理(foldSelectionGuard
 * 把端点移出折叠)。落在藏起的末行行尾(折叠终点)也算隐藏(转到行、后退、⌘↓、光标撤销、查找、加出来的非主光标);折叠首行上
 * 按 End / 单击占位符右侧的换到首行行尾(visibleFoldEndSelection)。
 * Ported from microsoft/vscode src/vs/editor/contrib/folding/browser/folding.ts(FoldingController.revealCursor),MIT License,
 * © Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
const revealHiddenSelectionsFilter: Extension = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.effects.some((e) => e.is(foldEffect))) return tr;
  const folded = foldedRanges(tr.state);
  if (folded.size === 0) return tr;
  const moved = visibleFoldEndSelection(tr, folded);
  const reveal = hiddenAnchorFolds(tr.state.doc, folded, moved ?? tr.newSelection);
  if (moved === null && reveal.length === 0) return tr;
  return [tr, { ...(moved !== null ? { selection: moved } : {}), effects: reveal.map((r) => unfoldEffect.of(r)), sequential: true }];
});

/** 起点(anchor)藏在里面的折叠(含落在藏起的末行行尾)。 */
function hiddenAnchorFolds(doc: Text, folded: RangeSet<Decoration>, selection: EditorSelection): { from: number; to: number }[] {
  // 一次遍历起点所跨范围内的折叠(每个折叠只访问一次,无需去重),二分判断折叠内是否有起点:大量选区 × 大量折叠时不按平方
  //(逐个起点 between 每次都要走一遍折叠集的分块,再在已收集的折叠里线性查重)
  const anchors = selection.ranges.map((r) => r.anchor).sort((a, b) => a - b);
  const reveal: { from: number; to: number }[] = [];
  folded.between(anchors[0]!, anchors[anchors.length - 1]!, (from, to) => {
    let lo = 0;
    let hi = anchors.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (anchors[mid]! <= from) lo = mid + 1;
      else hi = mid;
    }
    const a = anchors[lo];
    if (a !== undefined && (a < to || (a === to && foldEndsAtHiddenLineEnd(doc, from, to)))) {
      reveal.push({ from, to });
    }
  });
  return reveal;
}

/**
 * 文档改动后,起点所在行被改到、或改动落在其内容里的折叠(第 297 轮:内容里删掉末行缩进 → 区域变短,已回到顶层的行仍藏着):那一行已不是从折叠起点开始的可折叠区域 → 展开(VSCode FoldingModel.update:每次改动后重算
 * 区域,起始行上没有对应区域的折叠状态丢弃)。CodeMirror 的折叠只按位置映射:在折叠首行行尾(折叠起点)回车 / ⌘Enter,折叠被推到
 * 新插入的空行上(函数体藏在空行后);首行注释掉、删掉 `{` 后折叠仍在。那一行仍可折叠、只是区间变了 → 换成新区间(仍折着)。
 * 语法树还没解析到折叠末尾时不判断(保留)。
 */
const dropStaleFoldsFilter: Extension = EditorState.transactionFilter.of((tr) => {
  const effects = staleFoldEffects(tr, true);
  return effects.length === 0 ? tr : [tr, { effects, sequential: true }];
});

const BLANK_LOOKBACK_LINES = 1000;
const DOWNSTREAM_LINES = 1000;

/** keepMoved:仍可折叠、只是区间变了的折叠换成新区间折着(之后 foldSelectionGuard 把选区移出新折叠);否则只展开。 */
function staleFoldEffects(tr: Transaction, keepMoved: boolean): StateEffect<unknown>[] {
  if (!tr.docChanged || foldedRanges(tr.startState).size === 0) return [];
  const { state } = tr;
  const folded = foldedRanges(state);
  const stale: { from: number; to: number }[] = [];
  const moved: { from: number; to: number }[] = [];
  // 与改动行相交、或终点在改动前一行(越过空白行)行尾的折叠都核对(下一行删掉 `# ` 并入上一节、缩进块下一行打缩进:区域变长);
  // 改动之后的折叠也可能失效(前面的块注释少了 `*/`、行首插入 `/*` / 反引号;VSCode 每次改动后整篇重算区域),但过滤器在事务里同步
  // 执行、VSCode 的重算在输入之后异步 → 只核对到最后一处改动之后 DOWNSTREAM_LINES 行(几万个折叠时每键逐个重算会卡住输入;
  // 按位置窗口而不按个数:between 先走完外层再走嵌套的内层,按个数截断会漏掉紧挨改动的内层折叠)。每个折叠只核对一次
  const checked = new Set<string>();
  const check = (from: number, to: number): void => {
    const key = `${from}:${to}`;
    if (checked.has(key)) return;
    checked.add(key);
    // 没挂语言(纯文本:只有缩进 / 标记折叠,不靠语法树)直接判断;挂了语言的等语法树解析到折叠末尾
    if (state.facet(language) && !syntaxTreeAvailable(state, to)) return;
    const line = state.doc.lineAt(from);
    const now = foldable(state, line.from, line.to);
    // 仍是同一个区域(在 `{` 后的折叠起点上打字:折叠起点被推到新文字之后,新文字留在占位符前看得见)→ 不动
    if (now && now.to === to) return;
    stale.push({ from, to });
    // 这一行仍可折叠、只是区域变了(标题改级别:区域变短)→ 换成新区间,保持折着
    if (now && keepMoved) moved.push({ from: Math.max(from, now.from), to: now.to });
  };
  // 每处改动的核对窗口:往前越过空白行(节尾隔空行:Markdown 区域不含节尾空行,终点在空行之前)到那一行行首之前,往后到改动之后
  // DOWNSTREAM_LINES 行。按文档顺序合并窗口:回走不越过已核对到的位置、窗口重叠的部分不再走(首尾两个光标只走两段窗口,
  // 上万个光标同时改各走一行,不按光标数 × 窗口);回走最多越过 BLANK_LOOKBACK_LINES 行(成千上万空行时每键逐行回走会卡住输入)
  let covered = -1;
  tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
    let line = state.doc.lineAt(fromB);
    for (let n = 0; line.number > 1 && line.from > covered && n < BLANK_LOOKBACK_LINES; n++) {
      const prev = state.doc.line(line.number - 1);
      if (/[^ \t]/.test(prev.text)) break;
      line = prev;
    }
    const start = Math.max(covered, line.from - 1, 0);
    const end = state.doc.line(Math.min(state.doc.lines, state.doc.lineAt(toB).number + DOWNSTREAM_LINES)).to;
    if (end <= covered) return;
    folded.between(start, end, check);
    covered = end;
  });
  return [...stale.map((r) => unfoldEffect.of(r)), ...moved.map((r) => foldEffect.of(r))];
}

/**
 * 撤销 / 重做的事务带 filter: false(@codemirror/commands history),上面两个过滤器不运行:恢复进折叠的非主光标不展开、
 * 首行已不可折叠的折叠留着。transactionExtender 照样运行 → 在这里补上同样的展开 / 丢弃(VSCode revealCursor / FoldingModel.update
 * 对撤销同样生效)。
 */
const historyFoldExtender: Extension = EditorState.transactionExtender.of((tr) => {
  if (!tr.isUserEvent('undo') && !tr.isUserEvent('redo')) return null;
  // 区间变了的只展开、不换成新区间折着:撤销事务不经 foldSelectionGuard,恢复的选区会整个藏进新折叠(VSCode 终点变了即展开)
  const effects = staleFoldEffects(tr, false);
  const folded = foldedRanges(tr.state);
  if (tr.selection && folded.size > 0) {
    effects.push(...hiddenAnchorFolds(tr.state.doc, folded, tr.newSelection).map((r) => unfoldEffect.of(r)));
  }
  return effects.length === 0 ? null : { effects };
});

export const revealHiddenSelections: Extension = [revealHiddenSelectionsFilter, dropStaleFoldsFilter, historyFoldExtender, lineEndMoveKeymap];

/** 主光标不在滚动视口内(未渲染即视口外)→ 滚到视口中央(VSCode revealPositionInCenterIfOutsideViewport)。 */
function revealHeadInCenterIfOutside(view: EditorView): void {
  if (!view.dom.isConnected) return;
  const { head } = view.state.selection.main;
  const box = view.scrollDOM.getBoundingClientRect();
  const c = view.coordsAtPos(head);
  if (c && c.top >= box.top && c.bottom <= box.bottom) return;
  view.dispatch({ effects: EditorView.scrollIntoView(head, { y: 'center' }) });
}

/**
 * 选区移进折叠、折叠因此展开(主光标由 CodeMirror foldState 展开,其余由 revealHiddenSelections)后,主光标不在视口内 → 滚到视口中央
 *(VSCode FoldingController.revealCursor:展开后 reveal(selections[0].getPosition()) = revealPositionInCenterIfOutsideViewport)。
 * 事务自带的滚动按折叠时的布局算好(如合并冲突「下一个」整块已可见不滚),展开后光标可能落到视口外。CodeMirror 在测量的读 / 写之后
 * 才执行事务自带的滚动,所以在写阶段排到下一帧再判断(VSCode 也是光标变化后延迟 200ms 才展开并 reveal)。
 * Ported from microsoft/vscode src/vs/editor/contrib/folding/browser/folding.ts(FoldingController.revealCursor / reveal),MIT License,
 * © Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
export const revealCursorAfterUnfold: Extension = ViewPlugin.define(() => ({
  update(u) {
    if (!u.selectionSet) return;
    const before = foldedRanges(u.startState);
    if (before.size === 0 || foldedRanges(u.state).size >= before.map(u.changes).size) return;
    u.view.requestMeasure({
      read: () => null,
      write: (_, view) => {
        (view.dom.ownerDocument.defaultView ?? window).requestAnimationFrame(() => revealHeadInCenterIfOutside(view));
      },
    });
  },
}));

/**
 * 文档里所有可折叠区域(按行序;每行至多一个,同折叠栏的 foldable;已折叠区域里的行照样遍历 —— 按文档行走,不按视图行块)。
 */
export function allFoldableRanges(state: EditorState): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  const { doc } = state;
  for (let pos = 0; pos <= doc.length; ) {
    const line = doc.lineAt(pos);
    const range = foldable(state, line.from, line.to);
    if (range) out.push(range);
    pos = line.to + 1;
  }
  return out;
}

/** 可折叠区域上限(VSCode editor.foldingMaximumRegions 默认 5000)。 */
export const FOLDING_MAXIMUM_REGIONS = 5000;

/**
 * 区域超过上限 → 截到上限(VSCode syntaxRangeProvider RangesCollector.toIndentRanges):按嵌套层级从外到内整层保留,装不下的那一层
 * 按文档顺序取前面的,更深的层级不要。ranges 按起点升序(allFoldableRanges);嵌套按区间包含算。
 */
export function limitFoldingRegions<R extends { from: number; to: number }>(ranges: readonly R[], limit = FOLDING_MAXIMUM_REGIONS): R[] {
  if (ranges.length <= limit) return [...ranges];
  const levels: number[] = [];
  const counts: number[] = [];
  const open: R[] = [];
  for (const r of ranges) {
    while (open.length > 0 && open[open.length - 1]!.to < r.to) open.pop();
    levels.push(open.length);
    counts[open.length] = (counts[open.length] ?? 0) + 1;
    open.push(r);
  }
  let entries = 0;
  let maxLevel = counts.length;
  for (let level = 0; level < counts.length; level++) {
    const n = counts[level] ?? 0;
    if (n + entries > limit) {
      maxLevel = level;
      break;
    }
    entries += n;
  }
  return ranges.filter((_, i) => levels[i]! < maxLevel || (levels[i] === maxLevel && entries++ < limit));
}

/** 全部折叠前解析整篇语法树:先同步解析一段(小文档就此解析完),没完的在后续宏任务里分片接着解析(期间界面照常响应)。 */
const FOLD_ALL_PARSE_BUDGET_MS = 200;
const FOLD_ALL_PARSE_SLICE_MS = 50;
/** 等语法树解析完再全部折叠的视图 → 待执行的定时器。 */
const pendingFoldAll = new WeakMap<EditorView, ReturnType<typeof setTimeout>>();

function cancelPendingFoldAll(view: EditorView): boolean {
  const timer = pendingFoldAll.get(view);
  if (timer === undefined) return false;
  clearTimeout(timer);
  pendingFoldAll.delete(view);
  return true;
}

/** 语法树已覆盖整篇(或语言没有解析器、按缩进 / 标记折叠)→ true;否则在 budget 内接着解析。 */
function parsedToEnd(view: EditorView, budgetMs: number): boolean {
  if (!view.state.facet(language)) return true;
  return forceParsing(view, view.state.doc.length, budgetMs);
}

/** 在当前(整篇已解析的)状态上折叠所有层级的区域。 */
function foldAllParsed(view: EditorView): boolean {
  const { state } = view;
  const foldedFrom = new Set<number>();
  // 起点被打字推后的折叠(同一行、终点相同)也算已折叠:按「首行行首:终点」再认一次
  const foldedLineEnd = new Set<string>();
  foldedRanges(state).between(0, state.doc.length, (from, to) => {
    foldedFrom.add(from);
    foldedLineEnd.add(`${state.doc.lineAt(from).from}:${to}`);
  });
  const ranges = limitFoldingRegions(allFoldableRanges(state)).filter(
    (r) => !foldedFrom.has(r.from) && !foldedLineEnd.has(`${state.doc.lineAt(r.from).from}:${r.to}`),
  );
  if (ranges.length === 0) return false;
  // 从文档末尾往前加:foldState 每个 effect 各做一次 RangeSet.update,按起点升序加时每次都重建其后的分块(1 万行 3400 个区域
  // 约 90ms),倒序约 16ms
  const effects: StateEffect<unknown>[] = ranges.map((r) => foldEffect.of(r)).reverse();
  if (!state.field(foldState, false)) effects.push(StateEffect.appendConfig.of(codeFolding()));
  // 选区端点落在折叠内容里的,由 foldSelectionGuard 移到最外层折叠起点
  view.dispatch({ effects });
  return true;
}

/**
 * 「待全部折叠」记在编辑器状态里:分片解析期间切走 tab,视图销毁、状态存进视图状态缓存(editor-view-state-cache),切回来重挂的视图
 * 从状态里看到它,接着解析并折叠(此前视图一销毁这次全部折叠就静默丢了)。VSCode 的折叠计算挂在 model 上,切走编辑器不取消。
 */
const setFoldAllPending = StateEffect.define<boolean>();
const foldAllPendingField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setFoldAllPending)) value = e.value;
    return value;
  },
});
/** 视图创建时(切回 tab 重挂)接着跑状态里待执行的全部折叠;视图销毁时停掉定时器(待执行标记留在状态里)。 */
const foldAllResume = ViewPlugin.define((view) => {
  if (view.state.field(foldAllPendingField)) scheduleFoldAll(view);
  return { destroy: () => void cancelPendingFoldAll(view) };
});

function markFoldAllPending(view: EditorView, pending: boolean): void {
  const current = view.state.field(foldAllPendingField, false);
  if (current !== undefined && current !== pending) view.dispatch({ effects: setFoldAllPending.of(pending) });
}

/** 在后续宏任务里分片解析,解析完全部折叠。 */
function scheduleFoldAll(view: EditorView): void {
  cancelPendingFoldAll(view);
  const step = () => {
    pendingFoldAll.delete(view);
    // 没装 foldAllResume 的视图(无法在销毁时停掉定时器)已脱离文档 → 视为已销毁
    if (view.state.field(foldAllPendingField, false) === undefined && !view.dom.isConnected) return;
    if (!parsedToEnd(view, FOLD_ALL_PARSE_SLICE_MS)) {
      pendingFoldAll.set(view, setTimeout(step, 0));
      return;
    }
    markFoldAllPending(view, false);
    foldAllParsed(view);
  };
  pendingFoldAll.set(view, setTimeout(step, 0));
}

/**
 * 全部折叠(VSCode editor.foldAll = setCollapseStateLevelsDown(model, true):所有层级的区域都折叠 —— 展开外层后内层仍是折着的)。
 * CodeMirror 的 foldAll 只折最外层。已折叠的区域不重复加;区域超过 5000 个按 VSCode 截断(limitFoldingRegions)。大文档的语法树
 * 一次解析不完时分片接着解析、解析完一次全部折叠(VSCode 同样等折叠区域整篇算完才折),不按半截语法树只折前面一段;
 * 期间再次全部折叠重新开始,全部展开取消它;期间切走 tab 再切回来继续(见 foldAllPendingField)。
 */
export const foldAllLevels: Command = (view) => {
  cancelPendingFoldAll(view);
  if (parsedToEnd(view, FOLD_ALL_PARSE_BUDGET_MS)) {
    markFoldAllPending(view, false);
    return foldAllParsed(view);
  }
  markFoldAllPending(view, true);
  scheduleFoldAll(view);
  return true;
};

/** 全部展开(VSCode editor.unfoldAll):去掉所有层级的折叠;还在等解析的全部折叠一并取消。 */
export const unfoldAllLevels: Command = (view) => {
  const cancelled = cancelPendingFoldAll(view);
  markFoldAllPending(view, false);
  return unfoldAll(view) || cancelled;
};

const RUNNERS: Readonly<Record<string, Command>> = {
  'editor.action.commentLine': toggleLineComment,
  'editor.action.blockComment': toggleBlockCommentAtCursor,
  // 边界选区原地保留 / 逐选区复制、选区不随插入增长(VSCode;codemirror-line-operations)
  'editor.action.moveLinesUpAction': moveLinesUp,
  'editor.action.moveLinesDownAction': moveLinesDown,
  'editor.action.copyLinesUpAction': copyLinesUp,
  'editor.action.copyLinesDownAction': copyLinesDown,
  'editor.action.deleteLines': deleteLines,
  'editor.action.insertLineAfter': insertLineAfter,
  'editor.action.insertLineBefore': insertLineBefore,
  // VSCode ShiftCommand:对齐 tab stop、多行选区跳过空行(Tab / ⇧Tab 同,见 CodeEditor)
  'editor.action.indentLines': indentLines,
  'editor.action.outdentLines': outdentLines,
  // ⌘D / ⇧⌘L:大文档分片搜索、不卡主线程(小文档与 CodeMirror 原命令相同),见 codemirror-occurrence-commands
  'editor.action.addSelectionToNextFindMatch': addSelectionToNextFindMatch,
  'editor.action.selectHighlights': selectHighlights,
  // 更改所有匹配项(⌘F2):VSCode CompatChangeAll 与 selectHighlights 同一实现(multiCursorController.selectAll)
  'editor.action.changeAll': selectHighlights,
  'editor.action.insertCursorAbove': insertCursorAbove,
  'editor.action.insertCursorBelow': insertCursorBelow,
  expandLineSelection,
  'editor.fold': foldEnclosing,
  'editor.unfold': unfoldAtSelectionStart,
  'editor.foldAll': foldAllLevels,
  // 全部展开:CodeMirror 的 unfoldAll 去掉所有折叠(各层级;VSCode setCollapseStateLevelsDown(model, false) 同)
  'editor.unfoldAll': unfoldAllLevels,
  'editor.action.jumpToBracket': jumpToBracket,
  // 只撤销 / 重做光标,文字一变栈即清空(codemirror-cursor-undo;CodeMirror 的 undoSelection 会连文字一起撤)
  cursorUndo,
  // VSCode cursorRedo 无默认键:CodeMirror 的 ⇧⌘U(mac)/ Alt+U 让出(⇧⌘U 归「显示输出」)
  cursorRedo,
  // 语言功能 / 建议 / 扩展·收缩选区(BDD: src/__tests__/editor-language-commands/)
  'editor.action.formatDocument': formatDocument,
  'editor.action.rename': renameSymbol,
  'editor.action.revealDefinition': revealDefinition,
  'editor.action.quickFix': quickFix,
  'editor.action.marker.nextInFiles': nextProblem,
  'editor.action.triggerSuggest': startCompletionCommand,
  'editor.action.smartSelect.expand': expandSelection,
  'editor.action.smartSelect.shrink': shrinkSelection,
  // Emmet: 展开缩写(BDD: src/__tests__/editor-emmet/)
  'editor.emmet.action.expandAbbreviation': expandEmmetAbbreviation,
  // 查找 / 替换 / 查找下一个·上一个(when: editorFocus,查找面板里同样生效;BDD: src/__tests__/editor-find-keybindings/)
  'actions.find': openFindPanel,
  'editor.action.startFindReplaceAction': openReplacePanel,
  'editor.action.nextMatchFindAction': findNextMatch,
  'editor.action.previousMatchFindAction': findPreviousMatch,
  // 合并冲突接受 / 跳转(BDD: src/__tests__/editor-merge-conflict/)
  ...MERGE_CONFLICT_RUNNERS,
};

/**
 * basicSetup 键表里改由注册表分发的命令(其键从键表去掉):moveLineUp / moveLineDown / copyLineUp / copyLineDown(由
 * codemirror-line-operations 的同名命令取代)、toggleComment / toggleBlockComment / deleteLine / insertBlankLine /
 * cursorMatchingBracket / indentMore / indentLess / addCursorAbove /
 * addCursorBelow / undoSelection / redoSelection 由按 VSCode 语义改写的版本取代(见 RUNNERS),selectNextOccurrence / selectSelectionMatches 由分片的
 * addSelectionToNextFindMatch / selectHighlights 取代,selectLine / foldCode / unfoldCode / foldAll(⌃⌥[)/ unfoldAll(⌃⌥])由
 * expandLineSelection / foldEnclosing / unfoldAtSelectionStart / foldAllLevels / unfoldAllLevels 取代,openSearchPanel(⌘F)由 openFindPanel 取代,findNext / findPrevious(⌘G / F3)由
 * findNextMatch / findPreviousMatch 取代,selectParentSyntax(⌘I)由扩展选区(⌃⇧⌘→)取代 —— ⌘I 归触发建议(VSCode),
 * nextDiagnostic(F8)由 nextProblem(无诊断时提示)取代。
 */
export const ROUTED_KEYMAP_COMMANDS: ReadonlySet<Command> = new Set([
  ...Object.values(RUNNERS),
  moveLineUp,
  moveLineDown,
  copyLineUp,
  copyLineDown,
  toggleComment,
  toggleBlockComment,
  deleteLine,
  insertBlankLine,
  cursorMatchingBracket,
  indentMore,
  indentLess,
  addCursorAbove,
  addCursorBelow,
  undoSelection,
  redoSelection,
  selectNextOccurrence,
  selectSelectionMatches,
  selectLine,
  foldCode,
  unfoldCode,
  foldAll,
  unfoldAll,
  openSearchPanel,
  findNext,
  findPrevious,
  selectParentSyntax,
  nextDiagnosticCommand,
]);

/**
 * 只读编辑器里不执行的命令(VSCode 这些命令的 precondition 含 EditorContextKeys.writable):冲突比较左侧(磁盘版本)、搜索编辑器结果。
 * 多数 CodeMirror 命令本身也判 readOnly;补全 / Emmet / 重命名 / 快速修复等不判(或只弹「没有结果」提示),统一在这里挡住。
 */
const WRITABLE_ONLY: ReadonlySet<string> = new Set([
  'editor.action.commentLine',
  'editor.action.blockComment',
  'editor.action.moveLinesUpAction',
  'editor.action.moveLinesDownAction',
  'editor.action.copyLinesUpAction',
  'editor.action.copyLinesDownAction',
  'editor.action.deleteLines',
  'editor.action.insertLineAfter',
  'editor.action.insertLineBefore',
  'editor.action.indentLines',
  'editor.action.outdentLines',
  'editor.action.triggerSuggest',
  'editor.action.formatDocument',
  'editor.action.rename',
  'editor.action.quickFix',
  'editor.emmet.action.expandAbbreviation',
]);

function runTextCommand(id: string, view: EditorView): void {
  if (view.state.readOnly && WRITABLE_ONLY.has(id)) return;
  if (Object.hasOwn(RUNNERS, id)) RUNNERS[id]!(view);
}

const textEditorMarker = EditorView.editorAttributes.of({ [TEXT_EDITOR_ATTR]: '' });

/** 语言为 Markdown(源码模式;frontmatter 包装语言 yaml-frontmatter 只用于 Markdown)→ 另打 Markdown 标记(markdownEditorFocus)。 */
const MARKDOWN_LANGUAGE_NAMES: ReadonlySet<string> = new Set(['markdown', 'yaml-frontmatter']);
const markdownSourceMarker = EditorView.editorAttributes.of((view) =>
  MARKDOWN_LANGUAGE_NAMES.has(languageIdentity(view.state)?.name ?? '') ? { [MARKDOWN_SOURCE_ATTR]: '' } : null,
);

/**
 * 编辑器组之外接文本命令的 CodeMirror(冲突比较两侧、搜索编辑器结果)用:登记命令实现 + 文本编辑器标记(editorTextFocus /
 * editorFocus 成立,命令作用于获焦的视图,见 editor-text-commands)+ 命令依赖的状态。不带 Markdown 标记:⇧⌘V 切换预览等
 * markdownEditorFocus 命令作用于编辑器组的活动文件,不该从这些视图触发。
 */
export function textCommandTarget(): Extension {
  registerTextCommandRunner(runTextCommand, (dom) => EditorView.findFromDOM(dom));
  return [
    textEditorMarker,
    languageCommandsExtension,
    foldSelectionGuard,
    revealHiddenSelections,
    revealCursorAfterUnfold,
    foldAllPendingField,
    foldAllResume,
    cursorUndoStacks,
  ];
}

/** CodeEditor 的扩展:同 textCommandTarget,Markdown 源码另带标记(markdownEditorFocus)。 */
export function codeEditorTextCommands(): Extension {
  return [textCommandTarget(), markdownSourceMarker];
}
