// 「在视口外才滚到靠上」的目标滚动位置(大纲单击 / Enter 定位标题;源码 CodeMirror 与编辑 / 预览 Milkdown 共用)。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/browser/viewParts/viewLines/viewLines.ts `_computeScrollTopToRevealRange`(VerticalRevealType.NearTopIfOutsideViewport;
// 大纲 reveal 经 documentSymbolEditor.ts 以 TextEditorSelectionRevealType.NearTopIfOutsideViewport 打开)。
// BDD: src/__tests__/markdown-outline/

/**
 * 定位标题时的滚动方式:center = Quick Open `@`(VSCode revealRangeInCenter,总居中);nearTopIfOutside = 大纲
 *(视口内不滚,外面滚到靠上)。
 */
export type SymbolRevealType = 'center' | 'nearTopIfOutside';

/**
 * 定位标题时光标怎么放:none = 选择器预览(VSCode 预览只滚动 + 高亮,不移光标);start = 标题开头;section = 选中整节
 *(大纲双击,VSCode documentSymbolsOutline.reveal(select) 选中 symbol.range)。
 */
export type SymbolSelectType = 'none' | 'start' | 'section';

/**
 * 坐标同一参照系(滚动内容坐标):视口 [viewportTop, viewportTop + viewportHeight),目标框 [boxTop, boxBottom)。
 * 整框已在视口内 → null(不滚);框比视口高 → 框顶对齐视口顶;否则框上方留 max(5 行, 视口 20%) 的空隙,但不把框底推出视口。
 */
export function nearTopIfOutsideScrollTop(
  viewportTop: number,
  viewportHeight: number,
  boxTop: number,
  boxBottom: number,
  lineHeight: number,
): number | null {
  if (viewportTop <= boxTop && boxBottom <= viewportTop + viewportHeight) return null;
  if (boxBottom - boxTop > viewportHeight) return Math.max(0, boxTop);
  const desiredGapAbove = Math.max(5 * lineHeight, viewportHeight * 0.2);
  return Math.max(0, boxBottom - viewportHeight, boxTop - desiredGapAbove);
}
