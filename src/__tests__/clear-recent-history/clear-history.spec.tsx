// @vitest-environment jsdom
// BDD: clear-recent-history —— 清除最近打开 / 编辑器历史 / 命令历史:先确认再清,各清各的;入口在命令面板、文件菜单、「打开最近」底部。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import {
  CLEAR_COMMAND_HISTORY_COMMAND_ID,
  CLEAR_EDITOR_HISTORY_COMMAND_ID,
  CLEAR_RECENT_FILES_COMMAND_ID,
  clearHistoryCommandSpecs,
  useClearHistoryConfirmStore,
} from '@/plugins/clear-history/clear-history';
import { ClearHistoryConfirm } from '@/plugins/clear-history/ClearHistoryConfirm';
import { OpenRecentModal } from '@/plugins/open-recent/OpenRecentModal';
import { useOpenRecentStore } from '@/plugins/open-recent/store';
import { RECENT_FILES_STORAGE_KEY, recentFilesFor, recordRecentFile } from '@/plugins/quick-open/recent-files';
import { RECENT_STORAGE_KEY, useRecentCommandsStore } from '@/plugins/command-palette/recent';
import {
  clearRecentlyClosedEditors,
  pushRecentlyClosedEditor,
  recentlyClosedEditorPaths,
} from '@/panels/Editor/recently-closed-editors';
import { navigationStack, resetNavigationHistory } from '@/panels/Editor/navigation-history';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { setLocale } from '@/i18n';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';
import { MENU_COMMAND_IDS } from '../../../electron/shared/window-channels';

const run = (id: string) => act(() => void clearHistoryCommandSpecs().find((c) => c.id === id)!.fn());
const clearButton = () => screen.getByRole('button', { name: en['clear_history.clear'] });
const cancelButton = () => screen.getByRole('button', { name: en['panels.explorer.confirm.cancel'] });

function seed(): void {
  useWorkspaceStore.setState({ root: '/w', recentRoots: ['/w', '/a', '/b'] });
  recordRecentFile('/w', '/w/x.ts');
  recordRecentFile('/a', '/a/y.ts');
  useRecentCommandsStore.getState().record('workbench.action.showCommands');
  clearRecentlyClosedEditors();
  pushRecentlyClosedEditor({ path: '/w/closed.ts', groupId: 'g', index: 0, viewState: undefined });
  resetNavigationHistory();
  navigationStack().notify({ path: '/w/x.ts', groupId: 'g' } as never);
  navigationStack().notify({ path: '/w/z.ts', groupId: 'g' } as never);
}

beforeEach(() => {
  setLocale('en');
  localStorage.clear();
  useRecentCommandsStore.setState({ list: [] });
  useClearHistoryConfirmStore.getState().close();
  useOpenRecentStore.setState({ isOpen: false, query: '', selectedIndex: 0 });
  seed();
});
afterEach(() => cleanup());

describe('命令:id / 标题 / 三语', () => {
  it('三条命令(VSCode 同 id),标题有三语', () => {
    const specs = clearHistoryCommandSpecs();
    expect(specs.map((s) => s.id)).toEqual([
      CLEAR_RECENT_FILES_COMMAND_ID,
      CLEAR_EDITOR_HISTORY_COMMAND_ID,
      CLEAR_COMMAND_HISTORY_COMMAND_ID,
    ]);
    expect(specs.map((s) => s.id)).toEqual([
      'workbench.action.clearRecentFiles',
      'workbench.action.clearEditorHistory',
      'workbench.action.clearCommandHistory',
    ]);
    for (const s of specs) {
      for (const cat of [en, zh, ko] as Array<Record<string, string>>) expect(cat[s.titleKey!], s.id).toBeTruthy();
    }
    expect(en['commands.file.clear_recent.title']).toBe('Clear Recently Opened…');
  });
});

