// @vitest-environment jsdom
// BDD: workspace-search / 5b 输入框历史与焦点移动、5c 视图操作(第八十四轮审计 B):
// - 查询 / 包含 / 排除各有一份 ↑ / ↓ 历史(VSCode searchHistoryService + HistoryInputBox):Enter 立即记入、发起搜索 2s 后
//   三框当前值一起记入(addToSearchHistoryDelayer);随窗口段持久化。⌘↓ / ⌘↑ 在输入框与结果树间移动(focusNextInputBox)。
// - 刷新 / 清除搜索结果 / 全部折叠 ↔ 全部展开(VSCode searchActionsTopBar,同 id 与可用条件),视图按钮与命令同一动作。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SearchEvent } from '../../../electron/shared/workspace-search';

const h = vi.hoisted(() => ({
  start: vi.fn(async (_id: string, _q: unknown) => ({ ok: true })),
  cancel: vi.fn(async (_id: string) => ({ ok: true })),
  listener: null as ((e: unknown) => void) | null,
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    search: {
      start: h.start,
      cancel: h.cancel,
      onEvent: (cb: (e: unknown) => void) => {
        h.listener = cb;
        return () => {
          h.listener = null;
        };
      },
    },
  },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: vi.fn() }, settingItems: new Map() }, openFileInEditor: vi.fn() }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 22,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 22, size: 22 })),
    scrollToIndex: () => {},
    measureElement: () => {},
  }),
}));

import { setLocale } from '@/i18n';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { SearchPanel } from '@/panels/Search/SearchPanel';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';
import {
  __resetSearchForTest,
  restoreSearchInput,
  searchInputSnapshot,
  SEARCH_DEBOUNCE_MS,
  SEARCH_HISTORY_DELAY_MS,
  useSearchStore,
} from '@/panels/Search/search-store';
import { ExplorerWritableSnapshotSchema } from '../../../electron/shared/explorer-persistence-schema';
import { snapshotFromStores } from '@/lib/persist/explorer-persist';
import { announcedTexts, resetAnnouncer } from '../_helpers/announced';

const MOD = detectPlatform() === 'mac' ? { metaKey: true } : { ctrlKey: true };

beforeEach(() => {
  vi.useFakeTimers();
  setLocale('zh');
  useWorkspaceStore.setState({ root: '/w' });
});
afterEach(() => {
  cleanup();
  __resetSearchForTest();
  vi.clearAllMocks();
  vi.useRealTimers();
  setLocale('en');
  useWorkspaceStore.setState({ root: null });
});

const box = (name: string) => screen.getByRole('textbox', { name });
const query = () => box('搜索');
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const flush = () => act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
const key = (el: HTMLElement, k: string, o: object = {}) => fireEvent.keyDown(el, { key: k, ...o });
const emit = (e: SearchEvent) => act(() => h.listener!(e));
const m = (line: number) => ({ line, column: 1, length: 3, preview: 'foo', previewStart: 0, previewLength: 3 });

function searchFor(text: string) {
  type(query(), text);
  key(query(), 'Enter');
  const id = h.start.mock.calls.at(-1)![0];
  emit({ searchId: id, kind: 'files', files: [{ path: '/w/a.ts', relPath: 'a.ts', matches: [m(1), m(2)] }, { path: '/w/b.ts', relPath: 'b.ts', matches: [m(3)] }] });
  emit({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false });
}

