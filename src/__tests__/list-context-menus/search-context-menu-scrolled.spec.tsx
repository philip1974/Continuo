// @vitest-environment jsdom
// BDD:搜索结果树的活动行被滚出视口(第 307 轮)。虚拟列表若按可视窗口卸载活动行:aria-activedescendant 被移除,
// Shift+F10 找不到活动行 → 在树容器处只弹「全部复制」。VSCode 列表键盘菜单作用于焦点项(listWidget onContextMenu 键盘分支取
// getFocus(),不管是否在视口)。契约:rangeExtractor 在默认窗口中并入活动行(rangeWithPinnedIndex,同资源管理器焦点行)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Range } from '@tanstack/react-virtual';
import type { SearchFileResult } from '../../../electron/shared/workspace-search';

const h = vi.hoisted(() => ({
  range: { start: 0, end: 10 },
  setTick: null as null | ((fn: (n: number) => number) => void),
}));
vi.mock('@/lib/co-api', () => ({
  coApi: { search: { start: vi.fn(async () => ({ ok: true })), cancel: vi.fn(async () => ({ ok: true })), onEvent: () => () => {} } },
}));
vi.mock('@/plugins/sandbox-sweep', () => ({ getCachedClipboard: () => ({ writeText: vi.fn(async () => {}) }) }));
vi.mock('@/plugins/co-app', () => ({ coApp: { settingItems: new Map() }, openFileInEditor: vi.fn() }));
// 可控 virtualizer:可视窗口 = h.range(模拟滚轮),渲染下标经调用方的 rangeExtractor(缺省 = 连续窗口)
vi.mock('@tanstack/react-virtual', async () => {
  const R = await import('react');
  return {
    useVirtualizer: (opts: { count: number; overscan?: number; rangeExtractor?: (r: Range) => number[] }) => {
      const [, setTick] = R.useState(0);
      h.setTick = setTick;
      return {
        getTotalSize: () => opts.count * 22,
        getVirtualItems: () => {
          if (opts.count === 0) return [];
          const end = Math.min(h.range.end, opts.count) - 1;
          const range: Range = { startIndex: h.range.start, endIndex: end, overscan: 0, count: opts.count };
          const indexes = opts.rangeExtractor
            ? opts.rangeExtractor(range)
            : Array.from({ length: end - h.range.start + 1 }, (_, i) => h.range.start + i);
          return indexes.map((index) => ({ index, key: index, start: index * 22, size: 22, end: index * 22 + 22, lane: 0 }));
        },
        scrollToIndex: () => {},
        measureElement: () => {},
      };
    },
  };
});

import { dispatchContextMenuAt } from '@/lib/context-menu-key';
import { setLocale } from '@/i18n';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { SearchPanel } from '@/panels/Search/SearchPanel';
import { __resetSearchForTest, useSearchStore } from '@/panels/Search/search-store';

const files: SearchFileResult[] = Array.from({ length: 30 }, (_, f) => ({
  path: `/w/f${String(f).padStart(2, '0')}.txt`,
  relPath: `f${String(f).padStart(2, '0')}.txt`,
  matches: [1, 2, 3].map((line) => ({ line, column: 1, length: 6, preview: `needle ${line}`, previewStart: 0, previewLength: 6 })),
}));

const tree = () => screen.getByRole('tree', { hidden: true });
const labels = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).map((el) => el.querySelector('.wm-menu-item__content')?.textContent ?? '');
/** 模拟滚轮把可视窗口移到 [start, end)。 */
const wheelTo = (start: number, end: number) =>
  act(() => {
    h.range = { start, end };
    h.setTick?.((n) => n + 1);
  });

beforeEach(() => {
  setLocale('en');
  h.range = { start: 0, end: 10 };
  useWorkspaceStore.setState({ root: '/w' });
  useSearchStore.setState({ pattern: 'needle', status: 'done', files, resultCount: 90 });
});
afterEach(() => {
  cleanup();
  __resetSearchForTest();
  useWorkspaceStore.setState({ root: null });
});

describe('活动行滚出视口', () => {
  it('仍渲染,aria-activedescendant 仍指向它', () => {
    render(<SearchPanel />);
    fireEvent.click(within(tree()).getAllByRole('treeitem')[2]!); // f00.txt 第 2 个匹配
    wheelTo(100, 110);
    const active = tree().getAttribute('aria-activedescendant');
    expect(active).toBeTruthy();
    const row = document.getElementById(active!)!;
    expect(row.getAttribute('aria-selected')).toBe('true');
    expect(row.getAttribute('aria-label')).toMatch(/^“needle 2”/);
    // 可视窗口照常渲染
    expect(within(tree()).getAllByRole('treeitem')).toHaveLength(11);
  });

  it('Shift+F10 弹该行菜单(消除 ─ 复制 / 全部复制),消除作用于该行', async () => {
    render(<SearchPanel />);
    fireEvent.click(within(tree()).getAllByRole('treeitem')[2]!);
    wheelTo(100, 110);
    act(() => tree().focus());
    fireEvent.keyDown(tree(), { key: 'F10', shiftKey: true });
    expect(labels()).toEqual(['Dismiss', 'Copy', 'Copy All']);
    fireEvent.click(Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'))[0]!);
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(useSearchStore.getState().files[0]!.matches.map((m) => m.line)).toEqual([1, 3]);
    expect(useSearchStore.getState().resultCount).toBe(89);
  });
});

describe('键盘菜单的定位点(dispatchContextMenuAt)', () => {
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  const at = (rowRect: DOMRect, overflow: string) => {
    const list = document.createElement('div');
    list.style.overflow = overflow;
    const row = document.createElement('div');
    list.appendChild(row);
    document.body.appendChild(list);
    list.getBoundingClientRect = () => rect(10, 100, 300, 200); // 可视区 y ∈ [100, 300]
    row.getBoundingClientRect = () => rowRect;
    let point: [number, number] | null = null;
    row.addEventListener('contextmenu', (e) => (point = [e.clientX, e.clientY]));
    dispatchContextMenuAt(row);
    list.remove();
    return point;
  };

  it('行在可视区内:行左下角', () => {
    expect(at(rect(20, 150, 280, 22), 'auto')).toEqual([20, 172]);
  });

  it('行被滚出视口(下方 / 上方):夹到滚动容器的下 / 上边缘,不画到窗口外', () => {
    expect(at(rect(20, 2900, 280, 22), 'auto')).toEqual([20, 300]);
    expect(at(rect(20, -2700, 280, 22), 'auto')).toEqual([20, 100]);
  });

  it('祖先不滚动:不夹', () => {
    expect(at(rect(20, 2900, 280, 22), 'visible')).toEqual([20, 2922]);
  });
});
