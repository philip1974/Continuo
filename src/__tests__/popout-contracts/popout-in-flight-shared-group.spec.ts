// @vitest-environment jsdom
// BDD: popout-contracts / 同组面板弹出在途时被关:不留空白子窗(边界审计第 208 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';

vi.mock('@/notifications/notify', () => ({
  notify: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import { popoutPanel } from '@/shell/dock/dock-panel-actions';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

interface Child {
  /** 子窗 load 完成(dockview 此时才把面板挪进子窗)。 */
  load(): void;
  closed: boolean;
}

/** window.open 返回 iframe 的 window;load 由用例手动触发(真实子窗要加载页面,期间弹出在途)。 */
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
    const child: Child = {
      closed: false,
      load: () => {
        for (const cb of loads.splice(0)) cb();
      },
    };
    vi.spyOn(win, 'close').mockImplementation(() => {
      child.closed = true;
    });
    children.push(child);
    return win;
  });
  return children;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('弹出在途:面板与别的面板同组', () => {
  it('面板在子窗 load 之前被关 → 子窗关掉(不留空白窗口),同组其余面板不动', async () => {
    const api = createDock().api as DockviewApi;
    api.addPanel({ id: 'a', component: 'x' });
    const b = api.addPanel({ id: 'b', component: 'x', position: { referencePanel: 'a' } });
    const children = stubWindowOpen();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    popoutPanel(api, b);
    await flush();
    b.api.close();
    for (const child of children) child.load();
    await flush();

    expect(api.panels.map((p) => p.id)).toEqual(['a']);
    expect(api.getPanel('a')!.api.location.type).toBe('grid');
    expect(children).toHaveLength(1);
    expect(children.filter((c) => !c.closed)).toHaveLength(0);
  });
});
