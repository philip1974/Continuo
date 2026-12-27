// @vitest-environment jsdom
// BDD: command-palette / 标题里有「İ」(匹配源整串小写后变长),查询里的「İ」只靠子序列命中标题里别处的普通 i(「İt」→「Git: İzmir」的 G-i-t)
// → 行照常列出(过滤把查询按逐码元小写成 'it'),且命中字符有高亮。高亮改在整串小写上算后,查询按整串小写成 'i' + U+0307,
// 普通 i 后面没有 U+0307,按词与子序列都算不出下标 → 行列出来却没有任何高亮(父提交按逐码元小写能标出 i、t)。
// VSCode commandsQuickAccess 过滤与 labelHighlights 同一口径:列出的行都有高亮。(边界审计第 258 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 30,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 30, size: 30, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { CommandPalette } from '../../plugins/command-palette/CommandPalette';
import { useCommandPaletteStore } from '../../plugins/command-palette/store';
import { CommandRegistry } from '../../plugins/registries/CommandRegistry';

beforeEach(() => {
  useCommandPaletteStore.setState({ isOpen: false, query: '', selectedIndex: 0 });
});
afterEach(() => cleanup());

describe('命令面板:查询的「İ」靠子序列命中标题里的普通 i,标题另有「İ」', () => {
  it('「İt」命中「Git: İzmir」→ 行列出且命中字符有高亮', () => {
    const reg = new CommandRegistry();
    reg.register({ id: 'g.izmir', title: 'İzmir', category: 'Git', fn: vi.fn() });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    act(() => useCommandPaletteStore.getState().setQuery('İt'));
    const rows = document.querySelectorAll('.wm-modal-content li');
    expect(rows).toHaveLength(1);
    const marked = Array.from(rows[0]!.querySelectorAll('mark')).map((m) => m.textContent).join('');
    expect(marked).not.toBe('');
  });
});
