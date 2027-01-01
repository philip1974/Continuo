// @vitest-environment jsdom
// BDD: command-palette / 查询含小写后变长的 İ(如「İzmir-open」)、只靠按词命中(分隔符不同,子序列不命中)列出的行,命中字符照常高亮
// (VSCode commandsQuickAccess 的 labelHighlights = WORD_FILTER(filter, label):列出的行都有高亮)。此前高亮的查询用整串小写
// ('İ' → 'i' + U+0307)、目标用逐码元小写('İ' → 'i'),两边口径不一,按词与子序列都算不出下标 → 行列出来却没有任何高亮。(边界审计第 256 轮)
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

describe('命令面板:查询含 İ 的按词命中高亮', () => {
  it('「İzmir-open」按词命中「İzmir: Open Settings」→ 行列出且「İzmir:」「Open」高亮', () => {
    const reg = new CommandRegistry();
    reg.register({ id: 'i.settings', title: 'Open Settings', category: 'İzmir', fn: vi.fn() });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    act(() => useCommandPaletteStore.getState().setQuery('İzmir-open'));
    const rows = document.querySelectorAll('.wm-modal-content li');
    expect(rows).toHaveLength(1);
    expect(Array.from(rows[0]!.querySelectorAll('mark')).map((m) => m.textContent)).toEqual(['İzmir:', 'Open']);
  });
});
