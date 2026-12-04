// 重做后的选区 = 那一步编辑完成时的选区(VSCode `src/vs/editor/common/model/editStack.ts`:pushEditOperation 每次编辑 —— 含并进
// 同一栈元素的 —— 记下 afterCursorState,SingleModelEditStackElement.redo 按它恢复光标)。CodeMirror history() 重做时用的是撤销
// 前的选区按改动映射的结果(编辑后没动过光标时):自动闭合 `f(|)` 重做成 `f()|`、行尾 ⇧⌘K 重做后光标到行首,接着输入写错位置。
// 这里按撤销历史事件(HistoryState.done / undone 的元素,不可变对象)记下编辑完成时的选区:编辑进历史(新一步或并进上一步)→ 记
// 当前选区;撤销 / 重做把记录从被弹出的事件转给新压入另一侧的事件。重做命令执行后若该步有记录 → 同一次派发里再设选区(不进历史)。
// 事件被映射替换(不进历史的修改)/ 编辑后移动过光标(CodeMirror 本就用编辑后的选区)时没有记录 → CodeMirror 原行为。
// BDD: src/__tests__/editor-undo-stops/

import { historyField, redo } from '@codemirror/commands';
import { Prec, StateField, Transaction, type EditorSelection, type EditorState, type Extension } from '@codemirror/state';
import { EditorView, type Command } from '@codemirror/view';

interface BranchTops {
  readonly done: object | undefined;
  readonly undone: object | undefined;
}

/** 撤销历史两个分支的栈顶事件(CodeMirror 内部结构 HistoryState.done / undone;结构不符 → null,退回原行为)。 */
function branchTops(state: EditorState): BranchTops | null {
  const h = state.field(historyField, false) as { done?: unknown; undone?: unknown } | undefined;
  if (!h || !Array.isArray(h.done) || !Array.isArray(h.undone)) return null;
  return { done: h.done[h.done.length - 1] as object | undefined, undone: h.undone[h.undone.length - 1] as object | undefined };
}

/** 历史事件 → 该步编辑完成时的选区(键是不可变的事件对象,只增不改,各状态共用一份)。 */
const editSelections = StateField.define<WeakMap<object, EditorSelection>>({
  create: () => new WeakMap(),
  update(map, tr) {
    const before = branchTops(tr.startState);
    const after = branchTops(tr.state);
    if (!before || !after) return map;
    const event = tr.annotation(Transaction.userEvent);
    if (event === 'undo' || event === 'redo') {
      if (!tr.docChanged) return map;
      const [popped, pushed, prevPushed] = event === 'undo' ? [before.done, after.undone, before.undone] : [before.undone, after.done, before.done];
      const selection = popped && map.get(popped);
      if (selection && pushed && pushed !== prevPushed) map.set(pushed, selection);
    } else if (tr.docChanged && after.done && after.done !== before.done && tr.annotation(Transaction.addToHistory) !== false) {
      map.set(after.done, tr.state.selection);
    }
    return map;
  },
});

/** 重做(@codemirror/commands redo),选区用该步编辑完成时的选区。所有重做入口(键表、beforeinput、菜单 / 命令分派)都用它。 */
export const redoWithEditSelection: Command = (view) => {
  const top = branchTops(view.state)?.undone;
  const selection = top ? view.state.field(editSelections, false)?.get(top) : undefined;
  if (!selection) return redo(view);
  return redo({
    state: view.state,
    dispatch: (tr) => {
      if (selection.ranges.some((r) => r.to > tr.state.doc.length)) return view.dispatch(tr);
      // userEvent redo:仍属这次重做(光标撤销栈不把中间选区当一次光标移动)
      const fix = tr.state.update({ selection, scrollIntoView: true, userEvent: 'redo', annotations: Transaction.addToHistory.of(false) });
      view.dispatch([tr, fix]);
    },
  });
};

/** 随 history() 放进 historyCompartment:记录 + 原生撤销管理器的 historyRedo 也走 redoWithEditSelection(排在 history() 自己的处理器前)。 */
export const redoSelectionExtension: Extension = [
  editSelections,
  Prec.high(
    EditorView.domEventHandlers({
      beforeinput(e, view) {
        if (e.inputType !== 'historyRedo') return false;
        e.preventDefault();
        return redoWithEditSelection(view);
      },
    }),
  ),
];
