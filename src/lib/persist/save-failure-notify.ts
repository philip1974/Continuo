// 持久化写盘失败的限流提示(a11y A132):自动保存可能连续失败,同一类失败在间隔内只播报一次,避免 toast 轰炸;
// 写盘恢复成功后重置,之后再失败立即提示(用户 / 读屏知道又没存上,重启会丢)。
// dock 布局(DockShell)与工作区会话(explorer-persist)共用。
import { notify } from '@/notifications/notify';
import { t, type TranslationKey } from '@/i18n';

export const SAVE_FAILURE_NOTIFY_MIN_INTERVAL_MS = 5000;

export interface SaveFailureNotifier {
  /** 写盘失败(!ok / reject):距上次提示不足间隔则不再提示。 */
  readonly failed: () => void;
  /** 写盘成功:重置限流。 */
  readonly succeeded: () => void;
}

export function createSaveFailureNotifier(messageKey: TranslationKey): SaveFailureNotifier {
  let lastNotifyAt: number | null = null;
  return {
    failed: () => {
      const now = Date.now();
      if (lastNotifyAt !== null && now - lastNotifyAt < SAVE_FAILURE_NOTIFY_MIN_INTERVAL_MS) return;
      lastNotifyAt = now;
      notify.error(t(messageKey));
    },
    succeeded: () => {
      lastNotifyAt = null;
    },
  };
}
