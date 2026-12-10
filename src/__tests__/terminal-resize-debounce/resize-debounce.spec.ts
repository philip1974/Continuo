import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { resizeSpy } = vi.hoisted(() => ({
  resizeSpy: vi.fn(async () => ({ ok: true })),
}));
vi.mock('@/lib/co-api', () => ({ coApi: { terminal: { resize: resizeSpy } } }));
vi.mock('@xterm/xterm', () => ({ Terminal: vi.fn() }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: vi.fn() }));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: vi.fn() }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: vi.fn() }));
// co-app → dock-api-ref → wrap-panel-close → panel-focus 在模块加载时建终端句柄表(createCallbackRegistry)
vi.mock('@continuo-terminal/react-terminal', () => ({
  createCallbackRegistry: () => ({ register: () => () => {}, get: () => undefined }),
}));

import { createResizeDebouncer, fitAndResize } from '../../panels/Terminal/useTerminal';

function makeTerm(bufferLines: number) {
  const term = {
    cols: 80,
    rows: 24,
    // xterm 挂在容器(term.open(container))里;FitAddon 按 element.parentElement 的尺寸算行列
    element: { parentElement: { clientWidth: 800, clientHeight: 480 } },
    buffer: { normal: { length: bufferLines } },
    resize: vi.fn((cols: number, rows: number) => {
      term.cols = cols;
      term.rows = rows;
    }),
  };
  return term;
}

function makeFit(term: ReturnType<typeof makeTerm>) {
  const fit = {
    container: { cols: 80, rows: 24 },
    proposeDimensions: () => ({ ...fit.container }),
    fit: vi.fn(() => {
      const d = fit.container;
      if (d.cols !== term.cols || d.rows !== term.rows) term.resize(d.cols, d.rows);
    }),
  };
  return fit;
}

function setup(bufferLines: number) {
  const term = makeTerm(bufferLines);
  const fit = makeFit(term);
  const lastSize = { current: { cols: 80, rows: 24 } as { cols: number; rows: number } | null };
  const debouncer = createResizeDebouncer(term as never, fit as never, 't1', lastSize);
  return { term, fit, debouncer };
}

describe('terminal resize debounce · 长 buffer 列变化合并 reflow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resizeSpy.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('短 buffer(<200 行):立即 fit 并同步 PTY', () => {
    const { term, fit, debouncer } = setup(50);
    fit.container = { cols: 100, rows: 24 };
    debouncer.request();
    expect(term.cols).toBe(100);
    expect(resizeSpy).toHaveBeenLastCalledWith('t1', 100, 24);
  });

  it('长 buffer:拖拽中连续列变化只在停下 100ms 后 reflow 一次(取最新尺寸)', () => {
    const { term, fit, debouncer } = setup(5000);
    for (const cols of [90, 100, 110]) {
      fit.container = { cols, rows: 24 };
      debouncer.request();
      vi.advanceTimersByTime(16);
    }
    expect(term.resize).not.toHaveBeenCalled();
    expect(resizeSpy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(term.resize).toHaveBeenCalledTimes(1);
    expect(term.cols).toBe(110);
    expect(resizeSpy).toHaveBeenCalledTimes(1);
    expect(resizeSpy).toHaveBeenLastCalledWith('t1', 110, 24);
  });

  it('长 buffer:行变化立即生效并同步 PTY', () => {
    const { term, fit, debouncer } = setup(5000);
    fit.container = { cols: 80, rows: 40 };
    debouncer.request();
    expect(term.rows).toBe(40);
    expect(resizeSpy).toHaveBeenLastCalledWith('t1', 80, 40);
  });

  it('flush:立即按最新尺寸 fit,撤销未触发的防抖', () => {
    const { term, fit, debouncer } = setup(5000);
    fit.container = { cols: 120, rows: 24 };
    debouncer.request();
    debouncer.flush();
    expect(term.cols).toBe(120);
    expect(resizeSpy).toHaveBeenLastCalledWith('t1', 120, 24);
    vi.advanceTimersByTime(500);
    expect(term.resize).toHaveBeenCalledTimes(1);
  });

  // 被最大化的组挡住:dockview 把其它组宽度压成 0(元素不卸载、高度不变),FitAddon 按下限提议 cols=2。
  // VSCode terminalInstance.layout 宽或高 <= 0 直接 return、_evaluateColsAndRows 返回 null 保留上次行列。
  describe.each([
    ['0 宽', { clientWidth: 0, clientHeight: 480 }],
    ['0 高', { clientWidth: 800, clientHeight: 0 }],
  ])('容器 %s:不 fit、不 resize PTY,保留上次行列', (_label, hidden) => {
    it.each([50, 5000])('buffer %i 行:request / flush 都不改网格', (lines) => {
      const { term, fit, debouncer } = setup(lines);
      term.element.parentElement = { ...hidden };
      fit.container = { cols: 2, rows: hidden.clientHeight ? 24 : 1 };
      debouncer.request();
      debouncer.flush();
      vi.advanceTimersByTime(500);
      expect(fit.fit).not.toHaveBeenCalled();
      expect(term.resize).not.toHaveBeenCalled();
      expect(resizeSpy).not.toHaveBeenCalled();
      expect([term.cols, term.rows]).toEqual([80, 24]);
    });

    it('fitAndResize 也不 fit、不 resize', () => {
      const { term, fit } = setup(50);
      term.element.parentElement = { ...hidden };
      fit.container = { cols: 2, rows: 24 };
      const lastSize = { current: { cols: 80, rows: 24 } as { cols: number; rows: number } | null };
      expect(fitAndResize(term as never, fit as never, 't1', lastSize)).toBe(false);
      expect(fit.fit).not.toHaveBeenCalled();
      expect(resizeSpy).not.toHaveBeenCalled();
    });

    it('挡住前已排队的列防抖到期时也不 reflow;恢复显示后按新尺寸 fit 一次', () => {
      const { term, fit, debouncer } = setup(5000);
      fit.container = { cols: 100, rows: 24 };
      debouncer.request(); // 排队 100ms 列防抖
      term.element.parentElement = { ...hidden };
      fit.container = { cols: 2, rows: 24 };
      vi.advanceTimersByTime(500);
      expect(term.resize).not.toHaveBeenCalled();
      expect(resizeSpy).not.toHaveBeenCalled();
      term.element.parentElement = { clientWidth: 1000, clientHeight: 480 };
      fit.container = { cols: 100, rows: 24 };
      debouncer.flush();
      expect(term.cols).toBe(100);
      expect(resizeSpy).toHaveBeenCalledTimes(1);
      expect(resizeSpy).toHaveBeenLastCalledWith('t1', 100, 24);
    });
  });

  it('dispose 撤销未触发的防抖', () => {
    const { term, fit, debouncer } = setup(5000);
    fit.container = { cols: 120, rows: 24 };
    debouncer.request();
    debouncer.dispose();
    vi.advanceTimersByTime(500);
    expect(term.resize).not.toHaveBeenCalled();
  });
});
