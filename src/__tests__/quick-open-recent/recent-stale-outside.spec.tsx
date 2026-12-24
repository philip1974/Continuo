// @vitest-environment jsdom
// 「最近打开」里工作区外、已关闭、被外部删除的文件 —— 回车打开失败后条目应从最近列表移除
//(VSCode HistoryService:onDidOpenEditorFail → remove),否则每次 ⌘P 空查询它都排在最前、回车即报「打开失败」。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, cleanup, act, waitFor } from '@testing-library/react';

vi.mock('../../plugins/quick-open/walk-files', () => ({ walkWorkspaceFiles: vi.fn() }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { QuickOpenModal } from '../../plugins/quick-open/QuickOpenModal';
import { useQuickOpenStore } from '../../plugins/quick-open/store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useEditorStore } from '../../stores/editor.store';
import { walkWorkspaceFiles } from '../../plugins/quick-open/walk-files';
import { clearRecentFiles, recentFilesFor, recordRecentFile } from '../../plugins/quick-open/recent-files';
import { notify } from '../../notifications/notify';

const walkMock = walkWorkspaceFiles as unknown as ReturnType<typeof vi.fn>;
const GONE = '/elsewhere/gone.txt';
const input = () => document.querySelector('.wm-modal-content input') as HTMLInputElement;
const rows = () => [...document.querySelectorAll('.wm-modal-content ul li')].map((li) => li.textContent ?? '');

beforeEach(() => {
  _resetLmApiForTest();
  Object.defineProperty(window, 'api', {
    value: {
      fs: {
        listDir: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        readFile: vi.fn().mockResolvedValue({ ok: false, code: 'FS_NOT_FOUND', message: 'nf' }),
        writeFile: vi.fn(),
      },
    },
    writable: true,
    configurable: true,
  });
  captureLmApi();
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], loading: false, scanFailed: false });
  useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
  useEditorStore.setState({ tabs: [], activeTabId: null });
  clearRecentFiles();
  walkMock.mockReset();
  walkMock.mockResolvedValue({
    ok: true,
    data: [{ name: 'a.ts', relPath: 'a.ts', relPathLower: 'a.ts', absPath: '/proj/a.ts' }],
  });
});
afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
  vi.restoreAllMocks();
});

describe('Quick Open 最近打开 · 工作区外已删除的文件', () => {
  it('回车打开失败(找不到文件)→ 提示一次,条目从最近列表移除,再开 ⌘P 不再列出', async () => {
    recordRecentFile('/proj', GONE);
    const errSpy = vi.spyOn(notify, 'error').mockImplementation(() => '');
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => expect(rows().length).toBe(2));
    expect(rows()[0]).toContain('gone.txt');
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() => expect(errSpy).toHaveBeenCalledTimes(1));
    expect(useQuickOpenStore.getState().isOpen).toBe(false);
    expect(recentFilesFor('/proj')).not.toContain(GONE);
    act(() => useQuickOpenStore.setState({ isOpen: true, query: '', selectedIndex: 0 }));
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    expect(rows().join('|')).not.toContain('gone.txt');
  });
});
