// @vitest-environment jsdom
// BDD: popout-contracts / 弹出在途的子窗没加载完就被关掉:可以重新弹出(边界审计第 204 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';

vi.mock('@/notifications/notify', () => ({
  notify: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import { popoutPanel } from '@/shell/dock/dock-panel-actions';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

interface Child {
  /** 子窗 load 完成(dockview 此时才把组挂进子窗)。 */
  load(): void;
  /** 用户在加载完之前关掉子窗:load 不再到来,dockview 的 Promise 不落定。 */
  closeByUser(): void;
}

/** window.open 返回 iframe 的 window;load 由用例手动触发。 */
function stubWindowOpen(): Child[] {
  const children: Child[] = [];
  vi.spyOn(window, 'open').mockImplementation(() => {
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const win = iframe.contentWindow!;
    const loads: Array<() => void> = [];
    const add = win.addEventListener.bind(win);
    vi.spyOn(win, 'addEventListener').mockImplementation((type: string, cb: unknown, opts?: unknown) => {
      if (type === 'load') loads.push(cb as () => void);
      else add(type, cb as EventListener, opts as AddEventListenerOptions);
    });
    children.push({
      load: () => {
        for (const cb of loads.splice(0)) cb();
      },
      closeByUser: () => {
        loads.length = 0;
        Object.defineProperty(win, 'closed', { configurable: true, value: true });
        win.dispatchEvent(new Event('pagehide'));
        win.dispatchEvent(new Event('unload'));
      },
    });
    return win;
  });
  return children;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('弹出在途的子窗没加载完就被关掉', () => {
  it('再次对同一面板触发弹出 → 重新开子窗,面板弹出成功(不是永远无反应)', async () => {
    const api = createDock().api as DockviewApi;
    api.addPanel({ id: 'a', component: 'x' });
    const b = api.addPanel({ id: 'closed-early', component: 'x', position: { direction: 'right' } });
    const children = stubWindowOpen();

    popoutPanel(api, b);
    await vi.waitFor(() => expect(children).toHaveLength(1));
    children[0]!.closeByUser();

    popoutPanel(api, b);
    await vi.waitFor(() => expect(children).toHaveLength(2));
    children[1]!.load();
    await vi.waitFor(() => expect(b.api.location.type).toBe('popout'));
    expect(api.groups.filter((g) => g.api.location.type === 'popout').map((g) => g.panels.map((p) => p.id))).toEqual([
      ['closed-early'],
    ]);
  });
});
