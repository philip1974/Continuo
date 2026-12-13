// 同组切换 dock 面板时保持各面板内容的滚动位置(VSCode:同组切换编辑器 / 视图,回来时视口原样)。
// BDD: src/__tests__/dock-panel-switch-keep-view/
//
// dockview 默认 renderer 'onlyWhenVisible':切到同组别的面板时把本面板内容 DOM 从文档卸下(React 组件仍挂着),
// 重新激活时再插回 —— 元素脱离文档期间布局盒被销毁,插回后 scrollTop / scrollLeft 归零(CodeMirror、Milkdown、
// 设置页等所有原生滚动容器都一样)。卸下发生在 dockview 派发隐藏事件之前,隐藏时已读不到滚动值,故平时在面板根上
// 以捕获阶段记下各滚动容器最近一次的位置,重新可见时(dockview 插回 DOM 后同步派发)写回。
// 不改 renderer 为 'always':它对隐藏面板用 display:none,滚动位置同样丢失,且所有面板常驻布局。
// 弹出到 popout 子窗 / 收回主窗(dockview 把组 DOM 搬到另一文档,同样归零,且不一定派发 scroll 事件)同理:location 变化、
// 搬家落定后(同 EditorPanel 的 microtask)写回。
// 标了 data-keep-scroll-bottom 的容器(正在跟随底部的输出面板 / 调试控制台)写回到底部:隐藏期间内容可能已增长。
// data-keep-scroll-bottom-once(输出面板隐藏期间换了通道)只在下一次写回时到底部一次,随即清除,之后照常写回记下的位置。
// 面板已是所在组的活动面板、组非活动时再激活它(「查看:显示输出」等):dockview openPanel → renderPanel 把内容 DOM 摘下再插回
//(同样归零),面板一直可见、不派发可见性事件 → 变为活动时写回被归零(0, 0)的容器;未归零的不动(可能是 scroll 事件尚未派发的程序滚动)。

export interface PanelVisibilitySource {
  readonly isVisible: boolean;
  onDidVisibilityChange(cb: (event: { readonly isVisible: boolean }) => void): { dispose(): void };
  onDidLocationChange?(cb: () => void): { dispose(): void };
  onDidActiveChange?(cb: (event: { readonly isActive: boolean }) => void): { dispose(): void };
}

const KEEP_SCROLL_BOTTOM = 'data-keep-scroll-bottom';
/** 一次性:下一次写回时滚到底部后清除(由使用方以 DOM 属性设置,不经 React 渲染,免得 React 状态与属性不同步)。 */
export const KEEP_SCROLL_BOTTOM_ONCE = 'data-keep-scroll-bottom-once';

interface ScrollPosition {
  readonly top: number;
  readonly left: number;
}

/** 在面板内容根上记录滚动位置、重新可见时恢复;返回注销函数。 */
export function keepScrollWhileHidden(root: HTMLElement, api: PanelVisibilitySource): () => void {
  const positions = new Map<Element, ScrollPosition>();
  let visible = api.isVisible;
  const onScroll = (event: Event): void => {
    const el = event.target as Element | null;
    // 隐藏期间 / 已脱离文档的元素(卸下前排队、卸下后才派发的滚动事件)读到的是归零后的值,不记
    if (!visible || el === null || el.nodeType !== 1 || !el.isConnected) return;
    if (!positions.has(el)) {
      // 已不在面板里的元素(切 tab / 切模式后卸载的旧编辑器)不再持有
      for (const old of positions.keys()) if (!root.contains(old)) positions.delete(old);
    }
    positions.set(el, { top: el.scrollTop, left: el.scrollLeft });
  };
  root.addEventListener('scroll', onScroll, { capture: true, passive: true });
  const restore = (onlyReset = false): void => {
    for (const [el, pos] of positions) {
      if (!root.contains(el)) {
        positions.delete(el);
        continue;
      }
      if (onlyReset && (el.scrollTop !== 0 || el.scrollLeft !== 0)) continue;
      if (el.scrollTop !== pos.top) el.scrollTop = pos.top;
      if (el.scrollLeft !== pos.left) el.scrollLeft = pos.left;
    }
    // 跟随底部的容器(不论是否记过位置:内容此前可能不满一屏、没有滚动过);一次性标记(data-keep-scroll-bottom-once)
    // 写回一次即清除。写回后的位置即为记下的位置:不足一屏时 scrollTop 不变、不派发 scroll 事件,不能留着旧位置下次写回。
    for (const el of root.querySelectorAll(`[${KEEP_SCROLL_BOTTOM}], [${KEEP_SCROLL_BOTTOM_ONCE}]`)) {
      el.scrollTop = el.scrollHeight;
      el.removeAttribute(KEEP_SCROLL_BOTTOM_ONCE);
      positions.set(el, { top: el.scrollTop, left: el.scrollLeft });
    }
  };
  const sub = api.onDidVisibilityChange(({ isVisible }) => {
    visible = isVisible;
    if (isVisible) restore();
  });
  let disposed = false;
  const locationSub = api.onDidLocationChange?.(() =>
    queueMicrotask(() => {
      if (!disposed && visible && root.isConnected) restore();
    }),
  );
  const activeSub = api.onDidActiveChange?.(({ isActive }) => {
    if (isActive && visible && root.isConnected) restore(true);
  });
  return () => {
    disposed = true;
    root.removeEventListener('scroll', onScroll, { capture: true });
    sub.dispose();
    locationSub?.dispose();
    activeSub?.dispose();
  };
}
