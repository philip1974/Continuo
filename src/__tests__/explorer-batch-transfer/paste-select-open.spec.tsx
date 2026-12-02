// @vitest-environment jsdom
// BDD: explorer-batch-transfer / 粘贴后选中并显示第一个粘贴结果;只粘贴了一个文件 → 常驻打开、焦点留在树
//(VSCode fileActions.ts pasteFileHandler:explorerService.select(firstTarget);targets.length === 1 且非目录 →
// openEditor({ pinned: true, preserveFocus: true }))。复制与剪切都如此。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  openFileByPath: vi.fn(async (_path: string, _opts?: unknown) => ({ ok: true })),
}));

const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
function addEntry(p: string) {
  const list = h.dirs.get(parentOf(p)) ?? [];
  if (!list.includes(nameOf(p))) list.push(nameOf(p));
  h.dirs.set(parentOf(p), list);
}
function removeEntry(p: string) {
  h.dirs.set(parentOf(p), (h.dirs.get(parentOf(p)) ?? []).filter((n) => n !== nameOf(p)));
}

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({
        ok: true,
        data: (h.dirs.get(p) ?? []).map(
          (name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) }),
        ),
      })),
      copy: vi.fn(async (src: string, dest: string) => {
        addEntry(dest);
        if (h.folders.has(src)) h.folders.add(dest);
        return { ok: true, data: undefined };
      }),
      move: vi.fn(async (src: string, dest: string) => {
        removeEntry(src);
        addEntry(dest);
        return { ok: true, data: undefined };
      }),
      trash: vi.fn(),
      deletePermanently: vi.fn(),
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
  useEditorFile: () => ({ openFileByPath: h.openFileByPath }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { useEditorStore } from '../../stores/editor.store';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`) as HTMLElement | null;

async function pasteOn(p: string): Promise<HTMLElement> {
  const { container } = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(container, p)).not.toBeNull());
  act(() => {
    fireEvent.click(row(container, p)!);
  });
  await waitFor(() => expect(row(container, p)!.getAttribute('tabindex')).toBe('0'));
  // 单击文件行会预览打开它,与粘贴无关
  await new Promise((r) => setTimeout(r, 20));
  h.openFileByPath.mockClear();
  act(() => {
    fireEvent.keyDown(row(container, p)!, { key: 'v', code: 'KeyV', metaKey: true });
  });
  return container;
}

const selectedIds = (container: HTMLElement) =>
  [...container.querySelectorAll('[aria-selected="true"]')].map((el) => el.getAttribute('title'));

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a.txt', 'b.txt', 'dir', 'sub']],
    ['/work/sub', ['inner']],
    ['/work/sub/inner', ['x.txt']],
    ['/work/dir', ['d.txt']],
  ]);
  h.folders = new Set(['/work/sub', '/work/sub/inner', '/work/dir']);
  h.openFileByPath.mockClear();
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useEditorStore.setState({ activeTabId: null });
});
afterEach(() => {
  cleanup();
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
});

describe('粘贴单个文件', () => {
  it('复制粘贴 → 选中并聚焦粘贴出的文件,以常驻方式打开(不是预览)', async () => {
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/a.txt'] });
    const container = await pasteOn('/work/b.txt');
    await waitFor(() => expect(row(container, '/work/a copy.txt')).not.toBeNull());
    await waitFor(() => expect(selectedIds(container)).toEqual(['/work/a copy.txt']));
    expect(row(container, '/work/a copy.txt')!.getAttribute('tabindex')).toBe('0');
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledTimes(1));
    expect(h.openFileByPath.mock.calls[0]![0]).toBe('/work/a copy.txt');
    expect(h.openFileByPath.mock.calls[0]![1]).toMatchObject({ preview: false });
  });

  it('剪切粘贴进折叠的深层目录 → 逐级展开父目录,选中移入的文件并打开', async () => {
    useExplorerClipboardStore.setState({ kind: 'cut', paths: ['/work/a.txt'] });
    const container = await pasteOn('/work/sub');
    // 粘贴目标是选中的文件夹 /work/sub:移到 /work/sub/a.txt,sub 被展开
    await waitFor(() => expect(selectedIds(container)).toEqual(['/work/sub/a.txt']));
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledTimes(1));
    expect(h.openFileByPath.mock.calls[0]![0]).toBe('/work/sub/a.txt');
  });
});

describe('粘贴文件夹或多项', () => {
  it('粘贴一个文件夹 → 选中它,不打开', async () => {
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/dir'] });
    const container = await pasteOn('/work/b.txt');
    await waitFor(() => expect(selectedIds(container)).toEqual(['/work/dir copy']));
    await new Promise((r) => setTimeout(r, 20));
    expect(h.openFileByPath).not.toHaveBeenCalled();
  });

  it('粘贴两个文件 → 只选中第一个结果,不打开', async () => {
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/a.txt', '/work/b.txt'] });
    const container = await pasteOn('/work/sub');
    await waitFor(() => expect(selectedIds(container)).toEqual(['/work/sub/a.txt']));
    expect(row(container, '/work/sub/b.txt')).not.toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(h.openFileByPath).not.toHaveBeenCalled();
  });
});
