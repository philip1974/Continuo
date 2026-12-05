// topic-15 unified-toast-notification: 单条 Toast 视觉。
// **暂留 src/notifications/**;通用化后(>2 个调用源)再移入 src/design/。
// 不引第三方;color/token 全走 var(--md-error/warning/info/success) + currentColor,
// 不出现裸 hex / Tailwind 默认色(token-only Safeguard)。

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, ReactNode } from 'react';
import { restoreFocusFromToast } from './focus-toast';
import type { Notification } from './types';
import { Button } from '@/design';
import { SeverityIcon } from '@/lib/ui-icons';
import './Toast.css';

export interface ToastProps {
  readonly notification: Notification;
  readonly onDismiss: (id: string) => void;
  readonly dismissLabel: string;
  /** 整条 toast 的可访问名称「<等级>: <正文>, 通知」(ToastViewport 按当前语言算好传入)。 */
  readonly label: string;
  /** 悬停 / 焦点在 toast 内时暂停自动消失,离开后恢复(provider 按剩余时间续算)。 */
  readonly onPause: (id: string) => void;
  readonly onResume: (id: string) => void;
}

export function Toast({
  notification,
  onDismiss,
  dismissLabel,
  label,
  onPause,
  onResume,
}: ToastProps): ReactNode {
  const { id, level, message, code, count = 1, actions } = notification;
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const paused = hovered || focusWithin;
  useEffect(() => {
    if (!paused) return;
    onPause(id);
    return () => onResume(id);
  }, [paused, id, onPause, onResume]);

  // 卸载(到时 / 点 × / 操作按钮)时焦点在本条里 → 还给进入通知之前的元素(见 restoreFocusFromToast),否则节点移除后焦点落到
  // body(键盘用户丢失位置)。layout cleanup 在 React 移除 DOM 之前执行,此时还能看到焦点仍在本节点内、本节点仍在视口里。
  useLayoutEffect(() => {
    const root = rootRef.current;
    return () => {
      if (root?.contains(root.ownerDocument.activeElement)) restoreFocusFromToast(root);
    };
  }, []);

  const onFocus = () => setFocusWithin(true);
  // Esc(VSCode:通知里 Esc 收起通知、焦点回编辑器):焦点还回进入通知之前的元素;它已不在(如命令面板的输入框)→ 活动编辑器。
  // 通知不关闭(没有通知中心可回看,关掉就丢了)。
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    restoreFocusFromToast(e.currentTarget);
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget)) return;
    setFocusWithin(false);
  };

  const body = (
    <div className="toast__body">
      {/* 错误码不进正文(用户看不懂、占地方),悬停 title 与 data-code 保留给支持排错。 */}
      <span className="toast__message" title={code !== undefined ? `${message} (${code})` : undefined}>
        {message}
      </span>
      {/* 相同内容合并后的次数(见 NotificationsProvider)。 */}
      {count > 1 ? <span className="toast__count">×{count}</span> : null}
    </div>
  );

  return (
    <div
      ref={rootRef}
      // a11y:toast 自身不是 live region(不设 role=alert/status / aria-live)。播报由 ToastViewport 常驻的
      // polite / assertive live region 承担(error → assertive,A60):toast 有可见上限,被挤到后面的不在 DOM、创建时播不出;
      // role=alert/status 隐含 aria-atomic,合并时整条连「×N」「关闭」一起重读。
      // 键盘聚焦通知 / ↑ ↓ 落在整条 toast 上(VSCode 聚焦通知列表行),读屏念它的名称「<等级>: <正文>, 通知」(VSCode
      // NotificationAccessibilityProvider:withSeverityPrefix("{0}, notification"));Tab 再进入它的按钮。VSCode 行的 role 是
      // dialog(vscode issue 82728);这里用 group:不被当成对话框(不触发模态相关逻辑),读屏获焦时同样念名称。
      role="group"
      tabIndex={-1}
      aria-label={label}
      data-level={level}
      data-code={code}
      className={`toast toast--${level}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    >
      {/* 等级图标按形状区分(VSCode 通知的 error / warning / info codicon):色觉差异 / 强制颜色下不只靠颜色(WCAG 1.4.1)。 */}
      <span className="toast__icon" aria-hidden="true" data-icon={level}>
        <SeverityIcon level={level} size={14} />
      </span>
      {actions !== undefined && actions.length > 0 ? (
        // 有按钮:正文与按钮行竖排(按钮在正文下方)
        <div className="toast__main">
          {body}
          <div className="toast__actions">
            {actions.map((a, i) => (
              <Button
                key={i}
                size="sm"
                variant={i === 0 ? 'primary' : 'secondary'}
                // 先关闭本通知再执行(执行可能再弹出同内容的通知)
                onClick={() => {
                  onDismiss(id);
                  a.run();
                }}
              >
                {a.label}
              </Button>
            ))}
          </div>
        </div>
      ) : (
        body
      )}
      {/* native button:样式由 toast.css 的 .toast__dismiss 定义(token-only),toast 暂留本目录未并入 design。
          仅图标 → 悬停提示走原生 title(VSCode「Clear Notification」悬停提示;不附快捷键:toast 里 Delete / ⌫ 不关闭通知)。 */}
      <button
        type="button"
        className="toast__dismiss"
        aria-label={dismissLabel}
        title={dismissLabel}
        onClick={() => onDismiss(id)}
      >
        ×
      </button>
    </div>
  );
}
