// @vitest-environment jsdom
// BDD: screen-reader-structure 第 1 条 —— 虚拟化的命令面板 / 快速打开列表:每个 option 带 aria-setsize(结果总数)与
// aria-posinset(第几项),读屏念「第 N 项,共 M 项」不因只挂载可视窗口而数错(VSCode listWidget ListAccessibilityProvider)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// 固定渲染窗口:只挂载 index 1..3(模拟已滚动、首行不在 DOM 里)
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (opts: { count: number }) => ({
    getTotalSize: () => opts.count * 30,
    getVirtualItems: () =>
      [1, 2, 3].filter((i) => i < opts.count).map((i) => ({ index: i, start: i * 30, size: 30, key: i })),
    scrollToIndex: () => {},
  }),
}));

import { render, cleanup, act } from '@testing-library/react';
import { CommandPalette } from '../../plugins/command-palette/CommandPalette';
import { useCommandPaletteStore } from '../../plugins/command-palette/store';
import { CommandRegistry } from '../../plugins/registries/CommandRegistry';

function makeReg(n: number): CommandRegistry {
  const r = new CommandRegistry();
  for (let i = 0; i < n; i++) r.register({ id: `cmd${i}`, title: `Command ${i}`, fn: vi.fn() });
  return r;
}

beforeEach(() => {
  useCommandPaletteStore.setState({ isOpen: false, query: '', selectedIndex: 0 });
});
afterEach(() => cleanup());

describe('命令面板 option 的位置信息', () => {
  it('只挂载窗口内的行,但每个 option 的 setsize = 结果总数、posinset = 序号 + 1', () => {
    render(<CommandPalette commands={makeReg(50)} />);
    act(() => useCommandPaletteStore.getState().open());
    const options = [...document.querySelectorAll('[role=option]')];
    expect(options).toHaveLength(3);
    expect(options.map((o) => o.getAttribute('aria-setsize'))).toEqual(['50', '50', '50']);
    expect(options.map((o) => o.getAttribute('aria-posinset'))).toEqual(['2', '3', '4']);
  });

  it('过滤后总数跟着变', () => {
    const reg = new CommandRegistry();
    for (let i = 0; i < 10; i++) reg.register({ id: `a${i}`, title: `Alpha ${i}`, fn: vi.fn() });
    for (let i = 0; i < 7; i++) reg.register({ id: `z${i}`, title: `Zulu ${i}`, fn: vi.fn() });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    act(() => useCommandPaletteStore.getState().setQuery('Zulu'));
    const options = [...document.querySelectorAll('[role=option]')];
    expect(options).toHaveLength(3);
    for (const o of options) expect(o.getAttribute('aria-setsize')).toBe('7');
  });
});
