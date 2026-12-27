// @vitest-environment jsdom
// 单击文件打开,但带修饰键(⌘ / Ctrl / Shift)的单击只改选中、不打开 —— 对齐 VSCode Explorer:多选单击
// 只调整选中集合,不在编辑器里打开任何文件。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  openFileByPath: null as null | ((p: string) => Promise<{ ok: true }>),
  editorFile: null as null | { openFileByPath: (p: string) => Promise<{ ok: true }> },
}));

const entries: FileEntry[] = [
  { path: '/work/alpha', name: 'alpha', isDirectory: true },
  { path: '/work/beta.ts', name: 'beta.ts', isDirectory: false },
  { path: '/work/bravo.ts', name: 'bravo.ts', isDirectory: false },
  { path: '/work/charlie.ts', name: 'charlie.ts', isDirectory: false },
];
const fsTree = new Map<string, FileEntry[]>([
  ['/work', entries],
  ['/work/alpha', [{ path: '/work/alpha/inner.ts', name: 'inner.ts', isDirectory: false }]],
]);

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })),
      move: vi.fn(async (_s: string, d: string) => ({ ok: true, data: d })),
      copy: vi.fn(async (_s: string, d: string) => ({ ok: true, data: d })),
      trash: vi.fn(async () => ({ ok: true, data: undefined })),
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
  useEditorFile: () => h.editorFile,
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';

const row = (container: HTMLElement, p: string) =>
  container.querySelector(`[title="${p}"]`) as HTMLElement | null;

let originalPlatform: PropertyDescriptor | undefined;
function setPlatform(p: string): void {
  Object.defineProperty(window.navigator, 'platform', { value: p, configurable: true });
}

async function mount() {
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/beta.ts')).not.toBeNull());
  return r;
}

beforeEach(() => {
  originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
  setPlatform('Win32');
  h.openFileByPath = vi.fn(async () => ({ ok: true as const }));
  h.editorFile = { openFileByPath: h.openFileByPath };
  vi.mocked(coApi.fs.trash).mockClear();
  vi.mocked(coApi.fs.copy).mockClear();
  useExplorerStore.setState({ expandedPaths: new Set() });
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
});
afterEach(() => {
  cleanup();
  if (originalPlatform) Object.defineProperty(window.navigator, 'platform', originalPlatform);
  else delete (window.navigator as { platform?: string }).platform;
});

describe('FolderTree · 修饰键单击只改选中不打开', () => {
  it('普通单击文件 → 打开', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.click(row(container, '/work/beta.ts')!);
    });
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledWith('/work/beta.ts', { preview: true, onSuperseded: expect.any(Function) }));
  });

  it.each([
    ['metaKey', { metaKey: true }],
    ['ctrlKey', { ctrlKey: true }],
    ['shiftKey', { shiftKey: true }],
  ] as const)('%s + 单击文件 → 加入选中,不打开', async (_name, mods) => {
    const { container } = await mount();
    act(() => {
      fireEvent.click(row(container, '/work/beta.ts')!);
    });
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledTimes(1));
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, mods);
    });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('true'));
    expect(row(container, '/work/beta.ts')!.getAttribute('aria-selected')).toBe('true');
    await new Promise((r) => setTimeout(r, 20));
    expect(h.openFileByPath).toHaveBeenCalledTimes(1);
  });
});

// VSCode abstractTree TreeNodeListMouseController.onViewPointer:点展开箭头(twistie)只设焦点、切换展开,不改选中
describe('FolderTree · 单击文件夹展开箭头不改选中', () => {
  const selected = (container: HTMLElement) =>
    [...container.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((el) => el.getAttribute('title'));
  // 展开箭头是行的第一个子元素
  const twistie = (container: HTMLElement, p: string) => row(container, p)!.firstElementChild as HTMLElement;

  it('多选 beta、charlie 后单击 alpha 的箭头 → alpha 展开、焦点到 alpha,选中仍是 beta、charlie;再点 → 折叠', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.click(row(container, '/work/beta.ts')!);
    });
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { ctrlKey: true });
    });
    await waitFor(() => expect(selected(container)).toEqual(['/work/beta.ts', '/work/charlie.ts']));
    act(() => {
      fireEvent.click(twistie(container, '/work/alpha'));
    });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')).not.toBeNull());
    expect(row(container, '/work/alpha')!.getAttribute('aria-expanded')).toBe('true');
    expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0');
    expect(selected(container)).toEqual(['/work/beta.ts', '/work/charlie.ts']);
    act(() => {
      fireEvent.click(twistie(container, '/work/alpha'));
    });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')).toBeNull());
    expect(selected(container)).toEqual(['/work/beta.ts', '/work/charlie.ts']);
  });

  it('单击箭头以外的行内容照旧:选中换成该文件夹并切换展开', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.click(row(container, '/work/beta.ts')!);
    });
    act(() => {
      fireEvent.click(row(container, '/work/alpha')!);
    });
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')).not.toBeNull());
    expect(selected(container)).toEqual(['/work/alpha']);
  });
});

// VSCode listWidget MouseController.changeSelection:范围 ∪ 原选中里锚点所在连续段以外的项
describe('FolderTree · Shift+单击保留锚点连续段以外的已选项', () => {
  const selected = (container: HTMLElement) =>
    [...container.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((el) => el.getAttribute('title'));

  it('单击 beta → Ctrl 单击 charlie(锚点)→ Shift+单击 bravo → beta、bravo、charlie 都选中', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.click(row(container, '/work/beta.ts')!);
    });
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { ctrlKey: true });
    });
    act(() => {
      fireEvent.click(row(container, '/work/bravo.ts')!, { shiftKey: true });
    });
    await waitFor(() => expect(selected(container)).toEqual(['/work/beta.ts', '/work/bravo.ts', '/work/charlie.ts']));
    expect(row(container, '/work/bravo.ts')!.getAttribute('tabindex')).toBe('0');
  });

  it('锚点所在连续段被范围替换:单击 beta → Shift+单击 charlie → Shift+单击 bravo → 只剩 beta、bravo', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.click(row(container, '/work/beta.ts')!);
    });
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { shiftKey: true });
    });
    await waitFor(() => expect(selected(container)).toEqual(['/work/beta.ts', '/work/bravo.ts', '/work/charlie.ts']));
    act(() => {
      fireEvent.click(row(container, '/work/bravo.ts')!, { shiftKey: true });
    });
    await waitFor(() => expect(selected(container)).toEqual(['/work/beta.ts', '/work/bravo.ts']));
  });
});
