import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  SIDEBAR_DEFAULT_WIDTH,
  useLayoutUiStore,
} from '../../stores/layout-ui.store';

beforeEach(() => {
  useLayoutUiStore.setState({
    sidebarOpen: true,
    sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  });
});

describe('layout-ui.store', () => {
  it('setSidebarOpen 写入相同值时不通知订阅者', () => {
    const listener = vi.fn();
    const unsubscribe = useLayoutUiStore.subscribe(listener);

    try {
      useLayoutUiStore.getState().setSidebarOpen(true);

      expect(useLayoutUiStore.getState().sidebarOpen).toBe(true);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('setSidebarWidth 写入相同值时不通知订阅者', () => {
    const listener = vi.fn();
    const unsubscribe = useLayoutUiStore.subscribe(listener);

    try {
      useLayoutUiStore.getState().setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);

      expect(useLayoutUiStore.getState().sidebarWidth).toBe(
        SIDEBAR_DEFAULT_WIDTH,
      );
      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  // 页面缩放 / HiDPI 下拖动的 clientX 带小数;持久化 schema 要求整数,小数宽度会让每次 explorer:write 整份被拒(会话快照全丢)
  it('拖成小数宽度 → 存成整数', () => {
    useLayoutUiStore.getState().setSidebarWidth(293.6666);
    expect(useLayoutUiStore.getState().sidebarWidth).toBe(294);
  });
});
