// 撤销历史所在的 compartment(codeEditorBasicSetup 把 basicSetup 的 history() 放在这里)、清空撤销历史,以及「撤销栈里有重载压在
// 更早的步骤之上」的标记。单独成模块(只依赖 @codemirror/state):视图状态缓存(editor-view-state-cache,store 引用)也要处理缓存
// 状态的历史,不能为此引入整个 basicSetup。BDD: src/__tests__/editor-groups/

import { Compartment, StateEffect, StateField, type ChangeSet, type EditorState, type Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

export const historyCompartment = new Compartment();

const markReloadOverHistory = StateEffect.define<null>();

/**
 * 撤销栈里记着一次插入了内容的磁盘重载,且它之下还有更早的步骤。只在文档只开在一个组时允许:别的组之后删掉、又撤销回重载插入的
 * 内容时,重载这一步在本组栈里被映射成空、提前出栈,露出它之下「插回同一段内容」的旧步骤,本组再撤就把那段内容插第二遍(VSCode
 * 各编辑器共享一个撤销栈,不会出现)。与撤销历史同在 historyCompartment 里,清空历史时一并复位。
 */
const reloadOverHistory = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => value || tr.effects.some((e) => e.is(markReloadOverHistory)),
});

/** 放进 historyCompartment 的内容:basicSetup 的 history() + 上面的标记。 */
export function undoHistoryExtension(history: Extension): Extension {
  return [history, reloadOverHistory];
}

/** 记下重载时随事务带上:撤销栈里此后有一次重载压在更早的步骤之上。 */
export function markReloadOverEarlierHistory(): StateEffect<null> {
  return markReloadOverHistory.of(null);
}

/** 撤销栈里是否可能有插入了内容的重载压在更早的步骤之上(见 reloadOverHistory)。 */
export function hasReloadOverHistory(state: EditorState): boolean {
  return state.field(reloadOverHistory, false) === true;
}

/** 修改是否插入了内容(只删除的重载,撤销它只会插回,不会被别组的修改映射成空而提前出栈)。 */
export function insertsText(changes: ChangeSet): boolean {
  let inserts = false;
  changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
    if (toB > fromB) inserts = true;
  });
  return inserts;
}

/**
 * 去掉撤销 / 重做历史的状态(CodeMirror 无公开 API:history 字段移出配置再放回 → 重新创建为空)。配置不含该 compartment → 原样返回。
 * 用于另一编辑器组记下了磁盘重载、拆分出的新组(BDD: src/__tests__/editor-groups/)。
 */
export function withoutUndoHistory(state: EditorState): EditorState {
  const ext = historyCompartment.get(state);
  if (ext === undefined) return state;
  return state.update({ effects: historyCompartment.reconfigure([]) }).state.update({ effects: historyCompartment.reconfigure(ext) }).state;
}

/** 清空视图的撤销 / 重做历史(同 withoutUndoHistory;视图配置不含 codeEditorBasicSetup → no-op)。 */
export function clearUndoHistory(view: EditorView): void {
  const ext = historyCompartment.get(view.state);
  if (ext === undefined) return;
  view.dispatch({ effects: historyCompartment.reconfigure([]) });
  view.dispatch({ effects: historyCompartment.reconfigure(ext) });
}
