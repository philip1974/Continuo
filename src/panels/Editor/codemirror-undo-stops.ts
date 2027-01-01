// 撤销断点按编辑类型(VSCode EditOperationType):输入与删除不合成一步,行命令等其它编辑各自一步。BDD: src/__tests__/editor-undo-stops/
//
// CodeMirror 的 history() 把 500ms 内相邻的 `input.type` 与 `delete.*` 事务(以及不带 userEvent 的事务)合成一步,而且只看本次事务
// 是否可合并、不看上一步是什么:打 `abc` 马上退格 ⌘Z → `abc` 整个消失;打 `X` 马上 ⇧⌘K(delete.line)再 ⌘Z → 行回来但 `X` 也被撤;
// ⌘Enter 后马上打字会并进插入行那一步。VSCode 按编辑类型断开:输入 ↔ 向左删 ↔ 向右删之间、跨行删除之前压撤销点,其它编辑
// (行命令 / 注释 / 缩进 / 粘贴 …)前后都压撤销点;回车与自动闭合算输入但总在之前压撤销点。这里只加断点(isolateHistory),同类
// 连续编辑仍按 CodeMirror 的 500ms 规则合并。
// Ported from microsoft/vscode src/vs/editor/common/cursor/cursorTypeEditOperations.ts(shouldPushStackElementBetween、
// EnterOperation / AutoClosingOpenCharTypeOperation 的 TypingOther + shouldPushStackElementBefore)、
// cursorDeleteOperations.ts(deleteLeft / deleteRight 的 shouldPushStackElementBefore),MIT License,© Microsoft Corporation
// (见 LICENSE-3RD-PARTY.md)。

import { Annotation, EditorState, StateField, Transaction, type EditorSelection, type Extension } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import type { Command } from '@codemirror/view';

/** 编辑类型(VSCode EditOperationType 的子集:输入不区分空格,见 README 刻意差异)。 */
type EditKind = 'typing' | 'deleteLeft' | 'deleteRight' | 'other';

/** 正在执行的向右删除命令层数(asDeleteRight 包装;命令同步派发事务,期间的 delete.selection 算向右删)。 */
let deletingRight = 0;

/**
 * 把向右删除命令(Delete / ⌥⌦ …)标成向右删:CodeMirror 有选区时退格与 Delete 都记作 delete.selection,VSCode deleteRight
 * 删选区属 DeletingRight。
 */
export function asDeleteRight(command: Command): Command {
  return (view) => {
    deletingRight++;
    try {
      return command(view);
    } finally {
      deletingRight--;
    }
  };
}

/** 这次事务插入的文字里有没有换行。 */
function insertsLineBreak(tr: Transaction): boolean {
  let found = false;
  tr.changes.iterChanges((_fa, _ta, _fb, _tb, text) => {
    if (!found && text.lines > 1) found = true;
  });
  return found;
}

/** 输入时自动补了右括号 / 引号(插入的文字里光标落在中间:CodeMirror closeBrackets 插入 `()` 光标在两者之间)。 */
function autoClosesPair(tr: Transaction): boolean {
  let found = false;
  tr.changes.iterChanges((_fa, _ta, fromB, toB) => {
    if (!found && toB - fromB > 1) found = tr.newSelection.ranges.some((r) => r.empty && r.head > fromB && r.head < toB);
  });
  return found;
}

type EditInfo = { kind: EditKind; stopBefore: boolean };

/** 进撤销历史的改动事务的编辑类型(及是否总在之前断开);不进历史(addToHistory: false)/ 不改文档 / 撤销重做 → null。 */
function editInfoOf(tr: Transaction): EditInfo | null {
  if (!tr.docChanged || tr.annotation(Transaction.addToHistory) === false) return null;
  const event = tr.annotation(Transaction.userEvent);
  if (event !== undefined && /^(undo|redo)($|\.)/.test(event)) return null;
  if (event === undefined) return { kind: 'other', stopBefore: true };
  // 输入;自动闭合的左括号 / 引号总在之前断开(VSCode AutoClosingOpenCharTypeOperation:TypingOther,shouldPushStackElementBefore)
  if (/^input\.type($|\.)/.test(event)) return { kind: 'typing', stopBefore: autoClosesPair(tr) };
  // 回车(insertNewlineAndIndent / Markdown 续行等记作 input 且插入换行):VSCode EnterOperation 为 TypingOther,之前断开、之后的
  // 输入与之合并。同记作 input 的插入 tab(insertTab)仍算其它(VSCode Tab 前后 pushUndoStop)
  if (event === 'input' && insertsLineBreak(tr)) return { kind: 'typing', stopBefore: true };
  // 成对删除自动闭合的一对(`(|)` 退格删掉两个):总在之前断开(VSCode deleteLeft 走 _runAutoClosingPairDelete 时 shouldPushStackElementBefore)
  if (/^delete\.backward($|\.)/.test(event)) return { kind: 'deleteLeft', stopBefore: deletesBracketPair(tr) };
  if (/^delete\.forward($|\.)/.test(event)) return { kind: 'deleteRight', stopBefore: false };
  // 有选区时的删除(delete.selection):向右删除命令(asDeleteRight)删的算向右删,退格删的算向左删(VSCode deleteRight / deleteLeft)
  if (/^delete\.selection($|\.)/.test(event)) return { kind: deletingRight > 0 ? 'deleteRight' : 'deleteLeft', stopBefore: false };
  return { kind: 'other', stopBefore: true };
}

