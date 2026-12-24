// @vitest-environment jsdom
// BDD: explorer-file-undo / 树卸载后才走到「顶掉未保存」确认:按取消,撤销栈不永久 busy(边界审计第 137 轮复审)
// BDD: explorer-move-over-unsaved / 确认框开着时才变脏的目标 tab:确认后按新集合再问,不静默丢弃(边界审计第 136 轮)
// 模块 2c:「移动会顶掉未保存编辑器」确认框开着时,没列进框的目标 tab 才变脏 → 点「放弃更改并继续」后它的修改去向
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  moves: [] as string[],
  stat: (async () => ({ ok: false, code: 'FS_NOT_FOUND', message: 'x' })) as (p: string) => Promise<unknown>,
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
      stat: vi.fn((p: string) => h.stat(p)),
      rename: vi.fn(async (src: string) => { h.moves.push('rename:' + src); return { ok: true, data: undefined }; }),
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

import { __resetFileUndoForTest, recordFileOp, undoFileOp } from '../../panels/Explorer/file-undo';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('撤销移动的前置校验在途时换文件夹(树卸载),随后才走到「顶掉未保存」确认', () => {
  it('卸载后才创建的确认 Promise 不应让该工作区的撤销栈永久 busy', async () => {
    __resetFileUndoForTest();
    // 已发生的移动:/work/a.txt → /work/dir/a.txt(tab 跟过去);原位置留着一个未保存的旧 tab
    h.dirs = new Map([
      ['/work', ['dir']],
      ['/work/dir', ['a.txt', 'keep.txt']],
    ]);
    st().openTab(createTab('/work/dir/a.txt', 'disk:a.txt'));
    st().openTab(createTab('/work/a.txt', 'stale'));
    st().updateContent('/work/a.txt', 'stale // UNSAVED');
    recordFileOp('/work', { kind: 'move', pairs: [{ from: '/work/a.txt', to: '/work/dir/a.txt' }] });
    let release: (() => void) | undefined;
    let gated = false;
    h.stat = async (p: string) => {
      if (p === '/work/dir/a.txt') {
        if (!gated) {
          gated = true;
          await new Promise<void>((r) => (release = r));
        }
        return { ok: true, data: { mtimeMs: 1, size: 1, ino: 1, isDirectory: false } };
      }
      if (p === '/work' || p === '/work/dir') return { ok: true, data: { mtimeMs: 1, size: 1, ino: p.length, isDirectory: true } };
      return { ok: false, code: 'FS_NOT_FOUND', message: 'x' };
    };
    const { container, unmount } = render(<FolderTree root="/work" />);
    await waitFor(() => expect(row(container, '/work/dir')).not.toBeNull());
    act(() => {
      fireEvent.click(row(container, '/work/dir')!);
    });
    await waitFor(() => expect(row(container, '/work/dir')!.getAttribute('tabindex')).toBe('0'));
    await sleep(20);
    act(() => {
      fireEvent.keyDown(row(container, '/work/dir')!, { key: 'z', code: 'KeyZ', metaKey: true });
    });
    await waitFor(() => expect(release).toBeDefined());
    unmount(); // 换文件夹
    release!();
    await sleep(150);
    const probe = await Promise.race([
      undoFileOp('/work', {} as never).then((o) => o.status, (e) => `THROW:${String(e).slice(0, 80)}`),
      sleep(200).then(() => 'pending'),
    ]);
    expect(h.moves).toEqual([]);
    // 期望:撤销以「取消」结束、栈不再 busy(此后回到这个文件夹还能撤销)
    expect(probe).not.toBe('busy');
    __resetFileUndoForTest();
  });
});
