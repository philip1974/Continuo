// @vitest-environment jsdom
// BDD: switch-window / 窗口列表取回前已输入过滤文字 → 列表到达后初始选中过滤结果的第一个匹配(VSCode 输入过滤后活动项为第一个匹配),
// 不是把「当前窗口的下一个」在完整列表里的下标套到过滤后的列表上(落到另一个窗口,Enter 切到别的窗口)(边界审计第 219 轮)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ listWindows: vi.fn(), focusWindow: vi.fn() }));
vi.mock('@/lib/co-api', () => ({ coApi: { window: { listWindows: h.listWindows, focusWindow: h.focusWindow } } }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { SwitchWindowModal } from '@/plugins/switch-window/SwitchWindowModal';
import { useSwitchWindowStore } from '@/plugins/switch-window/store';
import { switchWindowCommandSpec } from '@/plugins/switch-window/switch-window-command';
import { setLocale } from '@/i18n';
import type { WindowSwitchEntry } from '@shared/window-channels';

const WINDOWS: WindowSwitchEntry[] = [
  { id: 1, title: 'notes.md — xx', parentId: null, current: true },
  { id: 2, title: 'beta.ts — beta', parentId: null, current: false },
  { id: 3, title: 'theta.ts — theta', parentId: null, current: false },
];

beforeEach(() => {
  setLocale('en');
  vi.clearAllMocks();
  h.focusWindow.mockResolvedValue({ ok: true, data: undefined });
  useSwitchWindowStore.getState().close();
  useSwitchWindowStore.setState({ windows: null, query: '', selectedIndex: 0, hostDocument: null });
});
afterEach(() => cleanup());

describe('切换窗口:列表取回前输入的过滤', () => {
  it('先输入 `et` 再收到列表 → 选中第一个匹配 beta,Enter 聚焦它', async () => {
    let resolve!: (r: { ok: true; data: WindowSwitchEntry[] }) => void;
    h.listWindows.mockReturnValue(new Promise((r) => (resolve = r)));
    await act(async () => {
      void switchWindowCommandSpec('mac').fn();
    });
    render(<SwitchWindowModal />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'et' } });
    await act(async () => {
      resolve({ ok: true, data: WINDOWS });
    });
    const titles = screen.queryAllByRole('option').map((o) => o.getAttribute('title'));
    expect(titles).toEqual(['beta.ts — beta', 'theta.ts — theta']);
    expect(screen.getByRole('option', { selected: true }).getAttribute('title')).toBe('beta.ts — beta');
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(h.focusWindow).toHaveBeenCalledWith(2);
  });
});
