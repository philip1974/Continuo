// @vitest-environment jsdom
// BDD:窗口矮时 toast 不顶出窗口上沿(VSCode notificationsToasts computeMaxDimensions / layoutContainer)。见同目录 README T32。
// jsdom 无布局:用 getBoundingClientRect 桩出视口底边、标题栏底边与各条高度;真实几何见 e2e toast-height-limit.spec.ts。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { NotificationsProvider } from '@/notifications/NotificationsProvider';
import { ToastViewport, TOAST_EDGE_GAP, fitToasts, layoutToastViewport } from '@/notifications/ToastViewport';
import { focusNotificationToast } from '@/notifications/focus-toast';
import { notify } from '@/notifications/notify';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('fitToasts(从最新到最旧)', () => {
  it('一条可用全部高度;多条一共只给 0.618 倍(含间距),放不下的旧通知隐藏', () => {
    expect(fitToasts([200], 200)).toEqual([true]);
    // 0.618 × 200 = 124:60 + 8 + 56 = 124 放得下,再加一条放不下
    expect(fitToasts([60, 56, 10], 200)).toEqual([true, true, false]);
    expect(fitToasts([60, 57], 200)).toEqual([true, false]);
  });

  it('最新一条总是显示(它的 max-height 即可用高度,正文过长在 toast 内滚动);一条放不下后更旧的也不显示', () => {
    expect(fitToasts([300, 10, 10], 200)).toEqual([true, false, false]);
    expect(fitToasts([10, 200, 10], 200)).toEqual([true, false, false]);
  });

  it('高度充足时最多仍只显示 3 条', () => {
    expect(fitToasts([10, 10, 10, 10], 10_000)).toEqual([true, true, true, false]);
  });
});

/** 桩出视口底边 / 标题栏底边 / 每条 toast 高度(按正文)。 */
function stubGeometry(viewportBottom: number, heights: Record<string, number>, titlebarBottom?: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('toast-viewport')) return { bottom: viewportBottom } as DOMRect;
    if (this.hasAttribute('data-titlebar')) return { bottom: titlebarBottom ?? 0 } as DOMRect;
    if (this.classList.contains('toast')) {
      const text = this.querySelector('.toast__message')?.textContent ?? '';
      return { height: heights[text] ?? 0 } as DOMRect;
    }
    return { bottom: 0, height: 0 } as DOMRect;
  });
}

const shownMessages = () =>
  [...document.querySelectorAll<HTMLElement>('.toast:not([data-overflow-hidden])')].map(
    (el) => el.querySelector('.toast__message')?.textContent,
  );

