// topic-15 unified-toast-notification: 容器层。fixed 右下,vertical stack;同时只显示最新的 MAX_VISIBLE_NOTIFICATIONS 条
//(VSCode notificationsToasts 同),更早的隐藏(计时照常,见 NotificationsProvider)。
// 主窗之外,还经 createPortal 渲染进每个 dockview popout 子窗(弹出面板的 notify.* 全进主窗 provider,
// 子窗只能这样看到)。toast 本身不是 live region;读屏播报由 NotificationsProvider 写进全局播报区(src/lib/announce),
// 此处只为主窗与每个 popout 子窗预先建好那一对常驻 live region。

import {
  TOAST_OVERFLOW_ATTR,
  handleToastListKeyDown,
  restoreFocusFromToast,
  trackToastEntryFocus,
} from './focus-toast';
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MAX_VISIBLE_NOTIFICATIONS, useNotify } from './NotificationsProvider';
import { Toast } from './Toast';
import type { Notification } from './types';
import { useT } from '@/i18n';
import { prepareAnnouncer } from '@/lib/announce';
import {
  getPopoutDocuments,
  subscribePopoutDocuments,
} from '@/shell/dock/popout-documents';
import './ToastViewport.css';

/** 可见区 = 列表末尾 MAX_VISIBLE_NOTIFICATIONS 条(最新的,保持列表顺序);未超上限时复用原数组。 */
export function selectVisibleNotifications<T>(
  notifications: readonly T[],
): readonly T[] {
  if (notifications.length <= MAX_VISIBLE_NOTIFICATIONS) return notifications;
  const start = notifications.length - MAX_VISIBLE_NOTIFICATIONS;
  const visible = new Array<T>(MAX_VISIBLE_NOTIFICATIONS);
  for (let i = 0; i < MAX_VISIBLE_NOTIFICATIONS; i++) visible[i] = notifications[start + i]!;
  return visible;
}

/** toast 与窗口上沿(或 macOS 应用内标题栏)之间至少留的距离,同视口的右 / 下边距。 */
export const TOAST_EDGE_GAP = 12;
/** toast 之间的间距(ToastViewport.css `.toast-viewport` gap)。 */
const TOAST_GAP = 8;

/**
 * 按高度决定哪些 toast 显示。heights 从**最新**到最旧;返回同序的是否显示。
 * Ported from VSCode src/vs/workbench/browser/parts/notifications/notificationsToasts.ts `layoutContainer`(MIT):
 * 只有一条时可用全部高度,多条时一共只给 0.618 倍(一摞通知不顶到窗口上沿),放不下的隐藏。
 * 差异:toast 间距计入;最新一条总是显示(它的 max-height 就是可用高度,正文过长在 toast 内滚动,见 Toast.css),
 * VSCode 最新一条超高时也隐藏(其正文已截到 1000 字符)。
 */
export function fitToasts(heights: readonly number[], available: number, gap: number = TOAST_GAP): boolean[] {
  let singleToastHeightToGive = available;
  let multipleToastsHeightToGive = Math.round(available * 0.618);
  let visibleToasts = 0;
  return heights.map((height, i) => {
    const used = height + (i > 0 ? gap : 0);
    singleToastHeightToGive -= used;
    multipleToastsHeightToGive -= used;
    const makeVisible =
      visibleToasts < MAX_VISIBLE_NOTIFICATIONS &&
      (visibleToasts === 0 ? i === 0 || singleToastHeightToGive >= 0 : multipleToastsHeightToGive >= 0);
    if (makeVisible) visibleToasts++;
    return makeVisible;
  });
}

/**
 * 视口里 toast 可用的高度 = 视口底边到窗口上沿(主窗 macOS 有应用内标题栏时到标题栏底边)再留 TOAST_EDGE_GAP
 *(VSCode computeMaxDimensions:工作台高减状态栏 / 标题栏 / 上下边距);写进 --toast-max-height(单条 toast 的上限),
 * 再按 fitToasts 隐藏放不下的旧 toast。
 */
export function layoutToastViewport(viewport: HTMLElement): void {
  const doc = viewport.ownerDocument;
  const top = (doc.querySelector('[data-titlebar]')?.getBoundingClientRect().bottom ?? 0) + TOAST_EDGE_GAP;
  const available = Math.floor(viewport.getBoundingClientRect().bottom - top);
  const toasts = [...viewport.querySelectorAll<HTMLElement>(':scope > .toast')].reverse();
  // 量高度前先全部显示(display: none 量不到);同一次同步布局内完成,不会闪
  for (const toast of toasts) toast.removeAttribute(TOAST_OVERFLOW_ATTR);
  // 没有布局信息(未挂到可见窗口)→ 不限制
  if (available <= 0) {
    viewport.style.removeProperty('--toast-max-height');
    return;
  }
  viewport.style.setProperty('--toast-max-height', `${String(available)}px`);
  const shown = fitToasts(
    toasts.map((toast) => toast.getBoundingClientRect().height),
    available,
  );
  toasts.forEach((toast, i) => {
    if (shown[i]) return;
    // 焦点在要隐藏的 toast 里 → 先还回进入通知之前的位置(不让焦点掉到 body)
    if (toast.contains(doc.activeElement)) restoreFocusFromToast(toast);
    toast.setAttribute(TOAST_OVERFLOW_ATTR, '');
  });
}

