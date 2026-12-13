// Markdown 编辑视图里拖动选中文字落在被拖选区上不执行(同 CodeMirror 侧 codemirror-drag-drop-guard,规则复用其 dropAllowed):
// 落点在被拖选区内部不移动也不复制,选区保持;按住复制修饰键(mac ⌥,其它 Ctrl;ProseMirror dragCopies 同)时只允许放在首 / 尾边。
// ProseMirror 默认 drop(prosemirror-view input.ts handleDrop)对此照常执行:移动时先删再插(文档不变却多一步撤销),
// 复制时把选中文字插进自己中间。
// 只管从本视图拖起的文本选区(view.dragging 只在源视图上有;带 node 的是整块 / 节点拖动 —— Crepe 块手柄、可拖动节点 —— 不管,
// 由拖放指示线 / 默认落点处理);文件拖放与别的编辑器拖来的文字不受影响。
// 落点在代码块里时 drop 不经 ProseMirror(Crepe 代码块节点视图 stopEvent 恒 true,事件交给内嵌 CodeMirror;它的 dragDropGuard 只认
// 本 CodeMirror 发起的拖动,内建 drop 把 Markdown 源码当外部文字只插不删)—— 由 codeBlockDragDropGuard 在内嵌 CodeMirror 上接管,
// 规则同上;执行时按 ProseMirror 默认 drop 的顺序(移动先删选区、再在映射后的落点插入、选中插入内容、一个撤销步骤),插入的是
// 切片的纯文本(代码块只收文本;块间同 ProseMirror 默认纯文本序列化 textBetween(…, '\n\n'));若移动的删除把目标代码块并进了
// 起点块(选区起点在代码块前、终点在代码块里),映射后的落点已不在代码块,改按 ProseMirror 默认 replaceRange 结构化插入切片。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/contrib/dnd/browser/dnd.ts(_onEditorMouseDrop 的落点判断)。
// BDD: src/__tests__/milkdown-drag-drop/
import type { Editor } from '@milkdown/kit/core';
import { codeBlockConfig } from '@milkdown/kit/component/code-block';
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import type { Slice } from '@milkdown/kit/prose/model';
import type { EditorView as PmView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { EditorView } from '@codemirror/view';
import { dropAllowed } from './codemirror-drag-drop-guard';
import { codeBlockHost } from './milkdown-code-block-options';

export const milkdownDragDropGuard = $prose(
  () =>
    new Plugin({
      key: new PluginKey('continuoDragDropGuard'),
      props: {
        handleDrop(view, event, _slice, moved) {
          const dragging = view.dragging as { node?: unknown } | null;
          if (!dragging || dragging.node || !event.dataTransfer || event.dataTransfer.files.length > 0) return false;
          const { from, to, empty } = view.state.selection;
          if (empty) return false;
          const pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (!pos || dropAllowed({ from, to }, pos.pos, !moved)) return false;
          return true; // ProseMirror 随后 preventDefault,不产生事务;选区不变
        },
      },
    }),
);

/** ProseMirror 拖动这次放下是否移动(同 prosemirror-view input.ts dragMoves:dragCopies 属性,否则 mac 不按 ⌥ / 其它不按 Ctrl)。 */
function pmDragMoves(view: PmView, event: DragEvent): boolean {
  let copy: boolean | undefined;
  view.someProp('dragCopies', (test) => {
    copy = copy || test(event);
  });
  return copy !== undefined ? !copy : !(/Mac/.test(navigator.platform) ? event.altKey : event.ctrlKey);
}

/** 代码块内嵌 CodeMirror 上:接管从所属 ProseMirror 视图拖起的选中文字的 drop(见文件头)。 */
export const codeBlockDragDropGuard = EditorView.domEventHandlers({
  drop(event, cm) {
    const host = codeBlockHost(cm);
    const pm = host?.pm;
    const dragging = pm?.dragging as { slice: Slice; node?: unknown } | null | undefined;
    if (!host || !pm || !dragging || dragging.node || !pm.editable || !event.dataTransfer || event.dataTransfer.files.length > 0) {
      return false;
    }
    pm.dragging = null; // 同 ProseMirror drop:放下即结束拖动
    const { selection } = pm.state;
    const pos = host.start + cm.posAtCoords({ x: event.clientX, y: event.clientY }, false);
    const move = pmDragMoves(pm, event);
    if (!dropAllowed(selection, pos, !move)) return true; // 拦下 CodeMirror 内建 drop(随后 preventDefault);选区不变
    const { content } = dragging.slice;
    const text = content.textBetween(0, content.size, '\n\n');
    if (!text) return true;
    const tr = pm.state.tr;
    if (move) tr.deleteSelection();
    const at = tr.mapping.map(pos);
    if (tr.doc.resolve(at).parent.type.spec.code) {
      tr.replaceWith(at, at, pm.state.schema.text(text));
      tr.setSelection(TextSelection.create(tr.doc, at, at + text.length));
    } else {
      // 被拖选区起点在代码块前、终点在代码块里:删除把代码块剩余部分并进起点块,落点已不在代码块 —— 同 ProseMirror 默认 drop
      // 结构化插入切片(replaceRange)并选中插入内容
      tr.replaceRange(at, at, dragging.slice);
      let end = tr.mapping.map(pos);
      tr.mapping.maps[tr.mapping.maps.length - 1]!.forEach((_from, _to, _newFrom, newTo) => (end = newTo));
      tr.setSelection(TextSelection.between(tr.doc.resolve(at), tr.doc.resolve(end)));
    }
    pm.focus();
    pm.dispatch(tr.setMeta('uiEvent', 'drop'));
    return true;
  },
});

/** 把 codeBlockDragDropGuard 追加到 Crepe 代码块的 CodeMirror 扩展(创建前调用)。 */
export function installCodeBlockDragDropGuard(editor: Editor): void {
  editor.config((ctx) => {
    ctx.update(codeBlockConfig.key, (prev) => ({ ...prev, extensions: [...prev.extensions, codeBlockDragDropGuard] }));
  });
}
