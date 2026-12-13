// @vitest-environment jsdom
// 同组切换 dock 面板回来时内容滚动位置保持。行为见同目录 README。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { DockviewReact, type DockviewApi } from 'dockview-react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/co-api', () => ({ coApi: {} }));

import { setLocale } from '@/i18n/translate';
import { createTestCoApp } from '../../plugins/test-utils';
import { createPanelComponents } from '../../shell/dock/panel-components';
import { keepScrollWhileHidden } from '../../shell/dock/keep-scroll-while-hidden';

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
);

afterEach(cleanup);

/** 浏览器把元素卸下再插回后滚动归零;jsdom 不模拟布局,手动归零。 */
function resetLikeDetach(el: HTMLElement): void {
  el.scrollTop = 0;
  el.scrollLeft = 0;
}

function scrollTo(el: HTMLElement, top: number, left = 0): void {
  el.scrollTop = top;
  el.scrollLeft = left;
  el.dispatchEvent(new Event('scroll'));
}

function setup() {
  setLocale('en');
  const coApp = createTestCoApp('1.0.0');
  const scroller = (testId: string) => (
    <div data-testid={testId} style={{ overflow: 'auto', height: 100 }}>
      <div style={{ height: 5000 }} />
    </div>
  );
  coApp.panels.register({ type: 'doc', title: 'Doc', factory: () => scroller('doc-scroller') });
  coApp.panels.register({ type: 'terminal', title: 'Terminal', factory: () => scroller('term-scroller') });
  coApp.panels.register({ type: 'other', title: 'Other', factory: () => <div>other</div> });
  let api: DockviewApi | null = null;
  function Host(): React.ReactElement {
    const components = React.useMemo(() => createPanelComponents(coApp.panels, coApp.panels.getAll()), []);
    return (
      <div style={{ width: 400, height: 300 }}>
        <DockviewReact components={components} onReady={(e) => (api = e.api)} />
      </div>
    );
  }
  const view = render(<Host />);
  return { api: () => api!, view };
}

describe('dock 面板同组切换 · 滚动保持', () => {
  it('滚到中段 → 切到同组别的面板 → 切回 → 滚动位置恢复', () => {
    const { api, view } = setup();
    act(() => {
      api().addPanel({ id: 'doc-1', component: 'doc', title: 'Doc' });
      api().addPanel({ id: 'other-1', component: 'other', title: 'Other', position: { referencePanel: 'doc-1', direction: 'within' } });
      api().getPanel('doc-1')!.api.setActive();
    });
    const el = view.getByTestId('doc-scroller');
    act(() => scrollTo(el, 1200, 30));
    act(() => api().getPanel('other-1')!.api.setActive());
    expect(el.isConnected).toBe(false); // dockview 卸下了内容 DOM
    resetLikeDetach(el);
    act(() => api().getPanel('doc-1')!.api.setActive());
    expect(el.isConnected).toBe(true);
    expect(el.scrollTop).toBe(1200);
    expect(el.scrollLeft).toBe(30);
  });

  // 面板已是所在组的活动面板、组非活动(别的组活动)时再激活它(「查看:显示输出」等):dockview openPanel 走 renderPanel,
  // 把内容 DOM 摘下再插回(滚动归零),面板始终可见、不派发可见性事件,只派发 active 变化。
  it('组非活动时再激活组内已显示的面板(内容 DOM 被重新插回)→ 滚动位置恢复', () => {
    const { api, view } = setup();
    act(() => {
      api().addPanel({ id: 'doc-1', component: 'doc', title: 'Doc' });
      api().addPanel({ id: 'other-1', component: 'other', title: 'Other', position: { referencePanel: 'doc-1', direction: 'right' } });
    });
    const el = view.getByTestId('doc-scroller');
    act(() => scrollTo(el, 1200, 30));
    act(() => api().getPanel('other-1')!.api.setActive());
    expect(api().getPanel('doc-1')!.api.isVisible).toBe(true);
    resetLikeDetach(el);
    act(() => api().getPanel('doc-1')!.api.setActive());
    expect(el.scrollTop).toBe(1200);
    expect(el.scrollLeft).toBe(30);
  });

  it('终端面板不挂(xterm 自管视口)', () => {
    const { api, view } = setup();
    act(() => {
      api().addPanel({ id: 'term-1', component: 'terminal', title: 'Terminal' });
      api().addPanel({ id: 'other-1', component: 'other', title: 'Other', position: { referencePanel: 'term-1', direction: 'within' } });
      api().getPanel('term-1')!.api.setActive();
    });
    const el = view.getByTestId('term-scroller');
    act(() => scrollTo(el, 900));
    act(() => api().getPanel('other-1')!.api.setActive());
    resetLikeDetach(el);
    act(() => api().getPanel('term-1')!.api.setActive());
    expect(el.scrollTop).toBe(0);
  });
});

