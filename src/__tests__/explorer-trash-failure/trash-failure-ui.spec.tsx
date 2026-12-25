// @vitest-environment jsdom
// BDD: explorer-trash-failure / 资源管理器:移到废纸篓失败 → 本地化原因 toast;FS_TRASH_FAILED → 永久删除确认框
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  settings: { 'explorer.confirmDelete': false } as Record<string, unknown>,
  notifyError: vi.fn(),
}));

const entries: FileEntry[] = [
  { path: '/work/a.txt', name: 'a.txt', isDirectory: false },
  { path: '/work/b.txt', name: 'b.txt', isDirectory: false },
];

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: p === '/work' ? entries : [] })),
      trash: vi.fn(),
      deletePermanently: vi.fn(async () => ({ ok: true, data: undefined })),
      reveal: vi.fn(),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn(() => vi.fn()),
      onWatchLost: vi.fn(() => vi.fn()),
      onRootPresenceChanged: vi.fn(() => vi.fn()),
    },
    terminal: { create: vi.fn() },
  },
}));
vi.mock('@/notifications/notify', () => ({
  notify: { error: h.notifyError, info: vi.fn(), warn: vi.fn(), success: vi.fn() },
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (opts: { count: number }) => ({
    getTotalSize: () => opts.count * 28,
    getVirtualItems: () =>
      Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: vi.fn(async () => ({ ok: true })) }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (key: string, fallback: unknown) => (key in h.settings ? h.settings[key] : fallback),
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { setLocale, t } from '@/i18n';
import { useEditorStore } from '../../stores/editor.store';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { useAutoSave } from '../../panels/Editor/useAutoSave';
import { isAutoSaveHeld } from '../../panels/Editor/autosave-hold';

const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`) as HTMLElement | null;

async function deleteRow(p: string): Promise<HTMLElement> {
  const { container } = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(container, p)).not.toBeNull());
  act(() => {
    fireEvent.click(row(container, p)!);
  });
  await waitFor(() => expect(row(container, p)!.getAttribute('tabindex')).toBe('0'));
  act(() => {
    fireEvent.keyDown(row(container, p)!, { key: 'Delete', code: 'Delete' });
  });
  return container;
}

beforeEach(() => {
  setLocale('zh');
  h.notifyError.mockClear();
  vi.mocked(coApi.fs.trash).mockReset();
  vi.mocked(coApi.fs.deletePermanently).mockClear();
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useEditorStore.setState({ activeTabId: null });
});
afterEach(() => {
  cleanup();
  setLocale('en');
});

describe('权限类失败', () => {
  it('FS_DENIED → toast「无法将「a.txt」移到废纸篓:拒绝访问」;不含原始 errno 串与完整路径;不弹永久删除框', async () => {
    vi.mocked(coApi.fs.trash).mockResolvedValue({
      ok: false,
      code: 'FS_DENIED',
      message: "trash failed: /work/a.txt",
    });
    await deleteRow('/work/a.txt');
    await waitFor(() => expect(h.notifyError).toHaveBeenCalled());
    const text = h.notifyError.mock.calls[0]![0] as string;
    expect(text).toBe('无法将「a.txt」移到废纸篓：拒绝访问');
    expect(text).not.toContain('/work/');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(coApi.fs.deletePermanently).not.toHaveBeenCalled();
  });
});

describe('非权限类失败(卷不支持废纸篓等)', () => {
  beforeEach(() => {
    vi.mocked(coApi.fs.trash).mockResolvedValue({ ok: false, code: 'FS_TRASH_FAILED', message: 'trash failed' });
  });

  it('弹确认框:文案明确不可撤销,主按钮「永久删除」,初始焦点在「取消」;取消 → 不删', async () => {
    await deleteRow('/work/a.txt');
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('无法将「a.txt」移到废纸篓。是否改为永久删除？');
    expect(dialog.textContent).toContain('此操作不可逆');
    const confirm = within(dialog).getByRole('button', { name: '永久删除' });
    const cancel = within(dialog).getByRole('button', { name: '取消' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(confirm).toBeTruthy();
    expect(h.notifyError).not.toHaveBeenCalled();
    act(() => {
      fireEvent.click(cancel);
    });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(coApi.fs.deletePermanently).not.toHaveBeenCalled();
  });

  it('确认 → 调永久删除;失败给本地化 toast', async () => {
    vi.mocked(coApi.fs.deletePermanently).mockResolvedValueOnce({ ok: false, code: 'FS_DENIED', message: 'x' });
    await deleteRow('/work/a.txt');
    const dialog = await screen.findByRole('alertdialog');
    act(() => {
      fireEvent.click(within(dialog).getByRole('button', { name: '永久删除' }));
    });
    await waitFor(() => expect(coApi.fs.deletePermanently).toHaveBeenCalledWith('/work/a.txt'));
    await waitFor(() => expect(h.notifyError).toHaveBeenCalled());
    expect(h.notifyError.mock.calls[0]![0]).toBe('永久删除「a.txt」失败：拒绝访问');
  });
});

// 第 143 轮:删除确认框承诺「未保存修改保留在编辑器、不写回磁盘」;移到废纸篓失败转永久删除时,此前在途暂停先释放、
// 永久删除框开着不暂停 → 自动保存把修改写盘,tab 变干净,确认后文件连同 tab 一起没了。
describe('有未保存修改的文件:移到废纸篓失败 → 永久删除', () => {
  /** 编辑器的自动保存(活动 tab = 脏的 a.txt);保存 = 写盘并标记为干净。 */
  function AutoSaveProbe({ saveTab }: { saveTab: (tabId: string) => Promise<unknown> }) {
    useAutoSave(saveTab, { enabled: true, delayMs: 1000 });
    return null;
  }
  const saveToDisk = vi.fn(async (tabId: string) => {
    useEditorStore.setState((s) => ({
      tabs: s.tabs.map((tab) => (tab.id === tabId ? { ...tab, originalContent: tab.content, dirty: false } : tab)),
    }));
    return { ok: true };
  });

  beforeEach(() => {
    vi.mocked(coApi.fs.trash).mockResolvedValue({ ok: false, code: 'FS_TRASH_FAILED', message: 'trash failed' });
    saveToDisk.mockClear();
    h.settings = { 'explorer.confirmDelete': false };
    useEditorStore.setState({
      tabs: [{ id: '/work/a.txt', filePath: '/work/a.txt', content: 'mine', originalContent: 'orig', dirty: true }],
      activeTabId: '/work/a.txt',
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    useEditorStore.setState({ tabs: [], activeTabId: null });
  });

  async function reachPermanentDialog(): Promise<HTMLElement> {
    await deleteRow('/work/a.txt');
    // 第一框(未保存警告)→ 移到废纸篓
    const first = await screen.findByRole('alertdialog');
    act(() => {
      fireEvent.click(within(first).getByRole('button', { name: '移到废纸篓' }));
    });
    await waitFor(() => expect(screen.getByRole('alertdialog').textContent).toContain('是否改为永久删除'));
    return screen.getByRole('alertdialog');
  }

  it('永久删除框同样显示未保存警告', async () => {
    const dialog = await reachPermanentDialog();
    expect(dialog.textContent).toContain(t('panels.explorer.trash_confirm.unsaved_single'));
  });

  it('永久删除框停 3 秒(超过自动保存延迟)→ 期间不自动保存;确认后 tab 保留、仍脏并标记已删除', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<AutoSaveProbe saveTab={saveToDisk} />);
    const dialog = await reachPermanentDialog();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(saveToDisk).not.toHaveBeenCalled();
    act(() => {
      fireEvent.click(within(dialog).getByRole('button', { name: '永久删除' }));
    });
    await waitFor(() => expect(coApi.fs.deletePermanently).toHaveBeenCalledWith('/work/a.txt'));
    await waitFor(() =>
      expect(useEditorStore.getState().tabs[0]).toMatchObject({ id: '/work/a.txt', dirty: true, orphaned: true }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(saveToDisk).not.toHaveBeenCalled();
  });

  // 第 144 轮:文件树以 key={root} 挂载,换根 / 关闭文件夹即卸载;卸载后才回来的 FS_TRASH_FAILED 不再弹框,
  // 否则框的暂停取得于卸载清理之后,永不释放 → 该文件的自动保存静默停到窗口重载。
  it('移到废纸篓在途时文件树卸载 → 失败回来后不弹永久删除框,该文件的自动保存不再被暂停', async () => {
    let finishTrash!: (r: { ok: false; code: string; message: string }) => void;
    vi.mocked(coApi.fs.trash).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishTrash = resolve;
        }),
    );
    await deleteRow('/work/a.txt');
    const first = await screen.findByRole('alertdialog');
    act(() => {
      fireEvent.click(within(first).getByRole('button', { name: '移到废纸篓' }));
    });
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalled());
    expect(isAutoSaveHeld('/work/a.txt')).toBe(true);
    cleanup();
    await act(async () => {
      finishTrash({ ok: false, code: 'FS_TRASH_FAILED', message: 'trash failed' });
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(isAutoSaveHeld('/work/a.txt')).toBe(false);
    // 第 145 轮:不弹框也要告知没删掉(同批其它失败码一样走移到废纸篓失败 toast),否则用户以为已删除。
    expect(h.notifyError).toHaveBeenCalledTimes(1);
    expect(h.notifyError.mock.calls[0]![0]).toContain('a.txt');
  });

  it('取消永久删除 → 自动保存恢复,仍脏照常保存', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<AutoSaveProbe saveTab={saveToDisk} />);
    const dialog = await reachPermanentDialog();
    act(() => {
      fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(saveToDisk).toHaveBeenCalledWith('/work/a.txt', { recreateMissing: false, onlyIfDirty: true });
  });
});
