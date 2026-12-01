import { describe, expect, it, vi } from 'vitest';

import { createQuitWindowOpenGate, QUIT_DEFERRED_WINDOW_OPENS_MAX } from '../lib/quit-window-open-gate';

describe('createQuitWindowOpenGate', () => {
  it('未在退出:立即开窗', () => {
    const gate = createQuitWindowOpenGate();
    const open = vi.fn();
    expect(gate.run(open)).toBe('opened');
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('退出确认阶段:排队,取消退出后按顺序开窗', () => {
    const gate = createQuitWindowOpenGate();
    const order: number[] = [];
    gate.quitStarted();
    expect(gate.run(() => order.push(1))).toBe('deferred');
    expect(gate.run(() => order.push(2))).toBe('deferred');
    expect(order).toEqual([]);
    gate.quitCancelled();
    expect(order).toEqual([1, 2]);
    // 取消后恢复正常
    expect(gate.run(() => order.push(3))).toBe('opened');
    expect(order).toEqual([1, 2, 3]);
  });

  it('退出已确定:丢弃排队的与之后的开窗请求', () => {
    const gate = createQuitWindowOpenGate();
    const open = vi.fn();
    gate.quitStarted();
    gate.run(open);
    gate.quitCommitted();
    expect(gate.run(open)).toBe('dropped');
    gate.quitCancelled(); // 已确定后的取消无效
    expect(open).not.toHaveBeenCalled();
  });

  it('排队有上限,超出的丢弃', () => {
    const gate = createQuitWindowOpenGate();
    const open = vi.fn();
    gate.quitStarted();
    for (let i = 0; i < QUIT_DEFERRED_WINDOW_OPENS_MAX; i += 1) expect(gate.run(open)).toBe('deferred');
    expect(gate.run(open)).toBe('dropped');
    gate.quitCancelled();
    expect(open).toHaveBeenCalledTimes(QUIT_DEFERRED_WINDOW_OPENS_MAX);
  });

  it('排队的开窗抛错不影响其余', () => {
    const gate = createQuitWindowOpenGate();
    const ok = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    gate.quitStarted();
    gate.run(() => {
      throw new Error('boom');
    });
    gate.run(ok);
    gate.quitCancelled();
    expect(ok).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
