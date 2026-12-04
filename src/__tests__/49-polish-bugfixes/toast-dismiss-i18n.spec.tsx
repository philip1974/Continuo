// @vitest-environment jsdom
// 打磨 R37(一致性/a11y/i18n):Toast 关闭按钮原先 aria-label="dismiss" 硬编码
// 英文,zh/ko 下屏幕阅读器读到英文。补 notifications.dismiss 到 en/zh/ko + 走 useT()。
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, render, cleanup } from '@testing-library/react';
import { NotificationsProvider } from '../../notifications/NotificationsProvider';
import { ToastViewport } from '../../notifications/ToastViewport';
import { notify } from '../../notifications/notify';
import { setLocale } from '../../i18n';

afterEach(() => {
  setLocale('en');
  cleanup();
  vi.restoreAllMocks();
});

describe('打磨 R37 — Toast 关闭按钮 a11y i18n', () => {
  it('zh locale → aria-label 为「关闭」,非 dismiss', () => {
    setLocale('zh');
    const { container } = render(
      <NotificationsProvider>
        <ToastViewport />
      </NotificationsProvider>,
    );
    act(() => notify.info('hi'));
    const btn = container.querySelector('.toast__dismiss')!;
    expect(btn.getAttribute('aria-label')).toBe('关闭');
  });

  it('en locale → aria-label 为「Dismiss」', () => {
    setLocale('en');
    const { container } = render(
      <NotificationsProvider>
        <ToastViewport />
      </NotificationsProvider>,
    );
    act(() => notify.info('hi'));
    const btn = container.querySelector('.toast__dismiss')!;
    expect(btn.getAttribute('aria-label')).toBe('Dismiss');
  });

  // 第 246 轮:仅图标的 × 悬停须有提示(全应用提示统一原生 title,同 FolderTree 等关闭按钮;VSCode「Clear Notification」悬停提示)。
  it.each([
    ['zh', '关闭'],
    ['en', 'Dismiss'],
    ['ko', '닫기'],
  ] as const)('%s locale → × 的 title 与 aria-label 同为本地化文案「%s」', (locale, label) => {
    setLocale(locale);
    const { container } = render(
      <NotificationsProvider>
        <ToastViewport />
      </NotificationsProvider>,
    );
    act(() => notify.info('hi'));
    const btn = container.querySelector('.toast__dismiss')!;
    expect(btn.getAttribute('title')).toBe(label);
    expect(btn.getAttribute('aria-label')).toBe(label);
  });
});
