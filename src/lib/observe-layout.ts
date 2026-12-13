// 订阅「影响某块区域尺寸 / 位置」的布局变化(VSCode 由 layoutService.onDidLayoutMainContainer 统一派发;用户 2026-12-02 决定暂不做
// 布局服务,各组件观察自己关心的元素):
//  - 窗口 resize(含界面缩放、全屏)→ 同步回调
//  - 不改窗口尺寸的布局变化(活动栏 / 状态栏显隐、相邻区域伸缩、内容折行)→ ResizeObserver 观察给定元素,合并到下一帧再回调:
//    回调里改尺寸不在 ResizeObserver 通知里同步发生(不触发 ResizeObserver 循环);结果不变时尺寸不再变,不会反复触发
// 用元素所在窗口的 ResizeObserver / requestAnimationFrame(popout 子窗的节点由子窗观察)。没有 ResizeObserver 的环境只听 resize。

/** 开始观察;返回取消函数。 */
export function observeLayout(
  win: Window,
  elements: readonly (Element | null | undefined)[],
  onLayout: () => void,
): () => void {
  win.addEventListener('resize', onLayout);
  let frame = 0;
  const RO = (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  const observer =
    typeof RO === 'function'
      ? new RO(() => {
          if (frame !== 0) return;
          frame = win.requestAnimationFrame(() => {
            frame = 0;
            onLayout();
          });
        })
      : undefined;
  for (const el of elements) {
    if (el) observer?.observe(el);
  }
  return () => {
    win.removeEventListener('resize', onLayout);
    observer?.disconnect();
    if (frame !== 0) win.cancelAnimationFrame(frame);
  };
}
