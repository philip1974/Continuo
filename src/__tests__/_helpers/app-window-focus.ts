// 应用窗口系统焦点的测试替身。jsdom 的 document.hasFocus() 只在有元素获焦后才为 true;toast 到时要看应用是否在前台
//(NotificationsProvider,VSCode hostService.hasFocus),所以用到自动消失的用例默认把主窗当作在前台。
import { afterEach, beforeEach, vi } from 'vitest';

export interface AppWindowFocusControl {
  /** 主窗失去系统焦点(切到别的应用)。 */
  blur(): void;
  /** 主窗重新拿到系统焦点,并派发 window focus 事件(同真实窗口激活)。 */
  focus(): void;
}

/** 在当前测试文件的每个用例里把主窗 document.hasFocus() 设为可控(默认 true),用例结束还原。 */
export function stubAppWindowFocus(): AppWindowFocusControl {
  let focused = true;
  let spy: { mockRestore: () => void } | null = null;
  beforeEach(() => {
    focused = true;
    spy = vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  });
  afterEach(() => {
    spy?.mockRestore();
    spy = null;
  });
  return {
    blur() {
      focused = false;
      window.dispatchEvent(new FocusEvent('blur'));
    },
    focus() {
      focused = true;
      window.dispatchEvent(new FocusEvent('focus'));
    },
  };
}