describe('keepScrollWhileHidden', () => {
  function fakeApi(isVisible = true) {
    let cb: ((e: { isVisible: boolean }) => void) | null = null;
    const dispose = vi.fn(() => {
      cb = null;
    });
    return {
      api: {
        isVisible,
        onDidVisibilityChange: (fn: (e: { isVisible: boolean }) => void) => {
          cb = fn;
          return { dispose };
        },
      },
      fire: (v: boolean) => cb?.({ isVisible: v }),
      dispose,
    };
  }

  function mount() {
    const root = document.createElement('div');
    const a = document.createElement('div');
    const b = document.createElement('div');
    root.append(a, b);
    document.body.appendChild(root);
    return { root, a, b };
  }

  it('隐藏期间派发的滚动事件(归零后的值)不记录', () => {
    const { root, a } = mount();
    const f = fakeApi();
    keepScrollWhileHidden(root, f.api);
    scrollTo(a, 500);
    f.fire(false);
    scrollTo(a, 0);
    f.fire(true);
    expect(a.scrollTop).toBe(500);
  });

  it('已脱离文档的元素派发的滚动事件不记录', () => {
    const { root, a } = mount();
    const f = fakeApi();
    keepScrollWhileHidden(root, f.api);
    scrollTo(a, 500);
    root.remove();
    scrollTo(a, 0);
    document.body.appendChild(root);
    f.fire(true);
    expect(a.scrollTop).toBe(500);
  });

  it('已从面板移除的元素不再恢复;各滚动容器分别恢复', () => {
    const { root, a, b } = mount();
    const f = fakeApi();
    keepScrollWhileHidden(root, f.api);
    scrollTo(a, 300);
    scrollTo(b, 700);
    a.remove();
    f.fire(false);
    resetLikeDetach(a);
    resetLikeDetach(b);
    f.fire(true);
    expect(a.scrollTop).toBe(0);
    expect(b.scrollTop).toBe(700);
  });

  it('注销后不再记录 / 恢复', () => {
    const { root, a } = mount();
    const f = fakeApi();
    const off = keepScrollWhileHidden(root, f.api);
    scrollTo(a, 300);
    off();
    expect(f.dispose).toHaveBeenCalledTimes(1);
    resetLikeDetach(a);
    f.fire(true);
    expect(a.scrollTop).toBe(0);
  });

  function fakeLocationApi() {
    const f = fakeApi();
    let cb: (() => void) | null = null;
    const api = {
      ...f.api,
      onDidLocationChange: (fn: () => void) => {
        cb = fn;
        return { dispose: () => (cb = null) };
      },
    };
    return { ...f, api, move: () => cb?.() };
  }

  it('弹出到 popout 子窗 / 收回主窗(location 变化,内容 DOM 搬到另一文档)→ 搬家落定后恢复滚动位置', async () => {
    const { root, a } = mount();
    const f = fakeLocationApi();
    keepScrollWhileHidden(root, f.api);
    scrollTo(a, 500);
    resetLikeDetach(a); // 搬家后浏览器把 scrollTop 归零(不一定派发 scroll 事件)
    f.move();
    await Promise.resolve();
    expect(a.scrollTop).toBe(500);
  });

  it('面板变为活动时只写回被归零的容器(内容 DOM 被重新插回);未归零的(尚未派发的程序滚动)不改', () => {
    const { root, a, b } = mount();
    let activeCb: ((e: { isActive: boolean }) => void) | null = null;
    const f = fakeApi();
    keepScrollWhileHidden(root, {
      ...f.api,
      onDidActiveChange: (fn: (e: { isActive: boolean }) => void) => {
        activeCb = fn;
        return { dispose: () => (activeCb = null) };
      },
    });
    scrollTo(a, 500);
    scrollTo(b, 700);
    resetLikeDetach(a);
    b.scrollTop = 40; // 程序刚滚过、scroll 事件尚未派发
    activeCb!({ isActive: false });
    expect(a.scrollTop).toBe(0);
    activeCb!({ isActive: true });
    expect(a.scrollTop).toBe(500);
    expect(b.scrollTop).toBe(40);
  });

  it('标了 data-keep-scroll-bottom 的容器(跟随底部的输出区)重新显示 / 搬家后回到底部(隐藏期间内容增长也是)', async () => {
    const { root, a } = mount();
    let height = 800;
    Object.defineProperty(a, 'scrollHeight', { configurable: true, get: () => height });
    a.setAttribute('data-keep-scroll-bottom', '');
    const f = fakeLocationApi();
    keepScrollWhileHidden(root, f.api);
    scrollTo(a, 0); // 记下时内容还不够一屏
    f.fire(false);
    height = 2000;
    f.fire(true);
    expect(a.scrollTop).toBe(2000);
    resetLikeDetach(a);
    f.move();
    await Promise.resolve();
    expect(a.scrollTop).toBe(2000);
  });

  it('data-keep-scroll-bottom-once 只在下一次写回时到底部一次并清除(不依赖 scroll 事件),之后写回到底后的位置', () => {
    const { root, a } = mount();
    let height = 0; // 不足一屏:写到底部 scrollTop 仍为 0,不派发 scroll 事件
    Object.defineProperty(a, 'scrollHeight', { configurable: true, get: () => height });
    const f = fakeApi();
    keepScrollWhileHidden(root, f.api);
    scrollTo(a, 600);
    f.fire(false);
    resetLikeDetach(a);
    a.setAttribute('data-keep-scroll-bottom-once', '');
    f.fire(true);
    expect(a.scrollTop).toBe(0);
    expect(a.hasAttribute('data-keep-scroll-bottom-once')).toBe(false);
    height = 8000; // 之后内容增长(锁定,不跟随)
    f.fire(false);
    f.fire(true);
    expect(a.scrollTop).toBe(0); // 不到底部,也不写回旧的 600
  });
});
