// 键盘进出通知(VSCode notificationsCommands):「聚焦通知」notifications.focusToasts(无默认键,只进命令面板)把焦点交给最新
// 一条通知的第一个可操作元素(操作按钮 / ×);通知之间 ↑ / ↓(notifications.focusPreviousToast / focusNextToast),Home / End
// 到最旧 / 最新(focusFirstToast / focusLastToast);通知里 Esc 把焦点还回进入通知之前的位置(见 Toast)。
// 通知视口在触发命令的窗口(主窗 / popout 子窗各有一份)。
// BDD: src/__tests__/unified-toast-notification/

import type { KeyboardEvent } from 'react';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { getCommandDocument } from '@/shell/dock/popout-documents';

export const FOCUS_NOTIFICATION_TOAST_COMMAND_ID = 'notifications.focusToasts';

function toastsIn(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('.toast-viewport > .toast')];
}

function focusToast(toast: HTMLElement | undefined): boolean {
  const target = toast?.querySelector<HTMLElement>('button:not([disabled])');
  if (!target) return false;
  target.focus();
  return true;
}

/** 聚焦 doc 里最新一条通知(视口里最后一条,紧贴状态栏);没有通知 → false。 */
export function focusNotificationToast(doc: Document = getCommandDocument()): boolean {
  return focusToast(toastsIn(doc).at(-1));
}

/** 视口的 onKeyDown:焦点在某条通知里时 ↑ / ↓ / Home / End 移到相邻 / 首 / 末一条(循环)。 */
export function handleToastListKeyDown(e: KeyboardEvent<HTMLElement>): void {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'Home' && e.key !== 'End') return;
  const toasts = [...e.currentTarget.querySelectorAll<HTMLElement>(':scope > .toast')];
  const idx = toasts.findIndex((t) => t.contains(e.target as Node));
  if (idx < 0) return;
  const n = toasts.length;
  const next =
    e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : e.key === 'ArrowDown' ? (idx + 1) % n : (idx - 1 + n) % n;
  if (focusToast(toasts[next])) e.preventDefault();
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
