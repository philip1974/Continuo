// @vitest-environment jsdom
// BDD:面板弹出到 popout 子窗后,toast 同时显示在主窗与每个 popout 子窗;每次播报只写进一个窗口的 live region。见同目录 README T18-T19。
import type { DockviewApi } from 'dockview-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { NotificationsProvider } from '@/notifications/NotificationsProvider';
import { ToastViewport } from '@/notifications/ToastViewport';
import { notify } from '@/notifications/notify';
import { resetAnnouncerForTests } from '@/lib/announce';
import { trackPopoutDocuments } from '@/shell/dock/popout-documents';
import { t } from '@/i18n';
import { makeChildDocument, type ChildDocument } from '../_helpers/child-document';

type Listener = () => void;
function emitter() {
  const ls = new Set<Listener>();
  return {
    on: (l: Listener) => {
      ls.add(l);
      return { dispose: () => ls.delete(l) };
    },
    fire: () => {
      for (const l of [...ls]) l();
    },
  };
}

// 只实现 trackPopoutDocuments 用到的 dockview api 子集。
function fakeDock() {
  const added = emitter();
  const removed = emitter();
  const groups: Array<{ api: { location: unknown; onDidLocationChange: (l: Listener) => { dispose: () => void } } }> = [];
  const api = {
    get groups() {
      return groups;
    },
    onDidAddGroup: added.on,
    onDidRemoveGroup: removed.on,
  };
  return {
    api: api as unknown as DockviewApi,
    addGroup(location: unknown) {
      const move = emitter();
      const g = { api: { location, onDidLocationChange: move.on } };
      groups.push(g);
      added.fire();
      return {
        moveTo(next: unknown) {
          g.api.location = next;
          move.fire();
        },
      };
    },
  };
}

let child: ChildDocument;
let tracker: { dispose: () => void } | null = null;
beforeEach(() => {
  child = makeChildDocument();
});
afterEach(() => {
  cleanup();
  tracker?.dispose();
  tracker = null;
  child.dispose();
  vi.restoreAllMocks();
  resetAnnouncerForTests();
  vi.useRealTimers();
});

function renderApp() {
  render(
    <NotificationsProvider>
      <ToastViewport />
    </NotificationsProvider>,
  );
}

const popout = () => ({ type: 'popout', getWindow: () => child.win });
const childToast = () => child.doc.querySelector('.toast');
const mainToasts = () => document.querySelectorAll('.toast');

describe('popout 子窗显示 toast', () => {
  it('T18 popout 组存在时,notify 的 toast 同时渲染在主窗与子窗;组回到主窗后子窗副本移除', () => {
    const dock = fakeDock();
    dock.addGroup({ type: 'grid' });
    const g = dock.addGroup({ type: 'grid' });
    tracker = trackPopoutDocuments(dock.api);
    renderApp();
    act(() => g.moveTo(popout()));

    act(() => notify.error('save failed', { code: 'E_SAVE' }));
    expect(mainToasts()).toHaveLength(1);
    expect(childToast()?.textContent).toContain('save failed');
    expect(child.doc.querySelector('.toast-viewport')?.getAttribute('role')).toBe('region');

    act(() => g.moveTo({ type: 'grid' }));
    expect(childToast()).toBeNull();
    expect(mainToasts()).toHaveLength(1);
  });

  it('T18c 多个 popout 时前一个收回,后一个子窗里的 toast 不被卸载重挂(同一 DOM 实例)', () => {
    const second = makeChildDocument();
    try {
      const dock = fakeDock();
      const first = dock.addGroup(popout());
      dock.addGroup({ type: 'popout', getWindow: () => second.win });
      tracker = trackPopoutDocuments(dock.api);
      renderApp();
      act(() => notify.info('hello'));
      const before = second.doc.querySelector('.toast');
      expect(before).not.toBeNull();

      act(() => first.moveTo({ type: 'grid' }));
      expect(childToast()).toBeNull();
      expect(second.doc.querySelector('.toast')).toBe(before);
    } finally {
      cleanup(); // 先卸载 portal 再移除第二个子窗(afterEach 的 cleanup 晚于此处)
      second.dispose();
    }
  });

  it('T18b 关闭按钮在子窗也有效;在子窗悬停同样暂停计时', () => {
    vi.useFakeTimers();
    const dock = fakeDock();
    dock.addGroup(popout());
    tracker = trackPopoutDocuments(dock.api);
    renderApp();
    act(() => notify.info('hello'));
    fireEvent.mouseEnter(childToast()!);
    act(() => vi.advanceTimersByTime(20000));
    expect(childToast()).not.toBeNull();
    fireEvent.click(childToast()!.querySelector('.toast__dismiss')!);
    expect(childToast()).toBeNull();
    expect(mainToasts()).toHaveLength(0);
  });

  it('T31d 到时主窗不在前台但 popout 子窗有焦点 → 照常消失;都不在前台时等子窗获焦后从头计时', () => {
    vi.useFakeTimers();
    const dock = fakeDock();
    dock.addGroup(popout());
    tracker = trackPopoutDocuments(dock.api);
    renderApp();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const childFocus = vi.spyOn(child.doc, 'hasFocus').mockReturnValue(true);
    act(() => notify.info('in popout'));
    act(() => vi.advanceTimersByTime(10_000));
    expect(mainToasts()).toHaveLength(0);

    childFocus.mockReturnValue(false);
    act(() => notify.info('away'));
    act(() => vi.advanceTimersByTime(30_000));
    expect(mainToasts()).toHaveLength(1);
    childFocus.mockReturnValue(true);
    act(() => {
      child.win.dispatchEvent(new (child.win as Window & typeof globalThis).FocusEvent('focus'));
    });
    act(() => vi.advanceTimersByTime(9_999));
    expect(mainToasts()).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1));
    expect(mainToasts()).toHaveLength(0);
  });

  it('T19 每个窗口都有常驻 live region,但每次播报只写进一个窗口(首次出现时有焦点的子窗,否则主窗),读屏不重复播报', () => {
    const dock = fakeDock();
    dock.addGroup(popout());
    tracker = trackPopoutDocuments(dock.api);
    renderApp();
    const spokenIn = (doc: Document) =>
      [...doc.querySelectorAll('[data-live-announcer] [aria-live] > *')].map((el) => el.textContent ?? '');
    expect(child.doc.querySelectorAll('[data-live-announcer] [aria-live]')).toHaveLength(2);
    expect(document.querySelectorAll('[data-live-announcer] [aria-live]')).toHaveLength(2);
    // toast 副本本身都不是 live region
    act(() => notify.error('first'));
    const liveToast = '.toast[aria-live], .toast[role="alert"], .toast[role="status"], .toast[role="log"]';
    expect(document.querySelectorAll(liveToast)).toHaveLength(0);
    expect(child.doc.querySelectorAll(liveToast)).toHaveLength(0);
    const first = t('notifications.announce_error', { message: 'first' });
    expect(spokenIn(document)).toEqual([first]);
    expect(spokenIn(child.doc)).toEqual([]);

    vi.spyOn(child.doc, 'hasFocus').mockReturnValue(true);
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    act(() => notify.error('second'));
    expect(spokenIn(child.doc)).toEqual([t('notifications.announce_error', { message: 'second' })]);
    expect(spokenIn(document)).toEqual([first]); // 主窗没有再插入
  });
});
