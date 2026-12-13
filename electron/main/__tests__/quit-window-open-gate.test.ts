import { describe, expect, it, vi } from 'vitest';

import { createQuitWindowOpenGate, QUIT_DEFERRED_WINDOW_OPENS_MAX } from '../lib/quit-window-open-gate';

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('createQuitWindowOpenGate', () => {
  it('未在退出:立即(同步)开窗,同步抛错照常抛出', async () => {
    const gate = createQuitWindowOpenGate();
    const open = vi.fn();
    const done = gate.run(open);
    expect(open).toHaveBeenCalledTimes(1);
    await expect(done).resolves.toBeUndefined();
    expect(() =>
      gate.run(() => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
  });

  it('退出确认阶段:排队,取消退出后按顺序逐个开窗(前一个完成后再开下一个)', async () => {
    const gate = createQuitWindowOpenGate();
    const order: string[] = [];
    let finishFirst!: () => void;
    gate.quitStarted();
    const d1 = gate.run(() => {
      order.push('1 start');
      return new Promise<void>((r) => (finishFirst = () => (order.push('1 end'), r())));
    });
    const d2 = gate.run(() => {
      order.push('2');
    });
    await flush();
    expect(order).toEqual([]);
    gate.quitCancelled();
    await flush();
    expect(order).toEqual(['1 start']);
    finishFirst();
    await Promise.all([d1, d2]);
    expect(order).toEqual(['1 start', '1 end', '2']);
    // 取消后恢复正常
    gate.run(() => {
      order.push('3');
    });
    expect(order).toEqual(['1 start', '1 end', '2', '3']);
  });

  it('同一 key 的排队请求合并为一个,共享完成;不同 key / 无 key 各自开', async () => {
    const gate = createQuitWindowOpenGate();
    const x = vi.fn();
    const y = vi.fn();
    const blank = vi.fn();
    gate.quitStarted();
    const a = gate.run(x, '/ws/x');
    const b = gate.run(x, '/ws/x');
    gate.run(y, '/ws/y');
    gate.run(blank);
    gate.run(blank);
    expect(b).toBe(a);
    gate.quitCancelled();
    await a;
    await flush();
    expect(x).toHaveBeenCalledTimes(1);
    expect(y).toHaveBeenCalledTimes(1);
    expect(blank).toHaveBeenCalledTimes(2);
  });

  it('出队执行的是整条意图:取消时才执行(此时才看得到取消后恢复的窗口)', async () => {
    const gate = createQuitWindowOpenGate();
    const visible = new Set<string>();
    const created: string[] = [];
    const intent = (ws: string) => async () => {
      await Promise.resolve();
      if (visible.has(ws)) return; // 已打开 → 聚焦
      visible.add(ws);
      created.push(ws);
    };
    gate.quitStarted();
    const done = gate.run(intent('/ws2'), '/ws2');
    visible.add('/ws2'); // 已回答而隐藏的窗口在取消退出时恢复显示
    gate.quitCancelled();
    await done;
    expect(created).toEqual([]);
  });

  it('退出已确定:丢弃排队的与之后的开窗请求,调用方的等待照常结束', async () => {
    const gate = createQuitWindowOpenGate();
    const open = vi.fn();
    gate.quitStarted();
    const queued = gate.run(open, '/ws');
    gate.quitCommitted();
    await expect(queued).resolves.toBeUndefined();
    await expect(gate.run(open)).resolves.toBeUndefined();
    gate.quitCancelled(); // 已确定后的取消无效
    await flush();
    expect(open).not.toHaveBeenCalled();
  });

  it('排队有上限,超出的丢弃(合并进已有请求的不占名额)', async () => {
    const gate = createQuitWindowOpenGate();
    const open = vi.fn();
    gate.quitStarted();
    for (let i = 0; i < QUIT_DEFERRED_WINDOW_OPENS_MAX; i += 1) gate.run(open, `/ws/${i}`);
    gate.run(open, '/ws/0');
    gate.run(open);
    gate.quitCancelled();
    await flush();
    expect(open).toHaveBeenCalledTimes(QUIT_DEFERRED_WINDOW_OPENS_MAX);
  });

  it('排队的开窗失败交回其调用方,不影响其余', async () => {
    const gate = createQuitWindowOpenGate();
    const ok = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    gate.quitStarted();
    const bad = gate.run(() => {
      throw new Error('boom');
    });
    gate.run(ok);
    gate.quitCancelled();
    await expect(bad).rejects.toThrow('boom');
    await flush();
    expect(ok).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('出队途中又开始退出:其余继续排队,下次取消后再开', async () => {
    const gate = createQuitWindowOpenGate();
    const order: number[] = [];
    let finishFirst!: () => void;
    gate.quitStarted();
    gate.run(() => new Promise<void>((r) => (finishFirst = () => (order.push(1), r()))));
    gate.run(() => {
      order.push(2);
    });
    gate.quitCancelled();
    await flush();
    gate.quitStarted();
    finishFirst();
    await flush();
    expect(order).toEqual([1]);
    gate.quitCancelled();
    await flush();
    expect(order).toEqual([1, 2]);
  });
});
