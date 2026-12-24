// @vitest-environment jsdom
// BDD: explorer-move-over-unsaved / 确认框开着时才变脏的目标 tab:确认后按新集合再问,不静默丢弃(边界审计第 136 轮)
// 模块 2c:「移动会顶掉未保存编辑器」确认框开着时,没列进框的目标 tab 才变脏 → 点「放弃更改并继续」后它的修改去向
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  moves: [] as string[],
}));
const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({
        ok: true,
        data: (h.dirs.get(p) ?? []).map(
          (name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) }),
        ),
      })),
      move: vi.fn(async (src: string, dest: string) => {
        h.moves.push(`${src}>${dest}`);
        h.dirs.set(parentOf(src), (h.dirs.get(parentOf(src)) ?? []).filter((n) => n !== nameOf(src)));
        h.dirs.set(parentOf(dest), [...(h.dirs.get(parentOf(dest)) ?? []), nameOf(dest)]);
        return { ok: true, data: undefined };
      }),
      trash: vi.fn(async () => ({ ok: true, data: undefined })),
      readFile: vi.fn(async (p: string) => ({ ok: true, data: `disk:${nameOf(p)}` })),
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
    getVirtualItems: () => Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: vi.fn(async () => ({ ok: true })) }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { createTab, useEditorStore } from '../../stores/editor.store';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { setLocale } from '../../i18n';

const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`) as HTMLElement | null;
const st = () => useEditorStore.getState();
const tabOf = (p: string) => st().tabs.find((t) => t.filePath === p);

beforeEach(() => {
  setLocale('en');
  h.dirs = new Map([
    ['/work', ['a.txt', 'b.txt', 'dir']],
    ['/work/dir', ['keep.txt']],
  ]);
  h.folders = new Set(['/work/dir']);
  h.moves = [];
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    stickyTabs: new Map(),
    previewTabs: new Map(),
  });
});
afterEach(() => {
  cleanup();
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
});

async function setupAndPaste(): Promise<HTMLElement> {
  // 源 a / b 开着(干净);目标路径上留着两个「文件已不在」的 tab:dir/a.txt 脏,dir/b.txt 干净
  st().openTab(createTab('/work/a.txt', 'disk:a.txt'));
  st().openTab(createTab('/work/b.txt', 'disk:b.txt'));
  st().openTab(createTab('/work/dir/a.txt', 'old-a'));
  st().updateContent('/work/dir/a.txt', 'old-a // UNSAVED');
  st().openTab(createTab('/work/dir/b.txt', 'old-b'));
  useExplorerClipboardStore.setState({ kind: 'cut', paths: ['/work/a.txt', '/work/b.txt'] });
  const { container } = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(container, '/work/dir')).not.toBeNull());
  act(() => {
    fireEvent.click(row(container, '/work/dir')!);
  });
  await waitFor(() => expect(row(container, '/work/dir')!.getAttribute('tabindex')).toBe('0'));
  await new Promise((r) => setTimeout(r, 20));
  act(() => {
    fireEvent.keyDown(row(container, '/work/dir')!, { key: 'v', code: 'KeyV', metaKey: true });
  });
  return container;
}

describe('移动顶掉未保存编辑器的确认框', () => {
  it('对照:框里列出的 dir/a.txt 确认后被顶掉(已告知);两项都移动', async () => {
    await setupAndPaste();
    const discard = await screen.findByRole('button', { name: /Discard Changes and Continue/ });
    expect(h.moves).toEqual([]); // 确认前不动盘
    fireEvent.click(discard);
    await waitFor(() => expect(h.moves.length).toBe(2));
    await waitFor(() => expect(tabOf('/work/dir/b.txt')?.content).toBe('disk:b.txt'));
    expect(tabOf('/work/dir/a.txt')?.content).toBe('disk:a.txt');
  });

  it('框开着时 dir/b.txt(未列入)在别的组 / 子窗里变脏 → 确认后不应静默丢掉它的修改', async () => {
    await setupAndPaste();
    const discard = await screen.findByRole('button', { name: /Discard Changes and Continue/ });
    const listed = document.querySelector('[role=dialog], [role=alertdialog]')?.textContent ?? '';
    act(() => st().updateContent('/work/dir/b.txt', 'old-b // LATE EDIT'));
    expect(tabOf('/work/dir/b.txt')?.dirty).toBe(true);
    fireEvent.click(discard);
    await new Promise((r) => setTimeout(r, 150));
    const after = document.querySelector('[role=dialog], [role=alertdialog]')?.textContent ?? '';
    const lateKept = st().tabs.some((t) => t.content === 'old-b // LATE EDIT');
    expect({
      listedB: listed.includes('b.txt'),
      // 期望:迟到的修改仍在某个 tab 里,或又问了一次(框里出现 b.txt),或 b 没被移动
      keptOrAskedOrNotMoved: lateKept || after.includes('b.txt') || !h.moves.some((m) => m.endsWith('/work/dir/b.txt')),
    }).toEqual({ listedB: false, keptOrAskedOrNotMoved: true });
  });
});
