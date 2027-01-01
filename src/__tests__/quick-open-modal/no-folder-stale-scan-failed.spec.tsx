// @vitest-environment jsdom
// BDD: quick-open-modal / 未打开文件夹时的快速打开不显示上一个工作区遗留的「扫描工作区文件失败」:在工作区里 ⌘P 扫描失败 → 关掉 ⌘P →
// 关闭文件夹 → 打开一个外部文件 → 再按 ⌘P,列出本窗口的编辑器历史,但不应再带「扫描工作区文件失败 / 重试」(此时没有工作区可扫,
// 重试也什么都不做)。VSCode 空窗口的 Quick Open 只列编辑器历史,没有工作区扫描,自然没有扫描失败提示。(边界审计第 247 轮)
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../plugins/quick-open/walk-files', () => ({ walkWorkspaceFiles: vi.fn() }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { QuickOpenModal } from '../../plugins/quick-open/QuickOpenModal';
import { useQuickOpenStore } from '../../plugins/quick-open/store';
import { walkWorkspaceFiles } from '../../plugins/quick-open/walk-files';
import { clearRecentFiles } from '../../plugins/quick-open/recent-files';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { notifyLocaleChange, setLocale } from '@/i18n';

const walkMock = walkWorkspaceFiles as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  act(() => {
    setLocale('zh');
    notifyLocaleChange();
  });
  localStorage.clear();
  clearRecentFiles();
  walkMock.mockReset();
  useEditorStore.setState({ tabs: [], activeTabId: null });
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], resultsRoot: null, loading: false, scanFailed: false });
});
afterEach(() => {
  cleanup();
  useQuickOpenStore.getState().close();
});

it('工作区里扫描失败后关闭文件夹,再开 ⌘P 只列编辑器历史,不带遗留的扫描失败提示', async () => {
  walkMock.mockResolvedValue({ ok: false, code: 'FS_IO', message: 'boom' });
  useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
  act(() => useQuickOpenStore.getState().open());
  render(<QuickOpenModal />);
  await waitFor(() => expect(screen.queryByRole('alert')?.textContent).toBe('扫描工作区文件失败'));

  act(() => useQuickOpenStore.getState().close());
  act(() => useWorkspaceStore.setState({ root: null }));
  act(() => useEditorStore.getState().openTab(createTab('/elsewhere/notes.txt', '')));
  act(() => useQuickOpenStore.getState().open());

  expect(screen.getAllByRole('option').map((o) => o.getAttribute('title'))).toEqual(['/elsewhere/notes.txt']);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
});
