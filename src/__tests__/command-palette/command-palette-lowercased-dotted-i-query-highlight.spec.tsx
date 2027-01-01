// @vitest-environment jsdom
// BDD: command-palette / 查询是「İ」小写后的形式('i' + U+0307,如粘贴 JS toLowerCase 得到的「i̇zmir」),命中含「İ」的命令(「Open İzmir」)
// → 行照常列出,且命中字符高亮。过滤用整串小写(目标 'İ' → 'i' + U+0307,与查询一致 → 命中),高亮却把目标逐码元小写('İ' → 'i'),
// 查询里的 U+0307 在目标里找不到,按词与子序列都算不出下标 → 行列出来却没有任何高亮。VSCode commandsQuickAccess 的 labelHighlights
// 与过滤同用 WORD_FILTER(两边都整串 toLowerCase):列出的行都有高亮。(边界审计第 257 轮)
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

describe('命令面板:查询含 i + U+0307(İ 的小写形式)', () => {
  it('「i̇zmir」命中「Open İzmir」→ 行列出且命中字符有高亮', () => {
    const reg = new CommandRegistry();
    reg.register({ id: 'i.open', title: 'Open İzmir', fn: vi.fn() });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    act(() => useCommandPaletteStore.getState().setQuery('i\u0307zmir'));
    const rows = document.querySelectorAll('.wm-modal-content li');
    expect(rows).toHaveLength(1);
    const marked = Array.from(rows[0]!.querySelectorAll('mark')).map((m) => m.textContent).join('');
    expect(marked).toContain('zmir');
  });
});