describe('ToastViewport 按窗口高度隐藏放不下的 toast', () => {
  function renderApp() {
    return render(
      <NotificationsProvider>
        <button type="button">outside</button>
        <ToastViewport />
      </NotificationsProvider>,
    );
  }

  it('T32 矮窗口三条长报错:只显示放得下的最新几条,单条上限写进 --toast-max-height;窗口变高后重新显示', () => {
    // 270px 窗口、状态栏上方 8px:视口底边 238,可用 238 - 12 = 226,多条共 round(226 × 0.618) = 140
    stubGeometry(238, { e1: 90, e2: 90, e3: 90 });
    renderApp();
    act(() => {
      notify.error('e1');
      notify.error('e2');
      notify.error('e3');
    });
    const viewport = document.querySelector<HTMLElement>('.toast-viewport')!;
    expect(viewport.style.getPropertyValue('--toast-max-height')).toBe(`${String(238 - TOAST_EDGE_GAP)}px`);
    expect(document.querySelectorAll('.toast')).toHaveLength(3); // 不卸载(计时 / 悬停照常)
    expect(shownMessages()).toEqual(['e3']);

    // 窗口变高(视口底边下移)→ resize 重排
    stubGeometry(800, { e1: 90, e2: 90, e3: 90 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(shownMessages()).toEqual(['e3', 'e2', 'e1']);
  });

  it('T32b 关掉最新一条后,之前因高度隐藏的旧通知重新显示', () => {
    stubGeometry(238, { a: 90, b: 90 });
    renderApp();
    act(() => {
      notify.warn('a');
      notify.warn('b');
    });
    expect(shownMessages()).toEqual(['b']);
    const newest = document.querySelector<HTMLElement>('.toast')!; // 最新在最上(DOM 第一条)
    fireEvent.click(newest.querySelector('.toast__dismiss')!);
    expect(shownMessages()).toEqual(['a']);
  });

  it('T32c 可用高度从 macOS 应用内标题栏底边算起', () => {
    const titlebar = document.createElement('header');
    titlebar.setAttribute('data-titlebar', '');
    document.body.append(titlebar);
    stubGeometry(500, { x: 10 }, 36);
    renderApp();
    act(() => notify.info('x'));
    const viewport = document.querySelector<HTMLElement>('.toast-viewport')!;
    expect(viewport.style.getPropertyValue('--toast-max-height')).toBe(`${String(500 - 36 - TOAST_EDGE_GAP)}px`);
  });

  it('T32e 不改窗口尺寸的布局变化(状态栏显示 / 隐藏、切换语言改变 toast 高度、标题栏变化)经 ResizeObserver 在下一帧重排,同一帧多次只排一次', () => {
    const observers: Array<{ readonly cb: ResizeObserverCallback; readonly targets: Element[] }> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly targets: Element[] = [];
        constructor(cb: ResizeObserverCallback) {
          observers.push({ cb, targets: this.targets });
        }
        observe(target: Element): void {
          this.targets.push(target);
        }
        unobserve(): void {}
        disconnect(): void {
          this.targets.length = 0;
        }
      },
    );
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const titlebar = document.createElement('header');
    titlebar.setAttribute('data-titlebar', '');
    document.body.append(titlebar);
    // 270px 窗口、状态栏隐藏:视口底边 270 - 12 = 258
    stubGeometry(258, { x: 10 }, 18);
    renderApp();
    act(() => notify.error('x'));
    frames.splice(0).forEach((f) => f(0));
    const viewport = document.querySelector<HTMLElement>('.toast-viewport')!;
    const maxHeight = () => viewport.style.getPropertyValue('--toast-max-height');
    expect(maxHeight()).toBe(`${String(258 - 18 - TOAST_EDGE_GAP)}px`);
    const observed = observers.flatMap((o) => o.targets);
    expect(observed).toContain(viewport); // toast 高度变化(语言切换后按钮 / 正文折行变化)改变视口尺寸
    expect(observed).toContain(titlebar);
    // 视口可用范围(底边随状态栏显示 / 隐藏移动,视口自身尺寸不变):随视口底边规则伸缩的元素
    expect(observed.some((el) => viewport.contains(el) && el !== viewport && !el.closest('.toast'))).toBe(true);

    // 重新显示状态栏(视口底边上移到 270 - 24 - 8 = 238,窗口尺寸不变、无 resize 事件)
    stubGeometry(238, { x: 10 }, 18);
    act(() => {
      for (const o of observers) o.cb([], {} as ResizeObserver);
      for (const o of observers) o.cb([], {} as ResizeObserver);
    });
    // 回调里不同步重排(重排写 --toast-max-height / 隐藏旧 toast 又改尺寸 → ResizeObserver 循环)
    expect(maxHeight()).toBe(`${String(258 - 18 - TOAST_EDGE_GAP)}px`);
    expect(frames).toHaveLength(1);
    act(() => frames.splice(0).forEach((f) => f(0)));
    expect(maxHeight()).toBe(`${String(238 - 18 - TOAST_EDGE_GAP)}px`);
  });

  it('T32d 隐藏的 toast 不参与键盘导航;焦点在将被隐藏的 toast 里时先还回进入前的位置', () => {
    stubGeometry(238, { old: 90, mid: 30, newest: 90 });
    renderApp();
    act(() => notify.warn('old'));
    const outside = document.querySelector<HTMLButtonElement>('button')!;
    outside.focus();
    expect(focusNotificationToast(document)).toBe(true);
    const oldToast = document.querySelector<HTMLElement>('.toast')!;
    expect(oldToast.contains(document.activeElement)).toBe(true);

    act(() => notify.warn('newest'));
    expect(shownMessages()).toEqual(['newest']);
    expect(oldToast.hasAttribute('data-overflow-hidden')).toBe(true);
    expect(document.activeElement).toBe(outside);

    // 直接调用重排同样不会把隐藏的那条算进导航
    layoutToastViewport(document.querySelector<HTMLElement>('.toast-viewport')!);
    expect(focusNotificationToast(document)).toBe(true);
    expect(document.activeElement?.closest('.toast')?.querySelector('.toast__message')?.textContent).toBe('newest');
  });
});
