// 列表 / 树键盘移动焦点后的最小 reveal(VSCode listWidget.ts List.reveal 不带 relativeTop 的分支):只对最近的可滚动祖先做最小滚动 ——
// 行在视口上方(或比视口高)→ 行顶贴上沿;行在视口下方 → 行底贴下沿;已完全可见、或已同时越过上下沿 → 不滚。
// 浏览器原生 focus 滚动不是最小的(完全不可见时居中;元素比视口高时不滚),且按整个元素(树节点含展开的子节点)计算,
// 所以调用方用 focus({ preventScroll: true }) 再以「行自身」的矩形调用本函数。
// Ported from microsoft/vscode src/vs/base/browser/ui/list/listWidget.ts(List.reveal;MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md)

/** 最近的可滚动(overflow-y 为 auto / scroll / overlay 且内容溢出)祖先。 */
function scrollParentOf(el: HTMLElement): HTMLElement | null {
  const win = el.ownerDocument.defaultView;
  if (!win) return null;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = win.getComputedStyle(p);
    if ((overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') && p.scrollHeight > p.clientHeight) {
      return p;
    }
  }
  return null;
}

export function revealInScrollParent(row: HTMLElement): void {
  const container = scrollParentOf(row);
  if (!container) return;
  const viewTop = container.getBoundingClientRect().top + container.clientTop;
  const renderHeight = container.clientHeight;
  const rect = row.getBoundingClientRect();
  // 换算到 VSCode 的坐标:elementTop / scrollTop 都相对内容顶部
  const scrollTop = container.scrollTop;
  const elementTop = rect.top - viewTop + scrollTop;
  const elementHeight = rect.height;
  const viewItemBottom = elementTop + elementHeight;
  const scrollBottom = scrollTop + renderHeight;
  if (elementTop < scrollTop && viewItemBottom >= scrollBottom) {
    // 已越过上下沿(行比视口高且铺满):不滚
  } else if (elementTop < scrollTop || (viewItemBottom >= scrollBottom && elementHeight >= renderHeight)) {
    container.scrollTop = elementTop;
  } else if (viewItemBottom >= scrollBottom) {
    container.scrollTop = viewItemBottom - renderHeight;
  }
}
