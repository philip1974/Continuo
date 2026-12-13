// @vitest-environment jsdom
// BDD:「在资源管理器视图中显示活动文件」(VSCode workbench.files.action.showActiveFileInExplorer → revealInExplorer)与 tab 右键
// 「在资源管理器视图中显示」共用的定位:显示侧栏,逐级展开折叠的父目录,选中并聚焦该行(焦点原在编辑器等树外也移进来)。
// 见同目录 README 第 7 条。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
const fsTree = new Map<string, FileEntry[]>([
  [
    '/work',
    [
      { path: '/work/alpha', name: 'alpha', isDirectory: true },
      { path: '/work/.hidden', name: '.hidden', isDirectory: true },
      { path: '/work/beta.ts', name: 'beta.ts', isDirectory: false },
    ],
  ],
  ['/work/alpha', [{ path: '/work/alpha/deep', name: 'deep', isDirectory: true }]],
  ['/work/alpha/deep', [{ path: '/work/alpha/deep/f.ts', name: 'f.ts', isDirectory: false }]],
  ['/work/.hidden', [{ path: '/work/.hidden/h.ts', name: 'h.ts', isDirectory: false }]],
]);

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })),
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

import { __resetExplorerRequestsForTest } from '../../panels/Explorer/explorer-requests';
import { ExplorerSidebar } from '../../shell/ExplorerSidebar';
import { useLayoutUiStore } from '../../stores/layout-ui.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useEditorStore } from '../../stores/editor.store';
import {
  revealInExplorerView,
  SHOW_ACTIVE_FILE_IN_EXPLORER_COMMAND_ID,
} from '../../panels/Explorer/explorer-commands';
import { editorCommandSpecs } from '../../panels/Editor/editor-commands';
import { en } from '../../../electron/shared/i18n-locales/en';
import { zh } from '../../../electron/shared/i18n-locales/zh';
import { ko } from '../../../electron/shared/i18n-locales/ko';

const row = (p: string) => document.querySelector<HTMLElement>(`[title="${p}"]`);
let outside: HTMLButtonElement;

beforeEach(() => {
  h.settings = {};
  __resetExplorerRequestsForTest();
  useExplorerStore.setState({ expandedPaths: new Set() });
  useLayoutUiStore.setState({ sidebarOpen: true });
  useWorkspaceStore.setState({ root: '/work', recentRoots: [] });
  useEditorStore.setState({ activeTabId: null });
  // 树外的焦点(模拟编辑器):定位后焦点也要移进树
  outside = document.createElement('button');
  document.body.appendChild(outside);
});
afterEach(() => {
  cleanup();
  outside.remove();
});

describe('命令 workbench.files.action.showActiveFileInExplorer', () => {
  it('注册为「文件」类命令(VSCode f1、无默认键),三语标题', () => {
    const spec = editorCommandSpecs('mac', false).find((c) => c.id === SHOW_ACTIVE_FILE_IN_EXPLORER_COMMAND_ID);
    expect(spec).toBeDefined();
    expect(spec!.category).toBe('File');
    expect(spec!.hotkey).toBeUndefined();
    expect(en[spec!.titleKey as keyof typeof en]).toBe('Reveal Active File in Explorer View');
    for (const c of [zh, ko] as Record<string, string>[]) expect(c[spec!.titleKey!]).toBeTruthy();
  });
});

describe('在资源管理器视图中显示', () => {
  it('文件在折叠的目录深处:逐级展开父目录,选中并聚焦该行(焦点原在树外)', async () => {
    render(<ExplorerSidebar />);
    await waitFor(() => expect(row('/work/beta.ts')).not.toBeNull());
    outside.focus();
    act(() => revealInExplorerView('/work/alpha/deep/f.ts'));
    await waitFor(() => expect(document.activeElement).toBe(row('/work/alpha/deep/f.ts')));
    expect(row('/work/alpha/deep/f.ts')!.getAttribute('aria-selected')).toBe('true');
    expect([...useExplorerStore.getState().expandedPaths]).toEqual(
      expect.arrayContaining(['/work/alpha', '/work/alpha/deep']),
    );
  });

  it('侧栏隐藏:先显示侧栏,再定位', async () => {
    useLayoutUiStore.setState({ sidebarOpen: false });
    render(<ExplorerSidebar />);
    outside.focus();
    act(() => revealInExplorerView('/work/alpha/deep/f.ts'));
    expect(useLayoutUiStore.getState().sidebarOpen).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(row('/work/alpha/deep/f.ts')));
  });

  it('工作区外 / 工作区根本身 → 无操作(侧栏不动)', async () => {
    useLayoutUiStore.setState({ sidebarOpen: false });
    render(<ExplorerSidebar />);
    act(() => revealInExplorerView('/elsewhere/x.ts'));
    act(() => revealInExplorerView('/work'));
    expect(useLayoutUiStore.getState().sidebarOpen).toBe(false);
  });

  it('未显示隐藏文件时隐藏目录下的文件无处可显示 → 不展开、不抢焦点', async () => {
    h.settings['explorer.showHiddenFiles'] = false;
    render(<ExplorerSidebar />);
    await waitFor(() => expect(row('/work/beta.ts')).not.toBeNull());
    outside.focus();
    act(() => revealInExplorerView('/work/.hidden/h.ts'));
    await new Promise((r) => setTimeout(r, 50));
    expect(useExplorerStore.getState().expandedPaths.has('/work/.hidden')).toBe(false);
    expect(document.activeElement).toBe(outside);
  });
});
