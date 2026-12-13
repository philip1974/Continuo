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
import { setLocale } from '@/i18n';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { en } from '../../../electron/shared/i18n-locales/en';
import { zh } from '../../../electron/shared/i18n-locales/zh';
import { ko } from '../../../electron/shared/i18n-locales/ko';

afterEach(() => {
  setLocale('en');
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
  // VSCode notificationsToasts:新 toast insertBefore(firstToast)(最新在最上,贴状态栏的旧通知不动);getToasts 从新到旧。
  it('新通知排在最上方(视口第一条),旧通知在下方', () => {
    const { toasts } = mount();
    expect(toasts.map((t) => t.querySelector('.toast__message')?.textContent)).toEqual(['second', 'first']);
  });

  it('聚焦最新一条通知(最上方)的整条 toast;没有通知 → false', () => {
    expect(focusNotificationToast(document)).toBe(false);
    const { toasts } = mount();
    expect(toasts.length).toBe(2);
    expect(focusNotificationToast(document)).toBe(true);
    expect(document.activeElement).toBe(toasts[0]);
  });

  // VSCode NotificationAccessibilityProvider / widgetAriaLabel:withSeverityPrefix("{0}, notification")
  it('toast 根节点可聚焦(tabIndex=-1,Tab 进入其按钮),role=group,名称「<等级>: <正文>, 通知」(三语)', () => {
    const { toasts } = mount();
    const [warn, info] = toasts as [HTMLElement, HTMLElement];
    expect(warn.tabIndex).toBe(-1);
    expect(warn.getAttribute('role')).toBe('group');
    expect(warn.getAttribute('aria-label')).toBe('Warning: second, notification');
    expect(info.getAttribute('aria-label')).toBe('Info: first, notification');
    expect(warn.querySelector('button')?.textContent).toBe('Retry');
  });

  it.each([
    ['zh', '警告：second，通知'],
    ['ko', '경고: second, 알림'],
  ] as const)('%s:toast 名称「%s」', (locale, label) => {
    setLocale(locale);
    const { toasts } = mount();
    expect(toasts[0]!.getAttribute('aria-label')).toBe(label);
  });

  // VSCode focusNextToast(↓)/ focusPreviousToast(↑):到头不循环(没有下一条 / 上一条 → 不动)
  it('↑ / ↓ / Home / End 在通知之间移动(↓ 往下 = 更旧;到头停住、不循环)', () => {
    const { toasts } = mount();
    focusNotificationToast(document);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(toasts[0]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(toasts[1]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(toasts[1]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(toasts[0]);
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement).toBe(toasts[1]);
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement).toBe(toasts[0]);
  });

  // VSCode notificationsCommands:focusFirstToast 主键 PageUp(次键 Home)、focusLastToast 主键 PageDown(次键 End)
  it('PageUp / PageDown 到第一条 / 最后一条通知', () => {
    const { toasts } = mount();
    focusNotificationToast(document);
    expect(fireEvent.keyDown(document.activeElement!, { key: 'PageDown' })).toBe(false);
    expect(document.activeElement).toBe(toasts[1]);
    expect(fireEvent.keyDown(document.activeElement!, { key: 'PageUp' })).toBe(false);
    expect(document.activeElement).toBe(toasts[0]);
  });

  it('焦点在可滚动的正文区:该方向还能滚 → ↑ / ↓ / Home / End 留给正文滚动(不拦截、焦点不动);滚到头再按 → 换到相邻通知', () => {
    const { toasts } = mount();
    const body = toasts[0]!.querySelector<HTMLElement>('.toast__body')!;
    // Chromium 把可滚动容器当成可聚焦(键盘可滚动);jsdom 不会,也没有布局 → 桩出滚动量
    body.tabIndex = -1;
    let scrollTop = 0;
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 300 });
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 100 });
    Object.defineProperty(body, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (v: number) => {
        scrollTop = v;
      },
    });
    body.focus();
    // 在顶部:↓ / End 还能滚
    expect(fireEvent.keyDown(body, { key: 'ArrowDown' })).toBe(true);
    expect(fireEvent.keyDown(body, { key: 'End' })).toBe(true);
    expect(fireEvent.keyDown(body, { key: 'PageDown' })).toBe(true);
    expect(document.activeElement).toBe(body);
    // 在中间:↑ / Home / PageUp 也还能滚
    scrollTop = 120;
    expect(fireEvent.keyDown(body, { key: 'ArrowUp' })).toBe(true);
    expect(fireEvent.keyDown(body, { key: 'Home' })).toBe(true);
    expect(fireEvent.keyDown(body, { key: 'PageUp' })).toBe(true);
    expect(document.activeElement).toBe(body);
    // 到底(小数滚动位置也算到底):↓ → 下一条
    scrollTop = 199.5;
    expect(fireEvent.keyDown(body, { key: 'ArrowDown' })).toBe(false);
    expect(document.activeElement).toBe(toasts[1]);
    // 到顶:↑ → 上一条;已是最上一条 → 不动(不循环)
    scrollTop = 0;
    body.focus();
    expect(fireEvent.keyDown(body, { key: 'ArrowUp' })).toBe(false);
    expect(document.activeElement).toBe(body);
  });

  it('正文区不可滚动(正文不长)时 ↑ / ↓ 照常换通知', () => {
    const { toasts } = mount();
    const body = toasts[0]!.querySelector<HTMLElement>('.toast__body')!;
    body.tabIndex = -1;
    body.focus();
    expect(fireEvent.keyDown(body, { key: 'ArrowDown' })).toBe(false);
    expect(document.activeElement).toBe(toasts[1]);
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
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(toasts[1]);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(outside);
    // 再进再出(这次 ↓ 再 ↑)同样
    focusNotificationToast(document);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(outside);
  });

  it('在通知间移动后用 × / 操作按钮关掉获焦的那条 → 焦点还回进入通知之前的元素', () => {
    const { outside, toasts } = mount();
    outside.focus();
    focusNotificationToast(document);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    const dismiss = toasts[1]!.querySelector<HTMLElement>('.toast__dismiss')!;
    dismiss.focus();
    act(() => dismiss.click());
    expect(document.querySelectorAll('.toast-viewport > .toast').length).toBe(1);
    expect(document.activeElement).toBe(outside);
    // 剩下一条:聚焦后(Tab 进入)点它的操作按钮
    focusNotificationToast(document);
    const retry = toasts[0]!.querySelector<HTMLElement>('button')!;
    retry.focus();
    act(() => retry.click());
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
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    outside.remove();
    const dismiss = toasts[1]!.querySelector<HTMLElement>('.toast__dismiss')!;
    dismiss.focus();
    act(() => dismiss.click());
    expect(document.activeElement).toBe(editor);
  });
});
