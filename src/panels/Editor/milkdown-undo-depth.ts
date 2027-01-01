// Markdown 编辑模式的撤销栈不限步数(VSCode undoRedoService 无上限;prosemirror-history 默认 depth 100,更早的修改被丢、
// 撤不回打开时的内容)。同代码编辑器(codemirror-basic-setup 的 unlimitedUndoHistory)。BDD: src/__tests__/editor-undo-stops/
import type { Crepe } from '@milkdown/crepe';
import { historyProviderConfig } from '@milkdown/kit/plugin/history';

export function configureUnlimitedUndo(crepe: Crepe): void {
  crepe.editor.config((ctx) => {
    ctx.update(historyProviderConfig.key, (prev) => ({ ...prev, depth: Number.POSITIVE_INFINITY }));
  });
}