/** 事务的编辑类型(transactionExtender 算好记在事务上,lastEditKind 读它,不再重算)。 */
const editKindAnnotation = Annotation.define<EditKind>();

/** 上一次进撤销历史的改动的编辑类型(撤销 / 重做后为 other:VSCode 模型内容变化即把 prevEditOperationType 复位为 Other)。 */
const lastEditKind = StateField.define<EditKind>({
  create: () => 'other',
  update(value, tr) {
    if (!tr.docChanged) return value;
    return tr.annotation(editKindAnnotation) ?? 'other';
  },
});

/**
 * 退格是否成对删掉了一对括号 / 引号:每个光标都是空的、夹在一对里,且改动正好删掉这些对(closeBrackets deleteBracketPair;
 * VSCode isAutoClosingPairDelete 要每个光标都在一对中间)。按选区逐个判断:相邻两处删除在 ChangeSet 里会并成一段。
 */
function deletesBracketPair(tr: Transaction): boolean {
  const { doc, selection } = tr.startState;
  const pairs: [number, number][] = [];
  for (const r of selection.ranges) {
    if (!r.empty || r.head === 0 || r.head >= doc.length) return false;
    if (!/^(\(\)|\[\]|\{\}|''|""|``|<>)$/.test(doc.sliceString(r.head - 1, r.head + 1))) return false;
    pairs.push([r.head - 1, r.head + 1]);
  }
  const deleted: [number, number][] = [];
  let inserted = false;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
    if (text.length > 0) inserted = true;
    if (toA > fromA) deleted.push([fromA, toA]);
  });
  if (inserted) return false;
  const total = deleted.reduce((n, [f, t]) => n + t - f, 0);
  return total === 2 * pairs.length && pairs.every(([f, t]) => deleted.some(([df, dt]) => df <= f && t <= dt));
}

/** 删除是否跨行(删掉了换行):VSCode deleteLeft / deleteRight 遇跨行删除总在之前压撤销点。 */
function deletesLineBreak(tr: Transaction): boolean {
  let multiLine = false;
  tr.changes.iterChangedRanges((fromA, toA) => {
    if (!multiLine && toA > fromA && tr.startState.doc.lineAt(fromA).number !== tr.startState.doc.lineAt(toA).number) multiLine = true;
  });
  return multiLine;
}

const undoStopsByEditKind = EditorState.transactionExtender.of((tr) => {
  const info = editInfoOf(tr);
  if (info === null) return null;
  const { kind } = info;
  // 其它编辑(行命令、注释、缩进、不带 userEvent 的程序修改 …)前后都断开(VSCode executeEdits 前后 pushUndoStop)
  if (kind === 'other') return { annotations: [editKindAnnotation.of(kind), isolateHistory.of('full')] };
  const prev = tr.startState.field(lastEditKind, false) ?? 'other';
  const stopBefore = info.stopBefore || prev !== kind || (kind !== 'typing' && deletesLineBreak(tr));
  return { annotations: stopBefore ? [editKindAnnotation.of(kind), isolateHistory.of('before')] : editKindAnnotation.of(kind) };
});

/**
 * 撤销 / 重做恢复出的选区对象(之后选区或文档再变即清空)。CodeMirror 历史把当时的选区对象连同 goalColumn 原样恢复(且以
 * filter: false 派发,事务过滤器改不了);VSCode 撤销 / 重做后用 CursorState.fromModelSelections 重设光标,leftoverVisibleColumns 为 0。
 */
const historyRestoredSelection = StateField.define<EditorSelection | null>({
  create: () => null,
  update(value, tr) {
    if (tr.isUserEvent('undo') || tr.isUserEvent('redo')) return tr.selection ? tr.newSelection : value;
    return tr.selection || tr.docChanged ? null : value;
  },
});

/** 当前选区是撤销 / 重做刚恢复的(其目标列不该再用,同 VSCode 剩余列为 0)。 */
export function selectionRestoredByHistory(state: EditorState): boolean {
  return state.field(historyRestoredSelection, false) === state.selection;
}

export const undoStops: Extension = [lastEditKind, undoStopsByEditKind, historyRestoredSelection];
