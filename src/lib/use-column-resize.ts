// 侧栏宽度拖拽。借鉴 Lokus useColumnResize 模式,纯函数 + 薄壳 hook。
// computeNewWidth / clampWidth 单测,hook 真行为留 E2E。

import { useCallback, useRef } from 'react';
import { forceDragCursor } from './drag-cursor';

export function clampWidth(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.max(min, Math.min(max, value));
}

/**
 * 由起始 X 与起始宽度算出新宽度(左侧栏的右边拖:向右拖 → 宽度增)。
 */
export function computeNewWidth(
  startX: number,
  startW: number,
  currentX: number,
  min: number,
  max: number,
): number {
  return clampWidth(startW + (currentX - startX), min, max);
}

export interface ColumnResizeOptions {
  /** 起拖时读当前宽度. */
  getCurrent: () => number;
  /** pointermove 写新宽度. */
  setCurrent: (next: number) => void;
  min: number;
  max: number;
}

/**
 * 返回 pointerdown handler,绑到拖拽 div(该 div 须 `touch-action: none`,否则触摸拖动被浏览器当滚动手势 pointercancel)。
 * 用 pointer 事件而非 mouse 事件:触摸拖动不产生兼容 mousemove(VSCode sash.ts 另走 Gesture 触摸路径,这里 pointer 事件一套覆盖)。
 * 内部注册 document pointermove/pointerup/pointercancel,拖动期间全局强制 col-resize 光标(forceDragCursor)、body userSelect=none 防误选文本;
 * 窗口失焦(收不到 pointerup)、多键按住时松开其中任一键同样结束。
 */
export function useColumnResize(opts: ColumnResizeOptions) {
  const optsRef = useRef(opts);
  optsRef.current = opts;

  return useCallback((e: React.PointerEvent<HTMLElement>) => {
    // 不 preventDefault:取消 pointerdown 会让 Chromium 不再派发兼容 mousedown / mousemove / mouseup,
    // 屏幕录制模式(只听 mouse 事件)拖分隔条时不显示鼠标圆圈。防抢焦点 / 文本选择由调用方在 mousedown 上 preventDefault。
    const { getCurrent, setCurrent, min, max } = optsRef.current;
    const startX = e.clientX;
    const startW = getCurrent();
    // 当前按住的按键位;任一按键松开即结束(VSCode sash.ts 任意 mouseup 结束)。多键按住时松开其中一个
    // 不派发 pointerup,只派发 buttons 变少的 pointermove
    let held = e.buttons;
    // 指针移出窗口也继续收到 pointermove / pointerup
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 指针已不活动(InvalidPointerId 等):仍按 document 监听拖动
    }

    const onMove = (ev: PointerEvent) => {
      if ((held & ~ev.buttons) !== 0) {
        onUp();
        return;
      }
      held = ev.buttons;
      setCurrent(computeNewWidth(startX, startW, ev.clientX, min, max));
    };
    const releaseCursor = forceDragCursor(document, 'col-resize');
    const onUp = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
      releaseCursor();
      document.body.style.userSelect = '';
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
    document.body.style.userSelect = 'none';
  }, []);
}
