// 切回 Markdown tab(同模式重挂)后按源码行锚点守住阅读位置。
//
// 卸载时记下的像素 scrollTop 在重挂时不可靠:本地图片经 IPC 异步读成 data URL(markdown-image-view),恢复那一刻尚无高度,
// 锚点上方每张图都少算几百像素 —— 落点偏到后面的节,图片加载完也不回位。VSCode Markdown 预览同样按源码行恢复,并等页面图片
// 加载完再滚到该行(extensions/markdown-language-features/preview-src/index.ts 的 doAfterImagesLoaded + scrollToRevealSourceLine)。
// Milkdown 的图片随时可能晚到,这里不等全部加载,而是在内容尺寸变化时按锚点重新对齐,直到:
//   - 用户操作(滚轮 / 指针按下 / 按键 / 触摸,含拖动滚动条 —— 不把用户拉回);
//   - 外来滚动(scrollTop 不是自己写的值且已偏离锚点:打开并定位 / 大纲跳转等);浏览器滚动锚定(overflow-anchor)随内容
//     撑高调整的滚动仍在锚点上,不算外来;
//   - 超时(MARKDOWN_SCROLL_HOLD_MS)。
// 同 CodeMirror 重启滚动恢复的「一次设定 + 有限自校正 + 用户操作即停」(见 codemirror-mode-anchor 的 restoredTopLineScrollHandler)。
// BDD: src/__tests__/editor-view-state/

/** 守住锚点的最长时间(ms)。 */
export const MARKDOWN_SCROLL_HOLD_MS = 3000;
/** 偏差在此以内视为已对齐(不写,免得亚像素来回抖动)。 */
const TOLERANCE_PX = 1;
const USER_EVENTS = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;

/**
 * 开始守住:立即对齐一次,之后滚动容器的内容元素尺寸变化时再对齐。deviation() = 锚点行当前位置相对期望位置的偏差(px;
 * 正数 = 需要把 scrollTop 加大这么多),量不到 → null(不动)。返回停止函数(卸载时调用)。
 */
export function holdScrollAnchor(scroller: HTMLElement, deviation: () => number | null, maxMs = MARKDOWN_SCROLL_HOLD_MS): () => void {
  let written: number | null = null;
  let stopped = false;
  const align = (): void => {
    if (stopped) return;
    const d = deviation();
    if (d === null || Math.abs(d) <= TOLERANCE_PX) return;
    scroller.scrollTop += d;
    written = scroller.scrollTop; // 读回(被夹到可滚范围内的实际值)
  };
  const onScroll = (): void => {
    if (written !== null && Math.abs(scroller.scrollTop - written) <= TOLERANCE_PX) return;
    const d = deviation();
    if (d === null || Math.abs(d) > TOLERANCE_PX) stop();
  };
  const win = scroller.ownerDocument.defaultView ?? window;
  const RO = (win as typeof window).ResizeObserver;
  const observer = RO ? new RO(() => align()) : null;
  for (const child of Array.from(scroller.children)) observer?.observe(child);
  const timer = win.setTimeout(() => stop(), maxMs);
  function stop(): void {
    if (stopped) return;
    stopped = true;
    observer?.disconnect();
    win.clearTimeout(timer);
    scroller.removeEventListener('scroll', onScroll);
    for (const type of USER_EVENTS) scroller.removeEventListener(type, stop, true);
  }
  scroller.addEventListener('scroll', onScroll);
  for (const type of USER_EVENTS) scroller.addEventListener(type, stop, { capture: true, passive: true });
  align();
  return stop;
}