describe('先确认再清,各清各的', () => {
  it('清除最近打开:确认前 / 取消不清;确认 → 文件夹列表与 Quick Open 最近文件清空,命令历史与编辑器栈不动', () => {
    render(<ClearHistoryConfirm />);
    run(CLEAR_RECENT_FILES_COMMAND_ID);
    expect(screen.getByText(en['clear_history.confirm_recently_opened'])).toBeTruthy();
    expect(screen.getByText(en['clear_history.irreversible'])).toBeTruthy();
    expect(useWorkspaceStore.getState().recentRoots).toHaveLength(3);
    fireEvent.click(cancelButton());
    expect(useWorkspaceStore.getState().recentRoots).toHaveLength(3);
    expect(recentFilesFor('/w')).toEqual(['/w/x.ts']);

    run(CLEAR_RECENT_FILES_COMMAND_ID);
    fireEvent.click(clearButton());
    expect(useClearHistoryConfirmStore.getState().isOpen).toBe(false);
    expect(useWorkspaceStore.getState().recentRoots).toEqual([]);
    expect(recentFilesFor('/w')).toEqual([]);
    expect(recentFilesFor('/a')).toEqual([]);
    expect(localStorage.getItem(RECENT_FILES_STORAGE_KEY)).toBeNull();
    expect(useRecentCommandsStore.getState().list).toHaveLength(1);
    expect(recentlyClosedEditorPaths()).toEqual(['/w/closed.ts']);
  });

  it('清除编辑器历史:Quick Open 最近文件 + 最近关闭的编辑器 + 后退栈;「最近打开」文件夹与命令历史不动', () => {
    render(<ClearHistoryConfirm />);
    expect(navigationStack().canGoBack()).toBe(true);
    run(CLEAR_EDITOR_HISTORY_COMMAND_ID);
    expect(screen.getByText(en['clear_history.confirm_editor_history'])).toBeTruthy();
    expect(recentlyClosedEditorPaths()).toHaveLength(1);
    fireEvent.click(clearButton());
    expect(recentFilesFor('/w')).toEqual([]);
    expect(recentlyClosedEditorPaths()).toEqual([]);
    expect(navigationStack().entries).toEqual([]);
    expect(navigationStack().currentLocation).toBeNull();
    expect(useWorkspaceStore.getState().recentRoots).toHaveLength(3);
    expect(useRecentCommandsStore.getState().list).toHaveLength(1);
  });

  it('清除命令历史:本窗列表清空、存储键删除;其它历史不动', () => {
    render(<ClearHistoryConfirm />);
    expect(localStorage.getItem(RECENT_STORAGE_KEY)).not.toBeNull();
    run(CLEAR_COMMAND_HISTORY_COMMAND_ID);
    expect(screen.getByText(en['clear_history.confirm_command_history'])).toBeTruthy();
    fireEvent.click(clearButton());
    expect(useRecentCommandsStore.getState().list).toEqual([]);
    expect(localStorage.getItem(RECENT_STORAGE_KEY)).toBeNull();
    expect(recentFilesFor('/w')).toEqual(['/w/x.ts']);
    expect(useWorkspaceStore.getState().recentRoots).toHaveLength(3);
  });

  it('Esc 关闭确认框 = 取消', () => {
    render(<ClearHistoryConfirm />);
    run(CLEAR_COMMAND_HISTORY_COMMAND_ID);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(useClearHistoryConfirmStore.getState().isOpen).toBe(false);
    expect(useRecentCommandsStore.getState().list).toHaveLength(1);
  });
});

describe('入口', () => {
  it('「打开最近」底部「清除最近打开…」:关闭选择器并弹确认框,确认后列表为空', () => {
    render(
      <>
        <OpenRecentModal />
        <ClearHistoryConfirm />
      </>,
    );
    act(() => useOpenRecentStore.getState().open());
    fireEvent.click(screen.getByRole('button', { name: en['open_recent.clear'] }));
    expect(useOpenRecentStore.getState().isOpen).toBe(false);
    expect(useClearHistoryConfirmStore.getState()).toMatchObject({ isOpen: true, kind: 'recentlyOpened' });
    fireEvent.click(clearButton());
    expect(useWorkspaceStore.getState().recentRoots).toEqual([]);
    act(() => useOpenRecentStore.getState().open());
    expect(screen.getAllByText(en['open_recent.empty'])).toHaveLength(2); // 可见空态 + 常驻结果计数
    expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe(en['open_recent.empty']);
  });

  it('文件菜单命令:clearRecentFiles 在 MENU_COMMAND_IDS(菜单点击经 sendMenuCommand 执行)', () => {
    expect(MENU_COMMAND_IDS).toContain('workbench.action.clearRecentFiles');
    for (const cat of [en, zh, ko] as Array<Record<string, string>>) expect(cat['menu.file.clear_recent']).toBeTruthy();
  });
});
