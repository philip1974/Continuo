// @vitest-environment jsdom
// BDD: explorer-tree-find —— 右键菜单 / 拖动只作用于显示中的选中项(同键盘;折叠目录 / 查找筛选后看不见的已选项不带上)。见同目录 README。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import type { ItemInstance } from '@headless-tree/core';
import { shownIdLookup } from '../../panels/Explorer/tree-config';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  openFileByPath: null as null | ((p: string, o?: unknown) => Promise<{ ok: true }>),
  editorFile: null as null | { openFileByPath: (p: string, o?: unknown) => Promise<{ ok: true }> },
}));

// /work:alpha/(apple.md, inner.ts)、beta.ts、bravo.ts、charlie.ts、delta/(dx.ts)、readme.md
const fsTree = new Map<string, FileEntry[]>([
  [
    '/work',
    [
      { path: '/work/alpha', name: 'alpha', isDirectory: true },
      { path: '/work/delta', name: 'delta', isDirectory: true },
      { path: '/work/beta.ts', name: 'beta.ts', isDirectory: false },
      { path: '/work/bravo.ts', name: 'bravo.ts', isDirectory: false },
      { path: '/work/charlie.ts', name: 'charlie.ts', isDirectory: false },
      { path: '/work/readme.md', name: 'readme.md', isDirectory: false },
    ],
  ],
  [
    '/work/alpha',
    [
      { path: '/work/alpha/apple.md', name: 'apple.md', isDirectory: false },
      { path: '/work/alpha/inner.ts', name: 'inner.ts', isDirectory: false },
    ],
  ],
  ['/work/delta', [{ path: '/work/delta/dx.ts', name: 'dx.ts', isDirectory: false }]],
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
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { setLocale } from '@/i18n';

const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`) as HTMLElement | null;
const findInput = () => screen.queryByRole('textbox', { name: /^Type to (search|filter)$/ }) as HTMLInputElement | null;

let originalPlatform: PropertyDescriptor | undefined;

async function mount(expanded: string[] = ['/work/alpha']) {
  useExplorerStore.setState({ expandedPaths: new Set(expanded) });
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/alpha/inner.ts') ?? row(r.container, '/work/beta.ts')).not.toBeNull());
  await waitFor(() => expect(row(r.container, '/work/readme.md')).not.toBeNull());
  return r;
}

function key(el: Element, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyDown(el, init);
  });
}

async function type(query: string) {
  act(() => {
    fireEvent.change(findInput()!, { target: { value: query } });
  });
  await act(() => new Promise((r) => setTimeout(r, 150)));
}

beforeEach(() => {
  setLocale('en');
  originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  h.openFileByPath = vi.fn(async () => ({ ok: true as const }));
  h.editorFile = { openFileByPath: h.openFileByPath };
  useEditorStore.setState({ activeTabId: null });
});
afterEach(() => {
  cleanup();
  if (originalPlatform) Object.defineProperty(window.navigator, 'platform', originalPlatform);
  else delete (window.navigator as { platform?: string }).platform;
});


import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';

/** 选中 beta.ts + ⌘ 单击 readme.md,开查找筛选 `.ts`:readme.md 被筛掉(仍在选中集里)。 */
async function selectThenFilter(container: HTMLElement) {
  act(() => void fireEvent.click(row(container, '/work/beta.ts')!));
  act(() => void fireEvent.click(row(container, '/work/readme.md')!, { metaKey: true }));
  await waitFor(() => expect(row(container, '/work/readme.md')!.getAttribute('aria-selected')).toBe('true'));
  row(container, '/work/readme.md')!.focus();
  key(row(container, '/work/readme.md')!, { key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true });
  await waitFor(() => expect(findInput()).not.toBeNull());
  await type('.ts');
  act(() => void fireEvent.click(screen.getByRole('button', { name: 'Filter' })));
  await waitFor(() => expect(row(container, '/work/readme.md')).toBeNull());
}

async function contextCopy(el: HTMLElement): Promise<readonly string[]> {
  useExplorerClipboardStore.getState().clear();
  act(() => void fireEvent.contextMenu(el));
  const items = await screen.findAllByRole('menuitem');
  act(() => void fireEvent.click(items.find((i) => /^Copy(⌘|$)/.test(i.textContent ?? ''))!));
  return useExplorerClipboardStore.getState().paths;
}

// 此前右键菜单 / 拖动直接用完整选中集:看不见的已选项也被复制 / 移到废纸篓 / 拖走,与键盘(focusedActionTargets)不一致
describe('右键菜单 / 拖动只作用于显示中的选中项', () => {
  it('查找筛选掉的已选项:右键复制不带上', async () => {
    const { container } = await mount();
    await selectThenFilter(container);
    expect(await contextCopy(row(container, '/work/beta.ts')!)).toEqual(['/work/beta.ts']);
  });

  it('查找筛选掉的已选项:拖动不带上', async () => {
    const { container } = await mount();
    await selectThenFilter(container);
    const data: Record<string, string> = {};
    const dt = {
      setData: (k: string, v: string) => void (data[k] = v),
      getData: (k: string) => data[k] ?? '',
      types: [] as string[],
      setDragImage: () => {},
      effectAllowed: 'all',
      dropEffect: 'move',
      items: [],
      files: [],
    };
    act(() => void fireEvent.dragStart(row(container, '/work/beta.ts')!, { dataTransfer: dt }));
    expect(data['text/plain']).toBe('/work/beta.ts');
  });

  it('折叠目录藏起的已选子项:右键复制不带上', async () => {
    const { container } = await mount();
    act(() => void fireEvent.click(row(container, '/work/alpha/inner.ts')!));
    act(() => void fireEvent.click(row(container, '/work/beta.ts')!, { metaKey: true }));
    act(() => void fireEvent.click(row(container, '/work/alpha')!.querySelector('[data-explorer-twistie]')!));
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')).toBeNull());
    expect(await contextCopy(row(container, '/work/beta.ts')!)).toEqual(['/work/beta.ts']);
  });
});

// 上一修复逐行线性找:全选几千行后拖动,每个选中项各扫一遍显示中的行(headless-tree getId 不便宜)→ 卡住数秒
describe('显示中判定按行数组缓存', () => {
  it('同一批行只取一遍 id;行数组换了才重建', () => {
    let calls = 0;
    const make = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ getId: () => (calls++, `/w/f${i}`) })) as unknown as ItemInstance<FileEntry>[];
    let items = make(2000);
    const shown = shownIdLookup(() => items);
    for (let i = 0; i < 2000; i++) expect(shown(`/w/f${i}`)).toBe(true);
    expect(shown('/w/nope')).toBe(false);
    expect(calls).toBe(2000);
    items = make(3);
    expect(shown('/w/f2')).toBe(true);
    expect(shown('/w/f3')).toBe(false);
    expect(calls).toBe(2003);
  });
});
