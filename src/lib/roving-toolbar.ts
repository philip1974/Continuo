// 工具条式区域的 roving tabindex + 方向键移动(VSCode ActionBar / 状态栏):整个区域只有一个 Tab 停靠点(当前项 tabindex=0,
// 其余 -1),区域内用方向键 / Home / End 在项之间移动(循环)。项 = 区域里可见、未禁用的按钮 / 链接;项由子组件各自渲染、
// 随时增减(插件状态栏项、ribbon)→ MutationObserver 对账,只改 tabindex 属性(不在观察的属性里,不会自激)。
// 状态栏:←/↑ 上一项、→/↓ 下一项(VSCode workbench.statusBar.focusPrevious / focusNext);活动栏(纵向 ActionBar):↑ / ↓。
// BDD: src/__tests__/keyboard-focus-parity/

import { useLayoutEffect, type KeyboardEvent, type RefObject } from 'react';
import { indexOfElement, nextRovingIndex, type RovingMove } from '@/design/roving-index';

export type RovingOrientation = 'horizontal' | 'vertical';

const ITEM_SELECTOR = 'button:not([disabled]), a[href], [role="button"]:not([aria-disabled="true"])';

/** 区域里的项(hidden 子树里的不算)。 */
export function rovingItems(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(ITEM_SELECTOR)].filter((el) => el.closest('[hidden]') === null);
}

/** 让 current(不在项里 → 原来的停靠点,没有 → 第一项)成为唯一的 Tab 停靠点。 */
export function syncRovingTabStops(root: HTMLElement, current?: Element | null): void {
  const items = rovingItems(root);
  let stop = current ? items.find((el) => el === current) : undefined;
  stop ??= items.find((el) => el.getAttribute('tabindex') === '0') ?? items[0];
  for (const el of items) el.setAttribute('tabindex', el === stop ? '0' : '-1');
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
  const idx = indexOfElement(items, root.ownerDocument.activeElement);
  if (idx < 0) return false;
  e.preventDefault();
  const next = items[nextRovingIndex(move, idx, items.length)]!;
  syncRovingTabStops(root, next);
  next.focus();
  return true;
}

/** 挂载 / 项增减时对账停靠点,焦点进入某项时它成为停靠点。rootKey 变化 = 根元素换了(重新挂监听)。 */
export function useRovingTabStops(ref: RefObject<HTMLElement | null>, rootKey?: unknown): void {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    syncRovingTabStops(root);
    const observer = new MutationObserver(() => syncRovingTabStops(root, root.ownerDocument.activeElement));
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'aria-disabled'] });
    const onFocusIn = (e: FocusEvent): void => syncRovingTabStops(root, e.target as Element | null);
    root.addEventListener('focusin', onFocusIn);
    return () => {
      observer.disconnect();
      root.removeEventListener('focusin', onFocusIn);
    };
  }, [ref, rootKey]);
}
