// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';
import { useColumnResize } from '../../lib/use-column-resize';

beforeEach(() => {
  document.body.style.userSelect = '';
});

afterEach(() => {
  cleanup();
  document.head.replaceChildren();
});

/** 当前文档里强制全局光标的样式(无 → null)。 */
function forcedCursor(): string | null {
  const texts = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '');
  const hit = texts.map((t) => /^\*\s*\{\s*cursor:\s*([\w-]+)\s*!important;?\s*\}$/.exec(t.trim())).find(Boolean);
  return hit ? hit[1]! : null;
}

// jsdom 无 PointerEvent 构造器:用同名 type 的 MouseEvent(监听按 type 匹配)
function firePointer(type: 'pointermove' | 'pointerup' | 'pointercancel', x: number): void {
  document.dispatchEvent(new MouseEvent(type, { clientX: x, bubbles: true }));
}

/** 只派发兼容 mouse 事件(触摸拖动不会有;旧实现只听这些) */
function fireMouse(type: 'mousemove' | 'mouseup', x: number): void {
  document.dispatchEvent(new MouseEvent(type, { clientX: x, bubbles: true }));
}

function makePointerDown(clientX: number) {
  const preventDefault = vi.fn();
  const setPointerCapture = vi.fn();
  const ev = {
    clientX,
    pointerId: 7,
    pointerType: 'touch',
    preventDefault,
    currentTarget: { setPointerCapture },
  } as unknown as React.PointerEvent<HTMLElement>;
  return { ev, preventDefault, setPointerCapture };
}

describe('useColumnResize — left-to-right', () => {
  it('pointerdown 后 pointermove → setCurrent 拿到新宽度;pointerup 移除监听', () => {
    let width = 280;
    const setCurrent = vi.fn((next: number) => {
      width = next;
    });
    const { result } = renderHook(() =>
      useColumnResize({
        getCurrent: () => width,
        setCurrent,
        min: 200,
        max: 500,
      }),
    );
    const pd = makePointerDown(100);
    result.current(pd.ev);
    expect(pd.preventDefault).toHaveBeenCalledTimes(1);
    // 指针移出分隔条 / 窗口也继续收到事件
    expect(pd.setPointerCapture).toHaveBeenCalledWith(7);
    // 拖动期间全局强制 col-resize(经过 cursor:pointer 元素也不变;VSCode sash.ts `* { cursor: X !important; }`)
    expect(forcedCursor()).toBe('col-resize');
    expect(document.body.style.userSelect).toBe('none');

    firePointer('pointermove', 150);
    expect(setCurrent).toHaveBeenLastCalledWith(330); // 280 + (150-100)

    firePointer('pointermove', 50);
    expect(setCurrent).toHaveBeenLastCalledWith(230); // 280 + (50-100)

    firePointer('pointerup', 50);
    expect(forcedCursor()).toBeNull();
    expect(document.body.style.userSelect).toBe('');

    // 上抬后再移动不应触发
    setCurrent.mockClear();
    firePointer('pointermove', 200);
    expect(setCurrent).not.toHaveBeenCalled();
  });

  it('只有 pointer 事件(触摸拖动没有兼容 mousemove / mouseup)也能拖;兼容 mouse 事件不重复驱动', () => {
    let width = 280;
    const setCurrent = vi.fn((n: number) => {
      width = n;
    });
    const { result } = renderHook(() =>
      useColumnResize({ getCurrent: () => width, setCurrent, min: 200, max: 500 }),
    );
    result.current(makePointerDown(100).ev);
    fireMouse('mousemove', 300);
    expect(setCurrent).not.toHaveBeenCalled();
    firePointer('pointermove', 160);
    expect(setCurrent).toHaveBeenLastCalledWith(340);
    firePointer('pointerup', 160);
  });

  it('clamp 到 min/max', () => {
    let width = 280;
    const setCurrent = vi.fn((n: number) => {
      width = n;
    });
    const { result } = renderHook(() =>
      useColumnResize({
        getCurrent: () => width,
        setCurrent,
        min: 200,
        max: 500,
      }),
    );
    result.current(makePointerDown(100).ev);
    firePointer('pointermove', 1000); // 280+900 = 1180 → 500
    expect(setCurrent).toHaveBeenLastCalledWith(500);

    firePointer('pointermove', -1000); // 280-1100 = -820 → 200
    expect(setCurrent).toHaveBeenLastCalledWith(200);
    firePointer('pointerup', 0);
  });

  it('pointercancel(触摸被系统取消)→ 结束拖动:移除全局光标与监听', () => {
    let width = 280;
    const setCurrent = vi.fn((n: number) => {
      width = n;
    });
    const { result } = renderHook(() =>
      useColumnResize({ getCurrent: () => width, setCurrent, min: 200, max: 500 }),
    );
    result.current(makePointerDown(100).ev);
    firePointer('pointercancel', 100);
    expect(forcedCursor()).toBeNull();
    expect(document.body.style.userSelect).toBe('');
    firePointer('pointermove', 200);
    expect(setCurrent).not.toHaveBeenCalled();
  });

  it('setPointerCapture 抛错(指针已不活动)仍照常拖动', () => {
    let width = 280;
    const setCurrent = vi.fn((n: number) => {
      width = n;
    });
    const { result } = renderHook(() =>
      useColumnResize({ getCurrent: () => width, setCurrent, min: 200, max: 500 }),
    );
    const pd = makePointerDown(100);
    pd.setPointerCapture.mockImplementation(() => {
      throw new DOMException('no active pointer', 'NotFoundError');
    });
    result.current(pd.ev);
    firePointer('pointermove', 120);
    expect(setCurrent).toHaveBeenLastCalledWith(300);
    firePointer('pointerup', 120);
    expect(forcedCursor()).toBeNull();
  });

  it('拖动中窗口失焦(收不到 pointerup)→ 结束拖动:移除全局光标与监听', () => {
    let width = 280;
    const setCurrent = vi.fn((n: number) => {
      width = n;
    });
    const { result } = renderHook(() =>
      useColumnResize({ getCurrent: () => width, setCurrent, min: 200, max: 500 }),
    );
    result.current(makePointerDown(100).ev);
    expect(forcedCursor()).toBe('col-resize');
    window.dispatchEvent(new Event('blur'));
    expect(forcedCursor()).toBeNull();
    expect(document.body.style.userSelect).toBe('');
    firePointer('pointermove', 200);
    expect(setCurrent).not.toHaveBeenCalled();
  });
});

describe('useColumnResize — 多次拖拽', () => {
  it('每次 pointerdown 重新读 getCurrent', () => {
    let width = 200;
    const setCurrent = vi.fn((n: number) => {
      width = n;
    });
    const { result } = renderHook(() =>
      useColumnResize({
        getCurrent: () => width,
        setCurrent,
        min: 100,
        max: 1000,
      }),
    );
    result.current(makePointerDown(0).ev);
    firePointer('pointermove', 50);
    expect(setCurrent).toHaveBeenLastCalledWith(250);
    firePointer('pointerup', 50);

    result.current(makePointerDown(0).ev);
    firePointer('pointermove', 50);
    expect(setCurrent).toHaveBeenLastCalledWith(300); // 250 + 50
    firePointer('pointerup', 50);
  });
});
