// @vitest-environment jsdom
// BDD: unified-toast-notification / 合并后 1 秒内,突发的大量新通知把这条挤出列表上限(MAX_NOTIFICATIONS 丢最旧)→ 它已不存在,
// 不应再播报尾随的「正文(第 N 次)」(同关闭后不再播报;VSCode 通知被移除后 notificationsAlerts 不再为它播报)。(边界审计第 384 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import {
  MAX_NOTIFICATIONS,
  NotificationsProvider,
  REPEAT_ANNOUNCE_THROTTLE_MS,
} from '@/notifications/NotificationsProvider';
import { ToastViewport } from '@/notifications/ToastViewport';
import { notify } from '@/notifications/notify';
import { resetAnnouncerForTests } from '@/lib/announce';
import { t } from '@/i18n';

afterEach(() => {
  cleanup();
  resetAnnouncerForTests();
  vi.useRealTimers();
});
const spoken = (): string[] =>
  [...(document.querySelector('[data-live-announcer] [aria-live="polite"]')?.children ?? [])].map(
    (el) => el.textContent ?? '',
  );

describe('合并播报:被上限挤出后不再播报', () => {
  it('合并后 1 秒内被突发通知挤出列表 → 不再播报「(第 2 次)」', () => {
    vi.useFakeTimers();
    render(
      <NotificationsProvider>
        <ToastViewport />
      </NotificationsProvider>,
    );
    act(() => notify.info('dup'));
    act(() => notify.info('dup'));
    act(() => {
      for (let i = 0; i < MAX_NOTIFICATIONS; i++) notify.info(`burst ${String(i)}`);
    });
    act(() => vi.advanceTimersByTime(REPEAT_ANNOUNCE_THROTTLE_MS + 50));
    expect(spoken()).not.toContain(t('notifications.repeat_announce', { message: 'dup', count: 2 }));
  });
});
