// Markdown 编辑视图里拖动选中文字落在被拖选区上不执行(同 CodeMirror 侧 codemirror-drag-drop-guard,规则复用其 dropAllowed):
// 落点在被拖选区内部不移动也不复制,选区保持;按住复制修饰键(mac ⌥,其它 Ctrl;ProseMirror dragCopies 同)时只允许放在首 / 尾边。
// ProseMirror 默认 drop(prosemirror-view input.ts handleDrop)对此照常执行:移动时先删再插(文档不变却多一步撤销),
// 复制时把选中文字插进自己中间。
// 只管从本视图拖起的文本选区(view.dragging 只在源视图上有;带 node 的是整块 / 节点拖动 —— Crepe 块手柄、可拖动节点 —— 不管,
// 由拖放指示线 / 默认落点处理);文件拖放与别的编辑器拖来的文字不受影响。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/contrib/dnd/browser/dnd.ts(_onEditorMouseDrop 的落点判断)。
// BDD: src/__tests__/milkdown-drag-drop/
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';
import { dropAllowed } from './codemirror-drag-drop-guard';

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
