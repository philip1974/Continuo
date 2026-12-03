// @vitest-environment jsdom
// BDD: workspace-search / 未打开文件夹(VSCode SearchView.showSearchWithoutFolderMessage):空工作台下搜索视图一直显示「尚未打开
// 文件夹。」+「打开文件夹」按钮(执行打开文件夹命令,与资源管理器同一用语),不等用户先搜一次;打开文件夹后消失。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/co-api', () => ({
  coApi: { search: { start: vi.fn(async () => ({ ok: true })), cancel: vi.fn(async () => ({ ok: true })), onEvent: () => () => {} } },
}));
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
import { __resetSearchForTest } from '@/panels/Search/search-store';
import { coApp } from '@/plugins/co-app';
import { OPEN_FOLDER_COMMAND } from '@/panels/Explorer/explorer-commands';

beforeEach(() => {
  setLocale('zh');
  useWorkspaceStore.setState({ root: null });
});
afterEach(() => {
  cleanup();
  __resetSearchForTest();
  setLocale('en');
});

describe('搜索视图 · 未打开文件夹', () => {
  it('一打开就显示「尚未打开文件夹。」与「打开文件夹」按钮;点击执行打开文件夹命令', () => {
    const fn = vi.fn();
    const reg = coApp.commands.register({ ...OPEN_FOLDER_COMMAND, title: 'Open Folder…', fn });
    try {
      render(<SearchPanel />);
      expect(document.querySelector('[data-search-status]')!.textContent).toBe('尚未打开文件夹。');
      fireEvent.click(screen.getByRole('button', { name: '打开文件夹' }));
      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      reg.dispose();
    }
  });

  it('打开文件夹后提示与按钮消失', () => {
    render(<SearchPanel />);
    act(() => useWorkspaceStore.setState({ root: '/w' }));
    expect(screen.queryByRole('button', { name: '打开文件夹' })).toBeNull();
    expect(document.querySelector('[data-search-status]')!.textContent).toBe('');
  });

  it('三语与资源管理器「打开文件夹」同一用语', () => {
    setLocale('ko');
    render(<SearchPanel />);
    expect(document.querySelector('[data-search-status]')!.textContent).toBe('아직 폴더를 열지 않았습니다.');
    expect(screen.getByRole('button', { name: '폴더 열기' })).toBeTruthy();
  });
});
