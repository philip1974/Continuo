// @vitest-environment jsdom
// BDD: explorer-tree / 折叠着的文件夹 a 下有 30 个展开过的子文件夹,a 改名为 b 后,改名结束对带到 b 下的展开子孙的核对读取同时在途
// 不超过 8 个(有界并发,同 E216 并发 fan-out 族:一次移动大文件夹树不打出数百个并发 IPC);全部读完后仍存在的子文件夹保持展开。
// (边界审计第 289 轮)
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;

const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  dirChanged: null as null | DirChangedCb,
  holdPrefix: '' as string,
  held: [] as Array<() => void>,
}));

const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);

function list(p: string) {
  const names = h.dirs.get(p);
  if (names === undefined) return { ok: false as const, code: 'FS_NOT_FOUND', message: 'ENOENT' };
  return {
    ok: true as const,
    data: names.map((name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) })),
  };
}

// 改名 / 移动:子树整体搬到新路径
function renameOnDisk(p: string, name: string): string {
  return moveOnDisk(p, `${parentOf(p)}/${name}`);
}
function moveOnDisk(p: string, to: string): string {
  for (const m of [h.dirs, h.folders] as const) {
    for (const k of [...m.keys()]) {
      if (k !== p && !k.startsWith(`${p}/`)) continue;
      const nk = to + k.slice(p.length);
      if (m instanceof Map) {
        m.set(nk, m.get(k)!);
        m.delete(k);
      } else {
        m.delete(k);
        m.add(nk);
      }
    }
  }
  h.dirs.set(parentOf(p), h.dirs.get(parentOf(p))!.filter((n) => n !== nameOf(p)));
  h.dirs.set(parentOf(to), [...h.dirs.get(parentOf(to))!, nameOf(to)]);
  return to;
}

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      // 被扣住的读取:结果按发起时的磁盘状态,放行时才回报
      listDir: vi.fn(async (p: string) => {
        const r = list(p);
        if (!h.holdPrefix || !p.startsWith(h.holdPrefix)) return r;
        return new Promise((res) => h.held.push(() => res(r)));
      }),
      // 改名即落盘并回报
      rename: vi.fn(async (p: string, name: string) => {
        return { ok: true, data: renameOnDisk(p, name) };
      }),
      move: vi.fn(async (src: string, dest: string) => ({ ok: true, data: moveOnDisk(src, dest) })),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: DirChangedCb) => {
        h.dirChanged = cb;
        return vi.fn();
      }),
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
vi.mock('@/plugins/settings/values-store', async () => (await import('../_helpers/values-store-mock')).emptyValuesStore());
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { useWorkspaceStore } from '../../stores/workspace.store';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (c: HTMLElement, p: string) => c.querySelector<HTMLElement>(`[title="${p}"]`);
function key(el: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyDown(el, init);
  });
  act(() => {
    fireEvent.keyUp(el, init);
  });
}
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 300)));

beforeEach(() => {
  const kids = Array.from({ length: 30 }, (_, i) => `x${i}`);
  h.dirs = new Map<string, string[]>([['/work', ['a']], ['/work/a', kids], ...kids.map((k): [string, string[]] => [`/work/a/${k}`, ['f.txt']])]);
  h.folders = new Set(['/work/a', ...kids.map((k) => `/work/a/${k}`)]);
  h.dirChanged = null;
  h.holdPrefix = '';
  h.held = [];
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

async function clickRow(c: HTMLElement, p: string, expectRow: string) {
  act(() => {
    fireEvent.click(row(c, p)!);
  });
  await waitFor(() => expect(row(c, expectRow)).not.toBeNull());
}

describe('explorer-tree / 改名后核对展开子孙的读取有界并发', () => {
  it('同时在途的核对读取不超过 8 个,读完后仍存在的子文件夹保持展开', async () => {
    const r = render(<FolderTree key="/work" root="/work" />);
    const c = r.container;
    await waitFor(() => expect(row(c, '/work/a')).not.toBeNull());
    await clickRow(c, '/work/a', '/work/a/x0');
    for (let i = 0; i < 30; i++) await clickRow(c, `/work/a/x${i}`, `/work/a/x${i}/f.txt`);
    await settle();
    // 收起 a(其下 30 个子文件夹仍记为展开):改名后 b 未加载,树不读 b 下的子项,b/x* 的读取都来自核对
    await clickRow(c, '/work/a', '/work/a');
    await waitFor(() => expect(row(c, '/work/a/x0')).toBeNull());
    expect([...useExplorerStore.getState().expandedPaths].filter((p) => p.startsWith('/work/a/x'))).toHaveLength(30);
    h.holdPrefix = '/work/b/';
    key(row(c, '/work/a')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => {
      const el = c.querySelector('input');
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => {
      fireEvent.change(input, { target: { value: 'b' } });
    });
    key(input, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(row(c, '/work/b')).not.toBeNull());
    await settle();
    expect(h.held.length).toBeGreaterThan(0);
    expect(h.held.length).toBeLessThanOrEqual(8);
    // 逐批放行,每批在途都不超过 8 个
    for (let round = 0; round < 10 && h.held.length > 0; round++) {
      act(() => {
        for (const f of h.held.splice(0)) f();
      });
      await settle();
      expect(h.held.length).toBeLessThanOrEqual(8);
    }
    expect(h.held).toHaveLength(0);
    expect([...useExplorerStore.getState().expandedPaths].filter((p) => p.startsWith('/work/b/x'))).toHaveLength(30);
  });
});
