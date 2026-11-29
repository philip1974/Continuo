// @vitest-environment jsdom
// BDD:键盘进出通知(VSCode notifications.focusToasts / focusNextToast / focusPreviousToast / focusFirstToast / focusLastToast)。
// 见同目录 README「键盘聚焦通知」。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { NotificationsProvider } from '@/notifications/NotificationsProvider';
import { ToastViewport } from '@/notifications/ToastViewport';
import { notify } from '@/notifications/notify';
import { FOCUS_NOTIFICATION_TOAST_COMMAND_ID, focusNotificationToast } from '@/notifications/focus-toast';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { en } from '../../../electron/shared/i18n-locales/en';
import { zh } from '../../../electron/shared/i18n-locales/zh';
import { ko } from '../../../electron/shared/i18n-locales/ko';

afterEach(() => {
  cleanup();
  setDockApi(null);
  document.body.innerHTML = '';
});

function mount() {
  const outside = document.createElement('textarea');
  document.body.appendChild(outside);
  render(
    <NotificationsProvider>
      <ToastViewport />
    </NotificationsProvider>,
  );
  act(() => {
    notify.info('first');
    notify.warn('second', { actions: [{ label: 'Retry', run: () => undefined }] });
  });
  const toasts = [...document.querySelectorAll<HTMLElement>('.toast-viewport > .toast')];
  return { outside, toasts };
}

describe('命令', () => {
  beforeEach(() => bootCorePlugins());
  afterEach(() => shutdownCorePlugins());

  it('notifications.focusToasts:无默认键,分类「通知」,三语标题', () => {
    const spec = coApp.commands.get(FOCUS_NOTIFICATION_TOAST_COMMAND_ID)!;
    expect(spec.hotkey).toBeUndefined();
    for (const cat of [en, zh, ko] as Array<Record<string, string>>) {
      expect(cat[spec.titleKey!]).toEqual(expect.any(String));
      expect(cat[spec.categoryKey!]).toEqual(expect.any(String));
    }
    expect((en as Record<string, string>)[spec.titleKey!]).toBe('Focus Notification Toast');
  });
});

describe('聚焦与键盘', () => {
  it('聚焦最新一条通知的第一个可操作元素(有操作按钮 → 第一个按钮);没有通知 → false', () => {
    expect(focusNotificationToast(document)).toBe(false);
    const { toasts } = mount();
    expect(toasts.length).toBe(2);
    expect(focusNotificationToast(document)).toBe(true);
    expect(document.activeElement?.textContent).toBe('Retry');
  });

  it('↑ / ↓ / Home / End 在通知之间移动(循环)', () => {
    const { toasts } = mount();
    focusNotificationToast(document);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(toasts[0]!.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(toasts[1]!.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(toasts[0]!.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(toasts[1]!.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(toasts[0]!.contains(document.activeElement)).toBe(true);
  });

  it('Esc → 焦点还回进入通知之前的元素,通知不关闭', () => {
    const { outside, toasts } = mount();
    outside.focus();
    focusNotificationToast(document);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(outside);
    expect(document.querySelectorAll('.toast-viewport > .toast').length).toBe(toasts.length);
  });

  it('进入前的元素已不在(如命令面板的输入框)→ Esc 把焦点给活动编辑器(dock 落点)', () => {
    const { outside } = mount();
    const dock = document.createElement('div');
    dock.setAttribute('data-workbench-part', 'dock');
    const editor = document.createElement('textarea');
    dock.appendChild(editor);
    document.body.appendChild(dock);
    const panel: Record<string, unknown> = { id: 'e', view: { content: { element: dock } } };
    panel.api = { id: 'e', location: { type: 'grid' }, group: { panels: [panel] } };
    setDockApi({ activePanel: panel } as never);
    outside.focus();
    focusNotificationToast(document);
    outside.remove();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(editor);
  });

  it('多条通知:↑ / ↓ 在通知间移动后 Esc 仍还回进入通知之前的元素(不是上一条通知)', () => {
    const { outside, toasts } = mount();
    outside.focus();
    focusNotificationToast(document);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(toasts[0]!.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(outside);
    // 再进再出(这次 ↓ 循环两次)同样
    focusNotificationToast(document);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(outside);
  });

  it('在通知间移动后用 × / 操作按钮关掉获焦的那条 → 焦点还回进入通知之前的元素', () => {
    const { outside, toasts } = mount();
    outside.focus();
    focusNotificationToast(document);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    const dismiss = toasts[0]!.querySelector<HTMLElement>('.toast__dismiss')!;
    dismiss.focus();
    act(() => dismiss.click());
    expect(document.querySelectorAll('.toast-viewport > .toast').length).toBe(1);
    expect(document.activeElement).toBe(outside);
    // 剩下一条:经 ↑(循环回自己)后点操作按钮
    focusNotificationToast(document);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    act(() => (document.activeElement as HTMLElement).click());
    expect(document.querySelectorAll('.toast-viewport > .toast').length).toBe(0);
    expect(document.activeElement).toBe(outside);
  });

  it('进入前没有焦点元素 / 关掉时它已不在 → 回活动编辑器', () => {
    const { outside, toasts } = mount();
    const dock = document.createElement('div');
    dock.setAttribute('data-workbench-part', 'dock');
    const editor = document.createElement('textarea');
    dock.appendChild(editor);
    document.body.appendChild(dock);
    const panel: Record<string, unknown> = { id: 'e', view: { content: { element: dock } } };
    panel.api = { id: 'e', location: { type: 'grid' }, group: { panels: [panel] } };
    setDockApi({ activePanel: panel } as never);
    outside.focus();
    focusNotificationToast(document);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    outside.remove();
    const dismiss = toasts[0]!.querySelector<HTMLElement>('.toast__dismiss')!;
    dismiss.focus();
    act(() => dismiss.click());
    expect(document.activeElement).toBe(editor);
  });
});
