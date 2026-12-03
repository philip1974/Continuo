// @vitest-environment jsdom
// 文件树 ⌘A 全选 / 空格预览(对齐 VSCode list.selectAll、filesExplorer.openFilePreserveFocus、list.toggleExpand)。见同目录 README。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  openFileByPath: null as null | ((p: string, o?: unknown) => Promise<{ ok: true }>),
  editorFile: null as null | { openFileByPath: (p: string, o?: unknown) => Promise<{ ok: true }> },
}));

const fsTree = new Map<string, FileEntry[]>([
  [
    '/work',
    [
      { path: '/work/alpha', name: 'alpha', isDirectory: true },
      { path: '/work/delta', name: 'delta', isDirectory: true },
      { path: '/work/beta.ts', name: 'beta.ts', isDirectory: false },
      { path: '/work/charlie.ts', name: 'charlie.ts', isDirectory: false },
    ],
  ],
  [
    '/work/alpha',
    [
      { path: '/work/alpha/x.ts', name: 'x.ts', isDirectory: false },
      { path: '/work/alpha/y.ts', name: 'y.ts', isDirectory: false },
    ],
  ],
  ['/work/delta', [{ path: '/work/delta/d.ts', name: 'd.ts', isDirectory: false }]],
]);

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })),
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
vi.mock('@/panels/Editor/useEditorFile', () => ({ useEditorFile: () => h.editorFile }));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { useEditorStore } from '../../stores/editor.store';
import { registerEditorFocus } from '../../panels/Editor/editor-focus-registry';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`) as HTMLElement | null;
const selected = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[role=treeitem][aria-selected="true"]')).map((el) => el.getAttribute('title'));

let originalPlatform: PropertyDescriptor | undefined;
function setPlatform(p: string): void {
  Object.defineProperty(window.navigator, 'platform', { value: p, configurable: true });
}

async function mount() {
  useExplorerStore.setState({ expandedPaths: new Set(['/work/alpha']) });
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/alpha/y.ts')).not.toBeNull());
  return r;
}

async function focusRow(container: HTMLElement, p: string) {
  act(() => {
    fireEvent.click(row(container, p)!);
  });
  await waitFor(() => expect(row(container, p)!.getAttribute('tabindex')).toBe('0'));
  row(container, p)!.focus();
}

/** 派发 keydown,返回是否被 preventDefault(fireEvent 返回 false = 已阻止默认行为)。 */
function key(el: Element, init: KeyboardEventInit): boolean {
  let notPrevented = true;
  act(() => {
    notPrevented = fireEvent.keyDown(el, init);
  });
  return !notPrevented;
}

beforeEach(() => {
  originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
  setPlatform('MacIntel');
  h.openFileByPath = vi.fn(async () => ({ ok: true as const }));
  h.editorFile = { openFileByPath: h.openFileByPath };
  useEditorStore.setState({ activeTabId: null });
});
afterEach(() => {
  cleanup();
  if (originalPlatform) Object.defineProperty(window.navigator, 'platform', originalPlatform);
  else delete (window.navigator as { platform?: string }).platform;
});

const ALL = ['/work/alpha', '/work/alpha/x.ts', '/work/alpha/y.ts', '/work/delta', '/work/beta.ts', '/work/charlie.ts'];

describe('⌘A 全选(VSCode list.selectAll)', () => {
  it('mac ⌘A:选中全部显示中的行(含已展开目录的子项、不含折叠目录里的),并阻止浏览器全选页面文字', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    expect(key(row(container, '/work/beta.ts')!, { key: 'a', code: 'KeyA', metaKey: true })).toBe(true);
    await waitFor(() => expect(selected(container)).toEqual(ALL));
  });

  it('mac ⌃A 不全选(mac 文本习惯里是行首;headless-tree 预设的 Control+A 已关)', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    // 真实按键序列:先按下 Control(headless-tree 按已按下的物理键集合匹配预设),再按 A
    key(row(container, '/work/beta.ts')!, { key: 'Control', code: 'ControlLeft', ctrlKey: true });
    key(row(container, '/work/beta.ts')!, { key: 'a', code: 'KeyA', ctrlKey: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(selected(container)).toEqual(['/work/beta.ts']);
  });

  it('Windows / Linux:Ctrl+A', async () => {
    setPlatform('Win32');
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    expect(key(row(container, '/work/beta.ts')!, { key: 'a', code: 'KeyA', ctrlKey: true })).toBe(true);
    await waitFor(() => expect(selected(container)).toEqual(ALL));
  });

  it('焦点在子目录里:先选同目录的项,再按一次加上该目录,再按选中全部', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/alpha/x.ts');
    const el = () => row(container, '/work/alpha/x.ts')!;
    key(el(), { key: 'a', code: 'KeyA', metaKey: true });
    await waitFor(() => expect(selected(container)).toEqual(['/work/alpha/x.ts', '/work/alpha/y.ts']));
    key(el(), { key: 'a', code: 'KeyA', metaKey: true });
    await waitFor(() => expect(selected(container)).toEqual(['/work/alpha', '/work/alpha/x.ts', '/work/alpha/y.ts']));
    key(el(), { key: 'a', code: 'KeyA', metaKey: true });
    await waitFor(() => expect(selected(container)).toEqual(ALL));
  });
});

describe('空格(VSCode filesExplorer.openFilePreserveFocus / list.toggleExpand)', () => {
  it('文件:预览打开,焦点留在树里(不请求聚焦编辑器),阻止默认滚动', async () => {
    const focusEditor = vi.fn();
    const unregister = registerEditorFocus('/work/charlie.ts', focusEditor);
    try {
      const { container } = await mount();
      await focusRow(container, '/work/beta.ts');
      key(row(container, '/work/beta.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
      await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0'));
      vi.mocked(h.openFileByPath!).mockClear();
      useEditorStore.setState({ activeTabId: '/work/charlie.ts' });
      expect(key(row(container, '/work/charlie.ts')!, { key: ' ', code: 'Space' })).toBe(true);
      await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledWith('/work/charlie.ts', { preview: true }));
      await new Promise((r) => setTimeout(r, 30));
      expect(focusEditor).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(row(container, '/work/charlie.ts'));
    } finally {
      unregister();
    }
  });

  it('目录:切换展开,不打开文件', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    await waitFor(() => expect(row(container, '/work/delta')!.getAttribute('tabindex')).toBe('0'));
    vi.mocked(h.openFileByPath!).mockClear();
    expect(key(row(container, '/work/delta')!, { key: ' ', code: 'Space' })).toBe(true);
    await waitFor(() => expect(row(container, '/work/delta/d.ts')).not.toBeNull());
    key(row(container, '/work/delta')!, { key: ' ', code: 'Space' });
    await waitFor(() => expect(row(container, '/work/delta/d.ts')).toBeNull());
    expect(h.openFileByPath).not.toHaveBeenCalled();
  });

  it('键入跳转后立即按空格:不并入前缀,照常预览打开(VSCode mightProducePrintableCharacter 不含空格)', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    vi.mocked(h.openFileByPath!).mockClear();
    key(row(container, '/work/beta.ts')!, { key: 'c', code: 'KeyC' });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('tabindex')).toBe('0'));
    expect(key(row(container, '/work/charlie.ts')!, { key: ' ', code: 'Space' })).toBe(true);
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledWith('/work/charlie.ts', { preview: true }));
  });
});