describe('输入框历史(↑ / ↓)', () => {
  it('Enter 记入历史;↑ 依次往前翻(当前输入先记入),↓ 往回,越过最新回到空;翻到的词照常触发搜索', () => {
    render(<SearchPanel />);
    for (const w of ['alpha', 'beta']) {
      type(query(), w);
      key(query(), 'Enter');
    }
    type(query(), 'gam');
    key(query(), 'ArrowUp');
    expect(query()).toHaveProperty('value', 'beta');
    key(query(), 'ArrowUp');
    expect(query()).toHaveProperty('value', 'alpha');
    key(query(), 'ArrowUp');
    expect(query()).toHaveProperty('value', 'alpha'); // 到最旧停住
    key(query(), 'ArrowDown');
    key(query(), 'ArrowDown');
    expect(query()).toHaveProperty('value', 'gam'); // ↑ 时记入的当前输入
    flush();
    expect(h.start.mock.calls.at(-1)![1]).toMatchObject({ pattern: 'gam' });
  });

  it('输入后去抖自动搜索:2s 后查询 / 包含 / 排除三框的当前值各自记入历史(VSCode addToSearchHistoryDelayer)', () => {
    render(<SearchPanel />);
    fireEvent.click(screen.getByRole('button', { name: '切换搜索详细信息' }));
    type(box('包含的文件'), 'src');
    type(box('排除的文件'), '*.md');
    type(query(), 'needle');
    flush();
    act(() => vi.advanceTimersByTime(SEARCH_HISTORY_DELAY_MS - 1));
    expect(searchInputSnapshot()?.history).toBeUndefined();
    act(() => vi.advanceTimersByTime(1));
    expect(searchInputSnapshot()?.history).toEqual({ pattern: ['needle'], include: ['src'], exclude: ['*.md'] });
    type(box('包含的文件'), '');
    key(box('包含的文件'), 'ArrowUp');
    expect(box('包含的文件')).toHaveProperty('value', 'src');
    type(box('排除的文件'), 'x');
    key(box('排除的文件'), 'ArrowUp');
    expect(box('排除的文件')).toHaveProperty('value', '*.md');
  });

  // VSCode HistoryInputBox.addToHistory:值等于当前导航到的条目不记入、导航位置保持(第 149 轮)
  it('慢速按 ↑ 翻历史:翻到的词搜索 2s 后不被重新记到最新,下一次 ↑ 继续往更早翻;Enter 同', () => {
    render(<SearchPanel />);
    for (const w of ['alpha', 'beta', 'gamma']) {
      type(query(), w);
      key(query(), 'Enter');
    }
    type(query(), '');
    key(query(), 'ArrowUp');
    key(query(), 'ArrowUp');
    expect(query()).toHaveProperty('value', 'beta');
    flush();
    act(() => vi.advanceTimersByTime(SEARCH_HISTORY_DELAY_MS));
    expect(searchInputSnapshot()?.history?.pattern).toEqual(['alpha', 'beta', 'gamma']);
    key(query(), 'ArrowUp');
    expect(query()).toHaveProperty('value', 'alpha');
    key(query(), 'Enter');
    expect(searchInputSnapshot()?.history?.pattern).toEqual(['alpha', 'beta', 'gamma']);
    key(query(), 'ArrowDown');
    expect(query()).toHaveProperty('value', 'beta');
  });

  // VSCode HistoryInputBox.showPreviousValue / showNextValue:aria.status(取出的值),越过最新清空 → aria.status('Cleared Input')
  it('翻历史时读屏 polite 播报取出的值(查询 / 包含 / 排除三框),越过最新清空时播报「已清除输入」', () => {
    resetAnnouncer();
    render(<SearchPanel />);
    fireEvent.click(screen.getByRole('button', { name: '切换搜索详细信息' }));
    type(query(), 'alpha');
    key(query(), 'Enter');
    type(query(), '');
    key(query(), 'ArrowUp');
    expect(announcedTexts('polite').at(-1)).toBe('alpha');
    key(query(), 'ArrowDown');
    expect(query()).toHaveProperty('value', '');
    expect(announcedTexts('polite').at(-1)).toBe('已清除输入');
    for (const [name, value] of [['包含的文件', 'src'], ['排除的文件', 'dist']] as const) {
      type(box(name), value);
      key(box(name), 'Enter');
      type(box(name), '');
      key(box(name), 'ArrowUp');
      expect(announcedTexts('polite').at(-1)).toBe(value);
    }
  });

  it('IME 组字中 / 带修饰键的 ↑ 不翻历史', () => {
    render(<SearchPanel />);
    type(query(), 'one');
    key(query(), 'Enter');
    type(query(), 'two');
    key(query(), 'ArrowUp', { isComposing: true });
    key(query(), 'ArrowUp', { shiftKey: true });
    expect(query()).toHaveProperty('value', 'two');
  });

  it('随窗口段持久化(通过磁盘 schema),重启后恢复,三框各自独立', () => {
    render(<SearchPanel />);
    type(query(), 'kept');
    key(query(), 'Enter');
    expect(ExplorerWritableSnapshotSchema.safeParse(snapshotFromStores()).success).toBe(true);
    const snap = searchInputSnapshot()!;
    expect(snap.history).toEqual({ pattern: ['kept'] });
    cleanup();
    __resetSearchForTest();
    restoreSearchInput({ pattern: '', history: { pattern: ['old1', 'old2'], exclude: ['dist'] } });
    render(<SearchPanel />);
    key(query(), 'ArrowUp');
    expect(query()).toHaveProperty('value', 'old2');
    fireEvent.click(screen.getByRole('button', { name: '切换搜索详细信息' }));
    key(box('排除的文件'), 'ArrowUp');
    expect(box('排除的文件')).toHaveProperty('value', 'dist');
    key(box('包含的文件'), 'ArrowUp');
    expect(box('包含的文件')).toHaveProperty('value', '');
  });
});

