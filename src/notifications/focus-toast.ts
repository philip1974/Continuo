// 键盘进出通知(VSCode notificationsCommands / notificationsToasts):「聚焦通知」notifications.focusToasts(无默认键,只进命令面板)
// 把焦点交给最新一条通知(视口最上方,VSCode 新 toast insertBefore(firstToast))的整条 toast(读屏念「<等级>: <正文>, 通知」,
// Tab 再进入它的按钮);通知之间 ↑ / ↓(notifications.focusPreviousToast / focusNextToast,往上 = 更新、往下 = 更旧,到头停住),
// PageUp / Home、PageDown / End 到最上(最新)/ 最下(最旧)一条(focusFirstToast / focusLastToast);通知里 Esc 把焦点还回
// 进入通知之前的位置(见 Toast)。
// 「进入通知之前」按视口记(焦点从视口外进来时的 relatedTarget):通知之间移动不改写它,Esc、关掉获焦的通知(× / 操作按钮 /
// 到时)都还给它。
// 通知视口在触发命令的窗口(主窗 / popout 子窗各有一份)。
// BDD: src/__tests__/unified-toast-notification/

import type { FocusEvent, KeyboardEvent } from 'react';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { getCommandDocument } from '@/shell/dock/popout-documents';
import { focusWorkbenchPart } from '@/shell/focus-parts';

export const FOCUS_NOTIFICATION_TOAST_COMMAND_ID = 'notifications.focusToasts';

/** 窗口太矮放不下而隐藏的 toast(display: none,不卸载;见 ToastViewport layoutToastViewport),不参与键盘导航。 */
export const TOAST_OVERFLOW_ATTR = 'data-overflow-hidden';
const SHOWN_TOAST = `.toast:not([${TOAST_OVERFLOW_ATTR}])`;

function toastsIn(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(`.toast-viewport > ${SHOWN_TOAST}`)];
}

function focusToast(toast: HTMLElement | undefined): boolean {
  if (!toast) return false;
  toast.focus();
  return true;
}

/** 聚焦 doc 里最新一条通知(视口里第一条,在最上方;VSCode focus() 取 getToasts 从新到旧的第一条);没有通知 → false。 */
export function focusNotificationToast(doc: Document = getCommandDocument()): boolean {
  return focusToast(toastsIn(doc)[0]);
}

/**
 * 焦点在正文区(.toast__body,正文过长时可滚动、Chromium 让它可经 Tab 获焦)且该方向还能滚 → 按键留给正文滚动。
 * 到顶 / 到底(或不可滚动)才在通知之间移动:正文读完再按同方向键即到下一条,键盘用户既能读完长正文,也不困在里面。
 */
function bodyCanScroll(target: EventTarget, key: string): boolean {
  const body = (target as Partial<Element>).closest?.('.toast__body');
  if (!body) return false;
  const towardStart = key === 'ArrowUp' || key === 'Home' || key === 'PageUp';
  // 缩放下 scrollTop 可能是小数:差不到 1px 算到底
  return towardStart ? body.scrollTop > 0 : body.scrollTop + body.clientHeight < body.scrollHeight - 1;
}

const TOAST_NAV_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

/**
 * 视口的 onKeyDown:焦点在某条通知里时 ↑ / ↓ 移到上 / 下相邻一条(VSCode focusPrevious / focusNext:到头不循环,停在原处),
 * PageUp / Home 到第一条、PageDown / End 到最后一条(VSCode focusFirstToast / focusLastToast 主键 PageUp / PageDown、
 * 次键 Home / End);可滚动的正文区先滚动。
 */
export function handleToastListKeyDown(e: KeyboardEvent<HTMLElement>): void {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (!TOAST_NAV_KEYS.has(e.key)) return;
  if (bodyCanScroll(e.target, e.key)) return;
  const toasts = [...e.currentTarget.querySelectorAll<HTMLElement>(`:scope > ${SHOWN_TOAST}`)];
  const idx = toasts.findIndex((t) => t.contains(e.target as Node));
  if (idx < 0) return;
  const next =
    e.key === 'Home' || e.key === 'PageUp'
      ? 0
      : e.key === 'End' || e.key === 'PageDown'
        ? toasts.length - 1
        : e.key === 'ArrowDown'
          ? idx + 1
          : idx - 1;
  // 到头(没有下一条 / 上一条)也吃掉按键(VSCode 这些键在通知获焦时总归命令),焦点不动
  e.preventDefault();
  focusToast(toasts[next]);
}

/** 视口 → 焦点进入视口之前所在的元素(没有 / 不可聚焦 → null)。 */
const entryFocus = new WeakMap<Element, HTMLElement | null>();

/** 视口的 onFocus(focusin 冒泡):焦点从视口外进来 → 记下来处;在通知之间移动(来处在视口内)不改写。 */
export function trackToastEntryFocus(e: FocusEvent<HTMLElement>): void {
  const from = e.relatedTarget;
  if (from && e.currentTarget.contains(from)) return;
  // 跨文档(popout)节点不是本窗口的 HTMLElement 实例,按 focus 方法判断。
  entryFocus.set(e.currentTarget, from && 'focus' in from ? (from as HTMLElement) : null);
}

/**
 * 焦点离开通知(Esc / 获焦的通知被关掉):还给进入视口之前的元素;它已不在(如命令面板的输入框)/ 在视口里 / 聚焦不了 →
 * 活动编辑器(F6 的 dock 落点,VSCode 通知里 Esc / 移除获焦的最后一条通知同样回编辑器组)。
 */
export function restoreFocusFromToast(toast: HTMLElement): void {
  const viewport = toast.closest('.toast-viewport');
  const doc = toast.ownerDocument;
  const prev = viewport ? entryFocus.get(viewport) : null;
  if (prev?.isConnected && !viewport?.contains(prev)) {
    prev.focus();
    if (!viewport?.contains(doc.activeElement)) return;
  }
  focusWorkbenchPart('dock', doc);
}

export function notificationCommandSpecs(): CommandSpec[] {
  return [
    {
      id: FOCUS_NOTIFICATION_TOAST_COMMAND_ID,
      title: 'Focus Notification Toast',
      titleKey: 'commands.notifications.focus_toasts.title',
      category: 'Notifications',
      categoryKey: 'commands.notifications.category',
      fn: () => void focusNotificationToast(),
    },
  ];
}
