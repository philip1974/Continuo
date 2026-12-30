// 光标撤销 / 重做(⌘U cursorUndo / cursorRedo):只还原光标与选区(及当时的滚动位置),从不改文字。CodeMirror 的 undoSelection
// 走撤销历史:栈顶是文档修改时连文字一起撤掉(打字后按 ⌘U 撤掉刚打的字)。
// Ported from microsoft/vscode src/vs/editor/contrib/cursorUndo/browser/cursorUndo.ts(CursorUndoRedoController),MIT License,
// © Microsoft Corporation(见 LICENSE-3RD-PARTY.md):选区每变一次记下变化前的选区(与栈顶相同不重复记、最多 50 条、记新的清空
// 重做栈);文档内容一变两个栈都清空 —— 打字后 ⌘U 不做事。栈跟着视图(VSCode 跟着编辑器、换 model 清空;切 tab 重挂视图同样清空)。
// BDD: src/__tests__/editor-text-commands/

import { Annotation, EditorSelection, type Transaction } from '@codemirror/state';
import { ViewPlugin, type Command, type EditorView, type ViewUpdate } from '@codemirror/view';

/**
 * 同样的选区,但各光标不带目标列(goalColumn)且是新对象(加光标记的剩余列按选区对象记,见 codemirror-text-commands):VSCode
 * editor.setSelections → CursorState.fromModelSelections 设出的光标 leftoverVisibleColumns 为 0(⌘U 恢复、⌘D 加匹配 / 扩词)。
 */
export function withoutGoalColumns(selection: EditorSelection): EditorSelection {
  return EditorSelection.create(
    // 只去掉目标列:assoc / bidiLevel 照留(自动换行的折行点上光标归哪一视觉行不变)
    selection.ranges.map((r) => EditorSelection.range(r.anchor, r.head, undefined, r.bidiLevel ?? undefined, r.assoc)),
    selection.mainIndex,
  );
}

/**
 * 两个选区的光标位置(各 anchor / head 与主选区)是否相同,不比目标列:合并重叠选区时 CodeMirror 新建的选区丢了 goalColumn,
 * SelectionRange.eq 会判成变了;VSCode 光标状态相同就不发选区变化(_emitStateChangedIfNecessary),⌘U 也不记栈。
 */
export function sameCursorPositions(a: EditorSelection, b: EditorSelection): boolean {
  return (
    a.mainIndex === b.mainIndex &&
    a.ranges.length === b.ranges.length &&
    a.ranges.every((r, i) => r.anchor === b.ranges[i]!.anchor && r.head === b.ranges[i]!.head)
  );
}

interface StackElement {
  readonly selection: EditorSelection;
  readonly scrollTop: number;
  readonly scrollLeft: number;
}

const MAX_STACK = 50;
/** 光标撤销 / 重做自己派发的事务:不记进栈。 */
const cursorUndoRedo = Annotation.define<true>();

/** 事务是不是光标撤销 / 重做(⌘U)派发的。 */
export function isCursorUndoRedo(tr: Transaction): boolean {
  return tr.annotation(cursorUndoRedo) === true;
}

class CursorUndoStacks {
  undo: StackElement[] = [];
  redo: StackElement[] = [];

  constructor(private readonly view: EditorView) {}

  update(u: ViewUpdate): void {
    for (const tr of u.transactions) {
      if (tr.docChanged) {
        this.undo = [];
        this.redo = [];
        continue;
      }
      // 重做后补设选区的事务(codemirror-redo-selection)仍属那次重做:不当成一次光标移动
      if (!tr.selection || tr.annotation(cursorUndoRedo) || tr.isUserEvent('redo') || sameCursorPositions(tr.selection, tr.startState.selection)) continue;
      const prev = tr.startState.selection;
      const top = this.undo[this.undo.length - 1];
      if (top && sameCursorPositions(top.selection, prev)) continue;
      this.undo.push(this.snapshot(prev));
      this.redo = [];
      if (this.undo.length > MAX_STACK) this.undo.shift();
    }
  }

  snapshot(selection: EditorSelection): StackElement {
    const { scrollTop, scrollLeft } = this.view.scrollDOM;
    return { selection, scrollTop, scrollLeft };
  }

  apply(from: StackElement[], to: StackElement[]): boolean {
    const element = from.pop();
    if (!element) return false;
    to.push(this.snapshot(this.view.state.selection));
    this.view.dispatch({ selection: withoutGoalColumns(element.selection), annotations: cursorUndoRedo.of(true), userEvent: 'select' });
    this.view.scrollDOM.scrollTop = element.scrollTop;
    this.view.scrollDOM.scrollLeft = element.scrollLeft;
    return true;
  }
}

export const cursorUndoStacks = ViewPlugin.fromClass(CursorUndoStacks);

/** 光标撤销:栈空(含刚改过文字)时不做事。 */
export const cursorUndo: Command = (view) => {
  const stacks = view.plugin(cursorUndoStacks);
  if (!stacks) return false;
  return stacks.apply(stacks.undo, stacks.redo);
};

/** 光标重做。 */
export const cursorRedo: Command = (view) => {
  const stacks = view.plugin(cursorUndoStacks);
  if (!stacks) return false;
  return stacks.apply(stacks.redo, stacks.undo);
};
