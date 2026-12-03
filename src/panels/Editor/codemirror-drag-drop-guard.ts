// 编辑器内部文本拖放落在被拖选区上不执行(VSCode DragAndDropController._onEditorMouseDrop:落点在被拖选区内(含首尾边)
// 不移动也不复制,选区保持;按住复制修饰键(mac ⌥,其它 Ctrl)时只允许放在选区首 / 尾边 —— 把内容复制到选区旁)。
// CodeMirror 内建 drop 对此照常执行:移动时选区塌缩且多一步撤销,复制时把选中文字插进自己中间。
// 只管从本编辑器拖起的文本(dragstart 记下被拖选区,同 CodeMirror draggedContent:主选区;拖可拖动的部件时不记);
// 文件拖放(codemirror-media-drop)与从别的编辑器拖来的文本不受影响。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/contrib/dnd/browser/dnd.ts(_onEditorMouseDrop 的落点判断)。
// BDD: src/__tests__/editor-mouse-multicursor/

import type { SelectionRange } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';

/** 这次放下是否移动(否则复制):同 CodeMirror 内建 drop 的判定(dragMovesSelection,默认 mac 不按 ⌥ / 其它不按 Ctrl)。 */
function dragMoves(view: EditorView, event: DragEvent): boolean {
  const facet = view.state.facet(EditorView.dragMovesSelection);
  if (facet.length > 0) return facet[0]!(event);
  return /Mac/.test(navigator.platform) ? !event.altKey : !event.ctrlKey;
}

/** 放在 pos 是否执行(纯函数;VSCode:不在被拖选区内,或复制且正好在首 / 尾边)。 */
export function dropAllowed(dragged: { readonly from: number; readonly to: number }, pos: number, copy: boolean): boolean {
  if (pos < dragged.from || pos > dragged.to) return true;
  return copy && (pos === dragged.from || pos === dragged.to);
}

export const dragDropGuard = ViewPlugin.fromClass(
  class {
    dragged: SelectionRange | null = null;
    update(update: ViewUpdate): void {
      if (this.dragged && update.docChanged) this.dragged = this.dragged.map(update.changes);
    }
  },
  {
    eventHandlers: {
      dragstart(event, view) {
        const target = event.target as HTMLElement | null;
        const main = view.state.selection.main;
        this.dragged = target?.draggable || main.empty ? null : main;
        return false;
      },
      dragend() {
        this.dragged = null;
        return false;
      },
      drop(event, view) {
        const dragged = this.dragged;
        this.dragged = null;
        if (!dragged || !event.dataTransfer || event.dataTransfer.files.length > 0 || view.state.readOnly) return false;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
        if (dropAllowed(dragged, pos, !dragMoves(view, event))) return false;
        return true; // 拦下内建 drop(CodeMirror 随后 preventDefault);选区不变
      },
    },
  },
);
