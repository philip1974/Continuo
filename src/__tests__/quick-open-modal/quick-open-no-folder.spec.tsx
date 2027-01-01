// @vitest-environment jsdom
// BDD:未打开文件夹时的快速打开(⌘P)列本窗口的编辑器历史(VSCode 空窗口);没有 / 都不匹配时不是死胡同 —— 列出最近打开的
// 文件夹(可过滤,选中即打开);一个都没有 / 都不匹配 →「尚未打开文件夹。」+「打开文件夹」按钮。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ openRecent: vi.fn(async () => undefined) }));
vi.mock('../../plugins/quick-open/walk-files', () => ({
  walkWorkspaceFiles: vi.fn(async () => ({ ok: true, data: [] })),
}));
vi.mock('@/panels/Explorer/open-recent-root', () => ({ openRecentRootOrNotify: h.openRecent }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { QuickOpenModal } from '../../plugins/quick-open/QuickOpenModal';
import { useQuickOpenStore } from '../../plugins/quick-open/store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { coApp } from '../../plugins/co-app';
import { OPEN_FOLDER_COMMAND } from '../../panels/Explorer/explorer-commands';
import { notifyLocaleChange, setLocale } from '@/i18n';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { clearRecentFiles } from '../../plugins/quick-open/recent-files';

const input = () => screen.getByRole('combobox');
const options = () => screen.queryAllByRole('option');

beforeEach(() => {
  act(() => {
    setLocale('zh');
    notifyLocaleChange();
  });
  h.openRecent.mockClear();
  useQuickOpenStore.setState({ isOpen: true, query: '', selectedIndex: 0, results: [], loading: false, scanFailed: false });
  useWorkspaceStore.setState({ root: null, recentRoots: ['/home/me/alpha', '/home/me/beta'] });
});
afterEach(() => {
  cleanup();
  useQuickOpenStore.getState().close();
});

describe('快速打开 · 未打开文件夹', () => {
  it('列出最近打开的文件夹,首行标「最近打开的文件夹」', () => {
    render(<QuickOpenModal />);
    expect(options().map((o) => o.getAttribute('title'))).toEqual(['/home/me/alpha', '/home/me/beta']);
    expect(options()[0]!.textContent).toContain('最近打开的文件夹');
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('最近打开的文件夹');
  });

  it('Enter 打开选中的文件夹(同「打开最近」),并关闭快速打开', () => {
    render(<QuickOpenModal />);
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(h.openRecent).toHaveBeenCalledWith('/home/me/beta', expect.any(Function));
    expect(useQuickOpenStore.getState().isOpen).toBe(false);
  });

  it('列表开着时最近列表变了(别的窗口打开了文件夹)→ 选中项跟着原来那个文件夹,Enter 不打开相邻的另一个(边界审计第 119 轮)', () => {
    render(<QuickOpenModal />);
    fireEvent.keyDown(input(), { key: 'ArrowDown' }); // beta
    act(() => useWorkspaceStore.setState({ recentRoots: ['/z/new', '/home/me/alpha', '/home/me/beta'] }));
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(h.openRecent).toHaveBeenCalledWith('/home/me/beta', expect.any(Function));
  });

  it('`:` / `@` 模式下(不显示文件夹列表)最近列表变了 → 不动该模式的选中项(第 120 轮复审)', () => {
    useWorkspaceStore.setState({ recentRoots: ['/home/me/@alpha', '/home/me/@beta'] });
    render(<QuickOpenModal />);
    fireEvent.change(input(), { target: { value: '@' } });
    act(() => useQuickOpenStore.setState({ selectedIndex: 1 }));
    act(() => useWorkspaceStore.setState({ recentRoots: ['/z/@new', '/home/me/@alpha', '/home/me/@beta'] }));
    expect(useQuickOpenStore.getState().selectedIndex).toBe(1);
  });

  it('输入过滤;单击打开', () => {
    render(<QuickOpenModal />);
    fireEvent.change(input(), { target: { value: 'alp' } });
    expect(options().map((o) => o.getAttribute('title'))).toEqual(['/home/me/alpha']);
    fireEvent.click(options()[0]!);
    expect(h.openRecent).toHaveBeenCalledWith('/home/me/alpha', expect.any(Function));
  });

  it('没有最近的文件夹 / 都不匹配 →「尚未打开文件夹。」+「打开文件夹」按钮执行打开文件夹命令', () => {
    const fn = vi.fn();
    const reg = coApp.commands.register({ ...OPEN_FOLDER_COMMAND, title: 'Open Folder…', fn });
    try {
      useWorkspaceStore.setState({ recentRoots: [] });
      render(<QuickOpenModal />);
      expect(options()).toHaveLength(0);
      expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe('尚未打开文件夹。');
      fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
      expect(fn).toHaveBeenCalledTimes(1);
      expect(useQuickOpenStore.getState().isOpen).toBe(false);
    } finally {
      reg.dispose();
    }
  });

  it('有最近的文件夹但查询不匹配 → 同样给出打开文件夹入口', () => {
    render(<QuickOpenModal />);
    fireEvent.change(input(), { target: { value: 'zzzz' } });
    expect(options()).toHaveLength(0);
    expect(screen.getByRole('button', { name: '打开文件夹' })).toBeTruthy();
  });

  it('有打开的编辑器(打开文件 / 拖入)→ 列编辑器历史而非最近的文件夹,可搜到(VSCode 空窗口 ⌘P)', () => {
    useEditorStore.getState().openTab(createTab('/notes/zqxnote.txt', ''));
    try {
      render(<QuickOpenModal />);
      expect(options().map((o) => o.getAttribute('title'))).toEqual(['/notes/zqxnote.txt']);
      expect(document.querySelector('[data-recent-folder]')).toBeNull();
      fireEvent.change(input(), { target: { value: 'zqx' } });
      expect(options().map((o) => o.getAttribute('title'))).toEqual(['/notes/zqxnote.txt']);
      expect(screen.queryByText('尚未打开文件夹。')).toBeNull();
    } finally {
      useEditorStore.setState({ tabs: [], activeTabId: null });
      clearRecentFiles();
    }
  });

  it('编辑器历史都不匹配查询 → 回到最近的文件夹 / 打开文件夹入口', () => {
    useEditorStore.getState().openTab(createTab('/notes/zqxnote.txt', ''));
    try {
      render(<QuickOpenModal />);
      fireEvent.change(input(), { target: { value: 'alp' } });
      expect(options().map((o) => o.getAttribute('title'))).toEqual(['/home/me/alpha']);
    } finally {
      useEditorStore.setState({ tabs: [], activeTabId: null });
      clearRecentFiles();
    }
  });

  it('打开了文件夹 → 不列最近的文件夹', () => {
    useWorkspaceStore.setState({ root: '/home/me/alpha' });
    render(<QuickOpenModal />);
    expect(document.querySelector('[data-recent-folder]')).toBeNull();
  });
});
