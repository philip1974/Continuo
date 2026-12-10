// 工具条式区域的 roving tabindex + 方向键移动(VSCode ActionBar / 状态栏):整个区域只有一个 Tab 停靠点(当前项 tabindex=0,
// 其余 -1),区域内用方向键 / Home / End 在项之间移动(循环)。项 = 区域里可见、未禁用的按钮 / 链接;项由子组件各自渲染、
// 随时增减(插件状态栏项、ribbon)→ MutationObserver 对账,只改 tabindex 属性(不在观察的属性里,不会自激)。
// 可见 = 有布局盒(VSCode 状态栏只把可见项放进 ActionBar):窄窗口下容器查询把部分项 display:none(StatusBar 的 @max-lg:hidden),
// 停靠点 / 方向键都跳过它们;状态栏组 flex-wrap 换到看不见的第二行的项同样跳过(data-roving-clip);这种显隐不改 DOM,
// MutationObserver 看不到 → 区域尺寸变化、data-roving-clip 组本身或组里的项尺寸变化(ResizeObserver)时再对账。焦点所在项被换走时
// 焦点留在原地(不自动跳),方向键 / Home / End 从它的 DOM 位置移到最近的可见项。
// 状态栏:←/↑ 上一项、→/↓ 下一项(VSCode workbench.statusBar.focusPrevious / focusNext);活动栏(纵向 ActionBar):↑ / ↓。
// BDD: src/__tests__/keyboard-focus-parity/

import { useLayoutEffect, useState, type KeyboardEvent } from 'react';
import { indexOfElement, nextRovingIndex, type RovingMove } from '@/design/roving-index';

export type RovingOrientation = 'horizontal' | 'vertical';

const ITEM_SELECTOR = 'button:not([disabled]), a[href], [role="button"]:not([aria-disabled="true"])';

function candidates(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(ITEM_SELECTOR)];
}

/** 元素有布局盒(自身或祖先不是 display:none 等)。不支持 checkVisibility 的环境(jsdom)按可见。 */
export function isRendered(el: Element): boolean {
  return typeof el.checkVisibility !== 'function' || el.checkVisibility();
}

/**
 * 项换行落到了 `data-roving-clip` 容器框外(StatusBar 组 flex-wrap + 固定高 + overflow-hidden:放不下的项整项挤到看不见的第二行,
 * 仍有布局盒)。容器没有尺寸(jsdom 不做布局)→ 不算在外。
 */
function clippedOut(el: HTMLElement): boolean {
  const clip = el.parentElement?.closest('[data-roving-clip]');
  if (!clip) return false;
  const c = clip.getBoundingClientRect();
  if (c.width === 0 && c.height === 0) return false;
  const r = el.getBoundingClientRect();
  return r.top >= c.bottom || r.bottom <= c.top || r.left >= c.right || r.right <= c.left;
}

/** 区域里的项(hidden 子树里的、没有布局盒的、换行到裁剪容器外的不算)。 */
export function rovingItems(root: HTMLElement): HTMLElement[] {
  return candidates(root).filter((el) => el.closest('[hidden]') === null && isRendered(el) && !clippedOut(el));
}

/** 让 current(不在项里 → 原来的停靠点,没有 → 第一项)成为唯一的 Tab 停靠点;不是项的(隐藏 / 禁用)一律 -1。 */
export function syncRovingTabStops(root: HTMLElement, current?: Element | null): void {
  const items = rovingItems(root);
  let stop = current ? items.find((el) => el === current) : undefined;
  stop ??= items.find((el) => el.getAttribute('tabindex') === '0') ?? items[0];
  for (const el of candidates(root)) el.setAttribute('tabindex', el === stop ? '0' : '-1');
}

function moveOf(key: string, orientation: RovingOrientation): RovingMove | null {
  if (key === 'Home') return 'first';
  if (key === 'End') return 'last';
  if (key === 'ArrowDown' || (orientation === 'horizontal' && key === 'ArrowRight')) return 'next';
  if (key === 'ArrowUp' || (orientation === 'horizontal' && key === 'ArrowLeft')) return 'prev';
  return null;
}

/**
 * 区域根的 onKeyDown:方向键 / Home / End 在项之间移动焦点;已处理 → true。只处理 DOM 上在区域内的按键(经 portal 冒泡上来的
 * 弹窗 / 菜单按键不算)、无修饰键、焦点在某一项上的情况。
 */
export function handleRovingKeyDown(e: KeyboardEvent<HTMLElement>, orientation: RovingOrientation): boolean {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  const root = e.currentTarget;
  if (!(e.target instanceof Node) || !root.contains(e.target)) return false;
  const move = moveOf(e.key, orientation);
  if (!move) return false;
  const items = rovingItems(root);
  const active = root.ownerDocument.activeElement;
  let idx = indexOfElement(items, active);
  if (idx < 0) {
    // 焦点在换走(data-roving-clip 框外)的项上:按 DOM 顺序从它的位置移到最近的可见项(不能把键盘困在看不见的项上)
    if (!active || items.length === 0 || indexOfElement(candidates(root), active) < 0) return false;
    const before = items.filter((el) => el.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING).length;
    // prev:before - 1(0 → 循环到末项);next:before(到尾 → 循环到首项)
    idx = move === 'prev' ? before : before - 1;
  }
  e.preventDefault();
  const next = items[nextRovingIndex(move, idx, items.length)]!;
  syncRovingTabStops(root, next);
  next.focus();
  return true;
}

/**
 * 挂载 / 项增减时对账停靠点,焦点进入某项时它成为停靠点。返回 callback ref:区域根元素挂上 / 换掉 / 卸下时重新挂监听 —— 区域按
 * 条件渲染(如隐藏的状态栏在受限模式 / agent 授权出现后才挂精简状态栏)时,根元素出现与否不一定伴随别的依赖变化。
 */
export function useRovingTabStops(): (el: HTMLElement | null) => void {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!root) return;
    // 容器查询显隐跟随区域尺寸(popout 子窗里的区域用子窗的 ResizeObserver);data-roving-clip 组本身与组里的项另各自观察 ——
    // 项文字变宽 / 变窄会把别的项换走 / 换回,组外的项(状态栏右侧插件项)变宽会把组压窄,区域尺寸与 DOM 结构都不变
    // (已观察的元素再 observe 是空操作)
    const RO = root.ownerDocument.defaultView?.ResizeObserver;
    const resizeObserver = RO ? new RO(() => resync()) : null;
    const clipItems = new Set<Element>();
    const observeClipItems = (): void => {
      if (!resizeObserver) return;
      for (const el of clipItems) {
        if (!root.contains(el)) {
          resizeObserver.unobserve(el);
          clipItems.delete(el);
        }
      }
      for (const el of root.querySelectorAll('[data-roving-clip], [data-roving-clip] > *')) {
        if (clipItems.has(el)) continue;
        clipItems.add(el);
        resizeObserver.observe(el);
      }
    };
    const resync = (): void => {
      syncRovingTabStops(root, root.ownerDocument.activeElement);
      observeClipItems();
    };
    syncRovingTabStops(root);
    observeClipItems();
    const observer = new MutationObserver(resync);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'aria-disabled'] });
    resizeObserver?.observe(root);
    const onFocusIn = (e: FocusEvent): void => syncRovingTabStops(root, e.target as Element | null);
    root.addEventListener('focusin', onFocusIn);
    return () => {
      observer.disconnect();
      resizeObserver?.disconnect();
      root.removeEventListener('focusin', onFocusIn);
    };
  }, [root]);
  return setRoot;
}
