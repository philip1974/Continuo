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

function fireMouse(type: 'mousemove' | 'mouseup', x: number): void {
  document.dispatchEvent(
    new MouseEvent(type, { clientX: x, bubbles: true }),
  );
}

function makeMouseDown(clientX: number): React.MouseEvent {
  const preventDefault = vi.fn();
  return {
    clientX,
    preventDefault,
  } as unknown as React.MouseEvent;
}

describe('useColumnResize — left-to-right', () => {
  it('mousedown 后 mousemove → setCurrent 拿到新宽度;mouseup 移除监听', () => {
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
    const md = makeMouseDown(100);
    result.current(md);
    expect(md.preventDefault).toHaveBeenCalledTimes(1);
    // 拖动期间全局强制 col-resize(经过 cursor:pointer 元素也不变;VSCode sash.ts `* { cursor: X !important; }`)
    expect(forcedCursor()).toBe('col-resize');
    expect(document.body.style.userSelect).toBe('none');

    fireMouse('mousemove', 150);
    expect(setCurrent).toHaveBeenLastCalledWith(330); // 280 + (150-100)

    fireMouse('mousemove', 50);
    expect(setCurrent).toHaveBeenLastCalledWith(230); // 280 + (50-100)

    fireMouse('mouseup', 50);
    expect(forcedCursor()).toBeNull();
    expect(document.body.style.userSelect).toBe('');

    // 上抬后再移动不应触发
    setCurrent.mockClear();
    fireMouse('mousemove', 200);
    expect(setCurrent).not.toHaveBeenCalled();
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
    result.current(makeMouseDown(100));
    fireMouse('mousemove', 1000); // 280+900 = 1180 → 500
    expect(setCurrent).toHaveBeenLastCalledWith(500);

    fireMouse('mousemove', -1000); // 280-1100 = -820 → 200
    expect(setCurrent).toHaveBeenLastCalledWith(200);
    fireMouse('mouseup', 0);
  });

  it('拖动中窗口失焦(收不到 mouseup)→ 结束拖动:移除全局光标与监听', () => {
    let width = 280;
    const setCurrent = vi.fn((n: number) => {
      width = n;
    });
    const { result } = renderHook(() =>
      useColumnResize({ getCurrent: () => width, setCurrent, min: 200, max: 500 }),
    );
    result.current(makeMouseDown(100));
    expect(forcedCursor()).toBe('col-resize');
    window.dispatchEvent(new Event('blur'));
    expect(forcedCursor()).toBeNull();
    expect(document.body.style.userSelect).toBe('');
    fireMouse('mousemove', 200);
    expect(setCurrent).not.toHaveBeenCalled();
  });
});

describe('useColumnResize — 多次拖拽', () => {
  it('每次 mousedown 重新读 getCurrent', () => {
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
    result.current(makeMouseDown(0));
    fireMouse('mousemove', 50);
    expect(setCurrent).toHaveBeenLastCalledWith(250);
    fireMouse('mouseup', 50);

    result.current(makeMouseDown(0));
    fireMouse('mousemove', 50);
    expect(setCurrent).toHaveBeenLastCalledWith(300); // 250 + 50
    fireMouse('mouseup', 50);
  });
});
