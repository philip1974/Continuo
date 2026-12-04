// 代码编辑器右键:在所在文档(主窗 / popout 子窗)的 <html> 上标记「这是代码编辑器的右键」,main 据此在原生编辑菜单里追加
// 转到定义(TS / JS,有语言服务)/ 更改所有匹配项 / 格式化文档(JSON)/ 命令面板(只读视图只有复制 / 命令面板;见 electron/shared/editor-context-menu),
// 并把光标移到右键处(不让 mac 右键选词)。装在代码编辑器、冲突比较两侧、搜索编辑器结果视图上。下一次任意右键开始时清掉未被 main
// 取走的标记(右键被别处 preventDefault、没有原生菜单时),不会串到之后在输入框上的右键。
// BDD: src/__tests__/edit-context-menu/

import { EditorSelection, EditorState, Facet, StateEffect, StateField } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { EDITOR_CONTEXT_MENU_ATTR, type EditorContextMenuKind } from '../../../electron/shared/editor-context-menu';
import { languageIdOf } from './codemirror-language-commands';
import { supportsGoToDefinition } from './codemirror-go-to-definition';

/**
 * 右键时的菜单种类:只读 → code-readonly(装了菜单的只读视图——冲突比较磁盘侧、搜索编辑器结果——都没有转到定义);有格式化程序(JSON)
 * → code-format;有转到定义(TS / JS)→ code-definition;否则 code。
 */
export function editorContextMenuKind(view: EditorView): EditorContextMenuKind {
  if (view.state.readOnly) return 'code-readonly';
  if (languageIdOf(view) === 'json') return 'code-format';
  return supportsGoToDefinition(view) ? 'code-definition' : 'code';
}

/**
 * mac Chromium 在 contextmenu 事件之后、弹原生菜单之前把 DOM 选区改成右键处的单词(Blink SelectionController::
 * UpdateSelectionForContextMenuEvent;VSCode contextmenu.ts 注释「on macOS it selects the word under the pointer (#234758)」——它对
 * contextmenu preventDefault 后自绘菜单,Continuo 用原生菜单不能这样做),CodeMirror 随后(selectionchange / 下一帧测量)读 DOM 选区,
 * 以 userEvent select / select.pointer 的单一选区事务改掉编辑器选区。右键后短时间内(KEEP_MS)这样的第一笔事务换成右键时定下的选区:
 * 选区不变,CodeMirror 发现 DOM 选区与之不同而把 DOM 写回。
 */
const KEEP_MS = 300;
const keepSelection = StateEffect.define<{ readonly selection: EditorSelection; readonly until: number } | null>();
const keptSelection = StateField.define<{ readonly selection: EditorSelection; readonly until: number } | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(keepSelection)) return e.value;
    return tr.docChanged ? null : value;
  },
});
const keepContextMenuSelection = EditorState.transactionFilter.of((tr) => {
  const kept = tr.startState.field(keptSelection, false);
  if (!kept || !tr.selection || tr.docChanged || tr.selection.ranges.length !== 1 || !tr.isUserEvent('select')) return tr;
  if (Date.now() > kept.until) return tr;
  return { selection: kept.selection, effects: keepSelection.of(null) };
});

/**
 * 右键位置不在任何选区内 → 光标移到右键处;在选区内 → 保留选区(VSCode contextmenu.ts _onContextMenu:菜单项作用于右键处),
 * 并挡住随后 mac 的右键选词(见上)。
 */
function moveCursorToContextMenuPosition(event: MouseEvent, view: EditorView): void {
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (pos === null) return;
  const inSelection = view.state.selection.ranges.some((r) => r.from <= pos && pos <= r.to);
  const selection = inSelection ? view.state.selection : EditorSelection.single(pos);
  view.dispatch({
    ...(inSelection ? {} : { selection, userEvent: 'select.pointer' }),
    effects: keepSelection.of({ selection, until: Date.now() + KEEP_MS }),
  });
}

/** 装了代码编辑器右键菜单的编辑器(键盘 ⇧F10 据此决定是否带编辑器项,见 codeEditorContextMenuKindOf)。 */
const codeEditorContextMenuEnabled = Facet.define<boolean, boolean>({ combine: (v) => v.some(Boolean) });

/** view 装了代码编辑器右键菜单 → 菜单种类;否则 null(普通可编辑元素菜单)。 */
export function codeEditorContextMenuKindOf(view: EditorView): EditorContextMenuKind | null {
  return view.state.facet(codeEditorContextMenuEnabled) ? editorContextMenuKind(view) : null;
}

const contextMenuObserver = EditorView.domEventObservers({
  contextmenu(event, view) {
    if (event.defaultPrevented) return;
    const doc = view.dom.ownerDocument;
    const root = doc.documentElement;
    const kind = editorContextMenuKind(view);
    moveCursorToContextMenuPosition(event, view);
    root.setAttribute(EDITOR_CONTEXT_MENU_ATTR, kind);
    // 本次事件的捕获阶段已过:这个监听只在下一次右键开始时触发
    doc.defaultView?.addEventListener('contextmenu', () => root.removeAttribute(EDITOR_CONTEXT_MENU_ATTR), {
      capture: true,
      once: true,
    });
  },
});

export const codeEditorContextMenuMarker = [
  contextMenuObserver,
  keptSelection,
  keepContextMenuSelection,
  codeEditorContextMenuEnabled.of(true),
];
