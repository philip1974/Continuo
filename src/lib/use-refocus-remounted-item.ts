// 插件热重载(停用 → 重新激活)期间,它贡献的列表项(设置页签按钮、活动栏 ribbon 按钮)卸载重挂:焦点若在该项上就掉到 body。
// 列表每次变化后检查:焦点所在的项已被卸载、焦点丢失(或仍停在我们的回落位置)→ 同 id 的项还在则交回它的新元素,暂时 / 永久
// 消失则先回落到 fallback(container),之后同 id 的项重新出现时再交回。焦点已被用户移到别处时不抢。
// BDD: src/__tests__/plugin-settings-section/、src/__tests__/icon-sidebar/

import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';

export interface RefocusRemountedItem<T extends HTMLElement> {
  /** 挂到列表容器上。 */
  readonly ref: RefObject<T | null>;
  /** 挂到列表容器上(React 焦点事件冒泡,记下焦点所在的项)。 */
  readonly onFocus: (e: FocusEvent<T>) => void;
  readonly onBlur: (e: FocusEvent<T>) => void;
}

/**
 * @param idAttr 项元素上标识 id 的属性(如 `data-setting-tab`);同 id 视为同一项。
 * @param items 列表快照:变化后检查。
 * @param fallback 焦点所在项暂时消失时的回落落点(返回 null 不回落)。
 */
export function useRefocusRemountedItem<T extends HTMLElement>(
  idAttr: string,
  items: unknown,
  fallback: (container: T) => HTMLElement | null,
): RefocusRemountedItem<T> {
  const ref = useRef<T | null>(null);
  const focusedItemRef = useRef<HTMLElement | null>(null);
  const fallbackFocusRef = useRef<HTMLElement | null>(null);
  const fallbackFn = useRef(fallback);
  fallbackFn.current = fallback;

  useLayoutEffect(() => {
    const container = ref.current;
    const lost = focusedItemRef.current;
    if (container === null || lost === null || lost.isConnected) return;
    const doc = container.ownerDocument;
    const onFallback = fallbackFocusRef.current !== null && doc.activeElement === fallbackFocusRef.current;
    if (!onFallback && !focusWithinOrLost(doc, null)) return; // 焦点已被移到别处,不抢
    const id = lost.getAttribute(idAttr);
    const back = Array.from(container.querySelectorAll<HTMLElement>(`[${idAttr}]`)).find(
      (el) => el.getAttribute(idAttr) === id,
    );
    if (back !== undefined) {
      fallbackFocusRef.current = null;
      focusedItemRef.current = back;
      back.focus();
      return;
    }
    if (onFallback) return;
    const to = fallbackFn.current(container);
    if (to === null) return;
    fallbackFocusRef.current = to;
    to.focus();
  }, [idAttr, items]);

  return {
    ref,
    onFocus: (e) => {
      const target = e.target as HTMLElement;
      if (target === fallbackFocusRef.current) return; // 我们回落交出的焦点:仍记着被卸载的项
      focusedItemRef.current = target.hasAttribute(idAttr) ? target : null;
      fallbackFocusRef.current = null;
    },
    onBlur: (e) => {
      // 焦点移到了另一个元素(用户操作);relatedTarget 为 null 时可能是项被卸载,保留记录。
      if (e.relatedTarget === null) return;
      focusedItemRef.current = null;
      fallbackFocusRef.current = null;
    },
  };
}
