// 各差异 tab(按原 tab id)挂着的「你的版本」视图(ConflictDiffPanel 登记;撤销 / 重做在差异 tab 活动时作用于它,
// 见 shell/menu-commands runActiveEditorUndoRedo;BDD: src/__tests__/app-menu-bar/ 第 6 条)。
import type { EditorView } from '@codemirror/view';
import { conflictDiffParamsOf } from './conflict-diff-constants';

const mineViews = new Map<string, EditorView>();

/** 登记差异 tab 的「你的版本」视图;返回注销函数(换布局重建时新视图先登记也不被旧的注销冲掉)。 */
export function registerConflictDiffMineView(tabId: string, view: EditorView): () => void {
  mineViews.set(tabId, view);
  return () => {
    if (mineViews.get(tabId) === view) mineViews.delete(tabId);
  };
}

/**
 * 差异 tab 面板的「你的版本」视图(VSCode codeEditorService.getActiveCodeEditor 对差异编辑器返回 modified 一侧);
 * 不是差异 tab / 视图未挂载(读盘中、过大)→ undefined。
 */
export function conflictDiffMineViewOf(panel: Parameters<typeof conflictDiffParamsOf>[0]): EditorView | undefined {
  const params = conflictDiffParamsOf(panel);
  return params ? mineViews.get(params.tabId) : undefined;
}