export function ToastViewport(): ReactNode {
  const { notifications, dismiss, pause, resume } = useNotify();
  const popoutDocs = useSyncExternalStore(
    subscribePopoutDocuments,
    getPopoutDocuments,
  );
  // live region 须先于内容存在,读屏才会播报插入的文本 → 主窗与每个 popout 子窗无通知时也预先建好。
  useEffect(() => {
    prepareAnnouncer(document);
    for (const doc of popoutDocs) prepareAnnouncer(doc);
  }, [popoutDocs]);
  return (
    <>
      {notifications.length === 0 ? null : (
        <ToastViewportWindows
          notifications={notifications}
          dismiss={dismiss}
          pause={pause}
          resume={resume}
          popoutDocs={popoutDocs}
        />
      )}
    </>
  );
}

interface ToastViewportContentProps {
  readonly notifications: readonly Notification[];
  readonly dismiss: (id: string) => void;
  readonly pause: (id: string) => void;
  readonly resume: (id: string) => void;
}

// portal key 须按文档稳定:用数组下标时收回前面的 popout,后一个子窗的 key 会变 → React 卸载重挂该窗全部 toast
// (悬停 / 焦点丢失、live region 重插可能重读)。
const portalKeys = new WeakMap<Document, string>();
let nextPortalKey = 0;
function portalKeyOf(doc: Document): string {
  let key = portalKeys.get(doc);
  if (key === undefined) {
    nextPortalKey += 1;
    key = `popout-${String(nextPortalKey)}`;
    portalKeys.set(doc, key);
  }
  return key;
}

function ToastViewportWindows({
  popoutDocs,
  ...props
}: ToastViewportContentProps & {
  readonly popoutDocs: readonly Document[];
}): ReactNode {
  return (
    <>
      <ToastViewportContent {...props} />
      {popoutDocs.map((doc) =>
        createPortal(<ToastViewportContent {...props} />, doc.body, portalKeyOf(doc)),
      )}
    </>
  );
}

function ToastViewportContent({
  notifications,
  dismiss,
  pause,
  resume,
}: ToastViewportContentProps): ReactNode {
  const t = useT();
  const visible = selectVisibleNotifications(notifications);
  const dismissLabel = t('notifications.dismiss');
  const viewportRef = useRef<HTMLDivElement>(null);
  const extentRef = useRef<HTMLDivElement>(null);
  // 窗口矮时只显示放得下的(VSCode notificationsToasts.layout):通知变化与本窗口尺寸变化时重排。
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const win = viewport?.ownerDocument.defaultView;
    if (!viewport || !win) return;
    const layout = (): void => layoutToastViewport(viewport);
    layout();
    win.addEventListener('resize', layout);
    // 不改窗口尺寸的布局变化同样改变可用高度或 toast 高度(VSCode 订阅 layoutService.onDidLayoutMainContainer):状态栏显示 /
    // 隐藏(视口底边移动 → 可用范围元素伸缩)、标题栏高度、toast 内容变化(切换语言后正文 / 按钮折行 → 视口尺寸)。
    // 重排写 --toast-max-height / 隐藏旧 toast 又会改尺寸:合并到下一帧再排,不在回调里同步重排(ResizeObserver 循环);
    // 结果不变时尺寸不再变,不会反复触发。各窗口用自己的 ResizeObserver(popout 子窗的节点由子窗观察)。
    let frame = 0;
    const observer =
      typeof win.ResizeObserver === 'function'
        ? new win.ResizeObserver(() => {
            if (frame !== 0) return;
            frame = win.requestAnimationFrame(() => {
              frame = 0;
              layout();
            });
          })
        : undefined;
    for (const el of [viewport, extentRef.current, viewport.ownerDocument.querySelector('[data-titlebar]')]) {
      if (el) observer?.observe(el);
    }
    return () => {
      win.removeEventListener('resize', layout);
      observer?.disconnect();
      if (frame !== 0) win.cancelAnimationFrame(frame);
    };
  }, [visible]);
  return (
    <div
      ref={viewportRef}
      // a11y(A113 同族):aria-label 须挂有语义 role 才能形成可导航区域 → role="region"
      // 让 toast 容器成为命名「通知」landmark/region,SR 可按区域回看通知栈(此前 label 挂
      // 无 role div 无效)。
      role="region"
      className="toast-viewport"
      aria-label={t('notifications.viewport_label')}
      // 通知之间 ↑ / ↓ / Home / End(VSCode notifications.focusPreviousToast / focusNextToast 等)
      onKeyDown={handleToastListKeyDown}
      // 焦点进入通知之前的位置(Esc / 关掉获焦的通知时还回去)
      onFocus={trackToastEntryFocus}
    >
      {/* 可用范围:从窗口上沿伸到视口底边(同视口的 bottom 规则,见 ToastViewport.css),状态栏显示 / 隐藏时随之伸缩,供上面的
          ResizeObserver 察觉(视口自身尺寸不变)。不可见、不接收指针。 */}
      <div ref={extentRef} className="toast-viewport__extent" aria-hidden="true" />
      {visible.map((n) => (
        <Toast
          key={n.id}
          notification={n}
          onDismiss={dismiss}
          onPause={pause}
          onResume={resume}
          dismissLabel={dismissLabel}
        />
      ))}
    </div>
  );
}
