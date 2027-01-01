// 撤销历史所在的 compartment(codeEditorBasicSetup 把 basicSetup 的 history() 放在这里)、清空撤销历史,以及「撤销 / 重做栈里记着
// 一次重载」的标记。单独成模块(只依赖 @codemirror/state):视图状态缓存(editor-view-state-cache,store 引用)也要处理缓存
// 状态的历史,不能为此引入整个 basicSetup。BDD: src/__tests__/editor-groups/

import { Compartment, StateEffect, StateField, type ChangeSet, type EditorState, type Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

export const historyCompartment = new Compartment();

type Ranges = readonly (readonly [from: number, to: number])[];

const markReloadInHistory = StateEffect.define<Ranges>();

/** 记下的区段多于此 → 合成一个包住它们的区段(只会多清、不会漏清;挡住每次输入都映射上万个区段)。 */
const RELOAD_RANGES_MAX = 64;

/**
 * 撤销 / 重做栈里记着的磁盘重载 / 还原改动落在哪里(随之后的每次修改映射到当前文档;被删掉的收成一点)。重载 / 还原是按内容差异
 * 算出的修改,不是谁真的敲出来的,差异在重复内容里的落点有歧义(`ab` → `abab` 插的是前一个还是后一个 `ab`,`[a][b]` → `[a][c][b]`
 * 插的是 `[c]` 还是 `c][`):文档开在别的组时,别的组之后删掉 / 改动了紧挨着或压着这些区段的文字,本组的重载这一步按位置映射,撤 /
 * 重做时可能删掉用户原有的文字、拆开别的内容(第 92 轮审计:`ab` → `abab`,别组删掉第二个 `ab`,本组 ⌘Z 得 `\n`)。归一化落点
 *(取最靠后的)挡不住所有写法,故别的组的修改碰到这些区段时,记着重载的组清空撤销历史(clearIfReloadTouched;VSCode 各编辑器共享
 * 一个撤销栈,撤重载前必先撤别的编辑器之后的修改,不会出现)。别的组改的是别处 → 撤重载照常只撤它改的那几处,更早的历史照常保留。
 * 与撤销历史同在 historyCompartment 里,清空历史时一并复位。
 */
const reloadRanges = StateField.define<Ranges>({
  create: () => [],
  update: (value, tr) => {
    let next = value;
    if (tr.docChanged && next.length > 0) next = next.map(([f, t]) => [tr.changes.mapPos(f, -1), tr.changes.mapPos(t, 1)] as const);
    for (const e of tr.effects) if (e.is(markReloadInHistory)) next = [...next, ...e.value];
    if (next.length > RELOAD_RANGES_MAX) {
      // 逐个比(不用 Math.min(...数组)):差异有十几万处时展开成实参会栈溢出 —— 重载 / 「不保存」关闭直接抛错
      let from = Infinity;
      let to = -Infinity;
      for (const r of next) {
        if (r[0] < from) from = r[0];
        if (r[1] > to) to = r[1];
      }
      next = [[from, to]];
    }
    return next;
  },
});

/** 放进 historyCompartment 的内容:basicSetup 的 history() + 上面的区段。 */
export function undoHistoryExtension(history: Extension): Extension {
  return [history, reloadRanges];
}

/** 把重载 / 还原(修改 changes)记入撤销栈时随事务带上:记下它改动的区段(修改后的文档坐标,见 reloadRanges)。 */
export function markReloadInUndoHistory(changes: ChangeSet): StateEffect<Ranges> {
  const ranges: [number, number][] = [];
  changes.iterChangedRanges((_fromA, _toA, fromB, toB) => void ranges.push([fromB, toB]));
  return markReloadInHistory.of(ranges);
}

/** 别的组的修改 changes(state 的文档坐标)是否碰到(压着 / 紧挨着)state 撤销栈里重载改动的区段(见 reloadRanges)。 */
export function reloadTouchedBy(state: EditorState, changes: ChangeSet): boolean {
  const ranges = state.field(reloadRanges, false);
  if (!ranges || ranges.length === 0) return false;
  let touched = false;
  changes.iterChangedRanges((fromA, toA) => {
    if (!touched) touched = ranges.some(([f, t]) => fromA <= t && toA >= f);
  });
  return touched;
}

/** 别的组的修改 changes 刚套进 before 得到 after:碰到了重载改动的区段 → 去掉 after 的撤销历史(见 reloadRanges),否则原样。 */
export function withoutHistoryIfReloadTouched(before: EditorState, changes: ChangeSet, after: EditorState): EditorState {
  return reloadTouchedBy(before, changes) ? withoutUndoHistory(after) : after;
}

/** 视图把别的组的修改 changes 套进来(apply 派发)前后:碰到了重载改动的区段 → 清空撤销历史(同 withoutHistoryIfReloadTouched)。 */
export function clearIfReloadTouched(view: EditorView, changes: ChangeSet, apply: () => void): void {
  const touched = reloadTouchedBy(view.state, changes);
  apply();
  if (touched) clearUndoHistory(view);
}

/**
 * 去掉撤销 / 重做历史的状态(CodeMirror 无公开 API:history 字段移出配置再放回 → 重新创建为空)。配置不含该 compartment → 原样返回。
 * 用于另一编辑器组记下了磁盘重载、拆分出的新组、别的组的修改到来时记着重载的组(BDD: src/__tests__/editor-groups/)。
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