describe('⌘↓ / ⌘↑ 焦点移动(VSCode focusNextInputBox / focusPreviousInputBox)', () => {
  it('详情收起:查询框 ⌘↓ → 结果树(选中第一行);普通 ↓ 不再进树(翻历史)', () => {
    render(<SearchPanel />);
    searchFor('foo');
    query().focus();
    key(query(), 'ArrowDown');
    expect(document.activeElement).toBe(query());
    key(query(), 'ArrowDown', MOD);
    const tree = screen.getByRole('tree');
    expect(document.activeElement).toBe(tree);
    expect(useSearchStore.getState().activeKey).toBe('/w/a.ts');
  });

  it('详情展开:查询 ⌘↓ → 包含 ⌘↓ → 排除 ⌘↓ → 结果树;⌘↑ 反向回到查询框', () => {
    render(<SearchPanel />);
    fireEvent.click(screen.getByRole('button', { name: '切换搜索详细信息' }));
    searchFor('foo');
    key(query(), 'ArrowDown', MOD);
    expect(document.activeElement).toBe(box('包含的文件'));
    key(box('包含的文件'), 'ArrowDown', MOD);
    expect(document.activeElement).toBe(box('排除的文件'));
    key(box('排除的文件'), 'ArrowUp', MOD);
    expect(document.activeElement).toBe(box('包含的文件'));
    key(box('包含的文件'), 'ArrowUp', MOD);
    expect(document.activeElement).toBe(query());
    key(query(), 'ArrowDown', MOD);
    key(box('包含的文件'), 'ArrowDown', MOD);
    key(box('排除的文件'), 'ArrowDown', MOD);
    expect(document.activeElement).toBe(screen.getByRole('tree'));
  });

  it('包含 / 排除框 Enter 立即搜索', () => {
    render(<SearchPanel />);
    fireEvent.click(screen.getByRole('button', { name: '切换搜索详细信息' }));
    type(query(), 'foo');
    type(box('包含的文件'), 'lib');
    h.start.mockClear();
    key(box('包含的文件'), 'Enter');
    expect(h.start.mock.calls.at(-1)![1]).toMatchObject({ pattern: 'foo', include: 'lib' });
  });
});

describe('视图操作:刷新 / 清除搜索结果 / 全部折叠 ↔ 全部展开', () => {
  const btn = (name: string) => screen.getByRole('button', { name });
  const fileRowsExpanded = () =>
    screen.getAllByRole('treeitem').filter((r) => r.getAttribute('aria-level') === '1').map((r) => r.getAttribute('aria-expanded'));

  it('无查询时刷新 / 清除 / 折叠不可用;有结果后可用', () => {
    render(<SearchPanel />);
    expect(btn('刷新')).toHaveProperty('disabled', true);
    expect(btn('清除搜索结果')).toHaveProperty('disabled', true);
    expect(btn('全部折叠')).toHaveProperty('disabled', true);
    searchFor('foo');
    expect(btn('刷新')).toHaveProperty('disabled', false);
    expect(btn('清除搜索结果')).toHaveProperty('disabled', false);
    expect(btn('全部折叠')).toHaveProperty('disabled', false);
  });

  it('全部折叠 → 所有文件折叠,按钮变成「全部展开」;再点全部展开', () => {
    render(<SearchPanel />);
    searchFor('foo');
    fireEvent.click(btn('全部折叠'));
    expect(fileRowsExpanded()).toEqual(['false', 'false']);
    fireEvent.click(btn('全部展开'));
    expect(fileRowsExpanded()).toEqual(['true', 'true']);
    expect(screen.getByRole('button', { name: '全部折叠' })).toBeTruthy();
  });

  it('刷新 = 按当前输入重新搜索,焦点回查询框', () => {
    render(<SearchPanel />);
    searchFor('foo');
    h.start.mockClear();
    fireEvent.click(btn('刷新'));
    expect(h.start).toHaveBeenCalledTimes(1);
    expect(h.start.mock.calls[0]![1]).toMatchObject({ pattern: 'foo' });
    expect(document.activeElement).toBe(query());
  });

  it('清除:取消在途搜索、清空结果与查询词(包含 / 排除保留);查询已空时再清除 → 包含 / 排除也清空', () => {
    render(<SearchPanel />);
    fireEvent.click(screen.getByRole('button', { name: '切换搜索详细信息' }));
    type(box('包含的文件'), 'src');
    type(query(), 'foo');
    key(query(), 'Enter');
    fireEvent.click(btn('清除搜索结果'));
    expect(h.cancel).toHaveBeenCalled();
    expect(useSearchStore.getState()).toMatchObject({ pattern: '', include: 'src', files: [], status: 'idle' });
    expect(document.querySelector('[data-search-status]')!.textContent).toBe('');
    expect(document.activeElement).toBe(query());
    fireEvent.click(btn('清除搜索结果'));
    expect(useSearchStore.getState().include).toBe('');
    // 迟到事件丢弃、不发起新搜索
    flush();
    expect(useSearchStore.getState().files).toEqual([]);
  });
});
