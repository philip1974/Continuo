// 撤销断点按编辑类型(VSCode EditOperationType):输入与删除不合成一步,行命令等其它编辑各自一步。BDD: src/__tests__/editor-undo-stops/
//
// CodeMirror 的 history() 把 500ms 内相邻的 `input.type` 与 `delete.*` 事务(以及不带 userEvent 的事务)合成一步,而且只看本次事务
// 是否可合并、不看上一步是什么:打 `abc` 马上退格 ⌘Z → `abc` 整个消失;打 `X` 马上 ⇧⌘K(delete.line)再 ⌘Z → 行回来但 `X` 也被撤;
// ⌘Enter 后马上打字会并进插入行那一步。VSCode 按编辑类型断开:输入 ↔ 向左删 ↔ 向右删之间、跨行删除之前压撤销点,其它编辑
// (行命令 / 注释 / 缩进 / 粘贴 …)前后都压撤销点。这里只加断点(isolateHistory),同类连续编辑仍按 CodeMirror 的 500ms 规则合并。
// Ported from microsoft/vscode src/vs/editor/common/cursor/cursorTypeEditOperations.ts(shouldPushStackElementBetween)、
// cursorDeleteOperations.ts(deleteLeft / deleteRight 的 shouldPushStackElementBefore),MIT License,© Microsoft Corporation
// (见 LICENSE-3RD-PARTY.md)。

import { EditorState, StateField, Transaction, type Extension } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';

/** 编辑类型(VSCode EditOperationType 的子集:输入不区分空格,见 README 刻意差异)。 */
type EditKind = 'typing' | 'deleteLeft' | 'deleteRight' | 'other';

/** 进撤销历史的改动事务的编辑类型;不进历史(addToHistory: false)/ 不改文档 / 撤销重做 → null。 */
function editKindOf(tr: Transaction): EditKind | null {
  if (!tr.docChanged || tr.annotation(Transaction.addToHistory) === false) return null;
  const event = tr.annotation(Transaction.userEvent);
  if (event !== undefined && /^(undo|redo)($|\.)/.test(event)) return null;
  if (event === undefined) return 'other';
  if (/^input\.type($|\.)/.test(event)) return 'typing';
  // 有选区时退格 / Delete(CodeMirror 记作 delete.selection)按向左删(VSCode deleteLeft 删选区同为 DeletingLeft)
  if (/^delete\.(backward|selection)($|\.)/.test(event)) return 'deleteLeft';
  if (/^delete\.forward($|\.)/.test(event)) return 'deleteRight';
  return 'other';
}

/** 上一次进撤销历史的改动的编辑类型(撤销 / 重做后为 other:VSCode 模型内容变化即把 prevEditOperationType 复位为 Other)。 */
const lastEditKind = StateField.define<EditKind>({
  create: () => 'other',
  update(value, tr) {
    if (!tr.docChanged) return value;
    return editKindOf(tr) ?? 'other';
  },
});

/** 删除是否跨行(删掉了换行):VSCode deleteLeft / deleteRight 遇跨行删除总在之前压撤销点。 */
function deletesLineBreak(tr: Transaction): boolean {
  let multiLine = false;
  tr.changes.iterChangedRanges((fromA, toA) => {
    if (!multiLine && toA > fromA && tr.startState.doc.lineAt(fromA).number !== tr.startState.doc.lineAt(toA).number) multiLine = true;
  });
  return multiLine;
}

const undoStopsByEditKind = EditorState.transactionExtender.of((tr) => {
  const kind = editKindOf(tr);
  if (kind === null) return null;
  // 其它编辑(行命令、注释、缩进、不带 userEvent 的程序修改 …)前后都断开(VSCode executeEdits 前后 pushUndoStop)
  if (kind === 'other') return { annotations: isolateHistory.of('full') };
  const prev = tr.startState.field(lastEditKind, false) ?? 'other';
  const stopBefore = prev !== kind || (kind !== 'typing' && deletesLineBreak(tr));
  return stopBefore ? { annotations: isolateHistory.of('before') } : null;
});

export const undoStops: Extension = [lastEditKind, undoStopsByEditKind];
