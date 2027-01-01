// @vitest-environment jsdom
// BDD: unified-toast-notification / 合并播报的尾随节流定时器:toast 被关掉后不再播报(边界审计第 133 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { NotificationsProvider, REPEAT_ANNOUNCE_THROTTLE_MS } from '@/notifications/NotificationsProvider';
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
  [...(document.querySelector('[data-live-announcer] [aria-live="polite"]')?.children ?? [])].map((el) => el.textContent ?? '');

describe('合并播报:关闭后不再播报', () => {
  it('合并后 1 秒内用户关掉该 toast → 不应再播报「(第 2 次)」', () => {
    vi.useFakeTimers();
    render(
      <NotificationsProvider>
        <ToastViewport />
      </NotificationsProvider>,
    );
    act(() => notify.info('dup'));
    act(() => notify.info('dup'));
    fireEvent.click(document.querySelector('.toast__dismiss')!);
    expect(document.querySelectorAll('.toast').length).toBe(0);
    act(() => vi.advanceTimersByTime(REPEAT_ANNOUNCE_THROTTLE_MS + 50));
    expect(spoken()).not.toContain(t('notifications.repeat_announce', { message: 'dup', count: 2 }));
  });
});
