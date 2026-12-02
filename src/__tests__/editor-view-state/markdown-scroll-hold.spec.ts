// @vitest-environment jsdom
// 切回 Markdown tab 后按源码行锚点守住阅读位置:图片等异步内容撑开高度时重新对齐,用户操作 / 外来滚动 / 超时即停。见同目录 README.md。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdScrollAnchor, MARKDOWN_SCROLL_HOLD_MS } from '../../panels/Editor/markdown-scroll-hold';

interface Observed {
  cb: () => void;
  targets: Element[];
  disconnected: boolean;
  /** observe 后尚未发出的首次回调(浏览器在下一次布局后总会发,不论尺寸是否变化)。 */
  initialPending: boolean;
}
let observers: Observed[] = [];

class FakeResizeObserver {
  private readonly entry: Observed;
  constructor(cb: () => void) {
    this.entry = { cb, targets: [], disconnected: false, initialPending: false };
    observers.push(this.entry);
  }
  observe(el: Element) {
    this.entry.targets.push(el);
    this.entry.initialPending = true;
  }
  disconnect() {
    this.entry.disconnected = true;
  }
}

const live = () => observers.filter((o) => !o.disconnected);
/** 下一帧布局(尺寸没变):只发 observe 后的首次回调,同浏览器。 */
const layout = () =>
  live()
    .filter((o) => o.initialPending)
    .forEach((o) => {
      o.initialPending = false;
      o.cb();
    });
/** 内容高度变了(图片加载完):触发所有未断开的观察者。 */
const resize = () =>
  live().forEach((o) => {
    o.initialPending = false;
    o.cb();
  });

let scroller: HTMLElement;
/** 锚点行当前相对期望位置的偏差(模拟:锚点内容在 contentShift 处,期望 scrollTop = contentShift)。 */
let anchorAt = 0;
const deviation = () => anchorAt - scroller.scrollTop;

beforeEach(() => {
  vi.useFakeTimers();
  observers = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  scroller = document.createElement('div');
  scroller.appendChild(document.createElement('div'));
  document.body.appendChild(scroller);
  scroller.scrollTop = 0;
  anchorAt = 0;
});
afterEach(() => {
  scroller.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('holdScrollAnchor', () => {
  it('开始时立即对齐到锚点;偏差不超过 1px 不写', () => {
    scroller.scrollTop = 1000;
    anchorAt = 1500;
    const stop = holdScrollAnchor(scroller, deviation);
    expect(scroller.scrollTop).toBe(1500);
    anchorAt = 1500.6;
    resize();
    expect(scroller.scrollTop).toBe(1500);
    stop();
  });

  it('观察滚动容器的内容元素;内容撑高(锚点下移)时重新对齐', () => {
    anchorAt = 400;
    const stop = holdScrollAnchor(scroller, deviation);
    expect(observers[0]?.targets).toContain(scroller.firstElementChild);
    anchorAt = 700; // 上方图片加载完,锚点行被推下 300px
    resize();
    expect(scroller.scrollTop).toBe(700);
    stop();
  });

  it.each(['wheel', 'pointerdown', 'keydown', 'touchstart'])('用户 %s 后不再对齐', (type) => {
    anchorAt = 400;
    holdScrollAnchor(scroller, deviation);
    scroller.dispatchEvent(new Event(type, { bubbles: true }));
    anchorAt = 700;
    resize();
    expect(scroller.scrollTop).toBe(400);
  });

  it('外来滚动(不是自己写的值,且已偏离锚点:定位 / 大纲跳转 / 拖滚动条)后不再对齐', () => {
    anchorAt = 400;
    holdScrollAnchor(scroller, deviation);
    scroller.scrollTop = 2000;
    scroller.dispatchEvent(new Event('scroll'));
    anchorAt = 700;
    resize();
    expect(scroller.scrollTop).toBe(2000);
  });

  it('恢复同帧程序定位(打开并定位)写了 scrollTop,ResizeObserver 首次回调先于 scroll 事件到达 → 不拉回,停止守住', () => {
    scroller.scrollTop = 300;
    anchorAt = 300;
    holdScrollAnchor(scroller, deviation);
    scroller.scrollTop = 1700; // 定位(下一帧 rAF)写入,其 scroll 事件要到下一帧才发
    layout();
    expect(scroller.scrollTop).toBe(1700);
    scroller.dispatchEvent(new Event('scroll'));
    anchorAt = 600;
    resize();
    expect(scroller.scrollTop).toBe(1700);
    expect(observers.every((o) => o.disconnected)).toBe(true);
  });

  it('内容尺寸变化与程序定位同帧(scroll 事件未到)→ 不按旧锚点拉回', () => {
    scroller.scrollTop = 300;
    anchorAt = 300;
    holdScrollAnchor(scroller, deviation);
    layout();
    scroller.scrollTop = 1700;
    anchorAt = 500; // 同帧图片加载完
    resize();
    expect(scroller.scrollTop).toBe(1700);
  });

  it('首次回调时没人动过 scrollTop → 照常对齐(observe 前内容已撑开)', () => {
    scroller.scrollTop = 300;
    anchorAt = 300;
    holdScrollAnchor(scroller, deviation);
    anchorAt = 450;
    layout();
    expect(scroller.scrollTop).toBe(450);
  });

  it('浏览器滚动锚定改了 scrollTop 但仍在锚点上 → 继续守住', () => {
    anchorAt = 400;
    holdScrollAnchor(scroller, deviation);
    anchorAt = 700;
    scroller.scrollTop = 700; // overflow-anchor 随内容撑高一起调整
    scroller.dispatchEvent(new Event('scroll'));
    anchorAt = 900;
    resize();
    expect(scroller.scrollTop).toBe(900);
  });

  it('超时后停止,观察者断开', () => {
    anchorAt = 400;
    holdScrollAnchor(scroller, deviation);
    vi.advanceTimersByTime(MARKDOWN_SCROLL_HOLD_MS);
    expect(observers.every((o) => o.disconnected)).toBe(true);
    anchorAt = 700;
    resize();
    expect(scroller.scrollTop).toBe(400);
  });

  it('量不到锚点(null)时不动', () => {
    scroller.scrollTop = 123;
    const stop = holdScrollAnchor(scroller, () => null);
    resize();
    expect(scroller.scrollTop).toBe(123);
    stop();
  });

  it('stop() 后解除监听', () => {
    anchorAt = 400;
    const stop = holdScrollAnchor(scroller, deviation);
    stop();
    anchorAt = 700;
    resize();
    expect(scroller.scrollTop).toBe(400);
  });
});
