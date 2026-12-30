// @vitest-environment jsdom
// BDD: explorer-tree / 「全部展开」还在进行(某个目录读得慢)时,把一个已展开的文件夹改名:改名后的文件夹及其已展开的子文件夹应保持展开,
// 「全部展开」结束后也一样(与不在全部展开期间改名的结果一致)。此前批末写回前重放批量期的改写(onPathMoved 记下的「作废新路径」+
// 「旧路径 → 新路径」),而库在批量期内回传的展开集合已是改写过的,重放时「作废新路径」把改名后的文件夹及其下移出了展开集合 → 它被折叠、
// 子项消失,持久化的展开状态也丢了。VSCode:改名保留展开状态(ExplorerItem MOVE 保留子树与展开)。(边界审计第 353 轮)
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  slowGate: null as null | Promise<void>,
  slowListed: false,
  header: null as null | { onExpandAll: () => void },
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

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        // /work/b 读得慢:「全部展开」读到它时挂住,闸门放开才返回
        if (p === '/work/b' && h.slowGate) {
          const gate = h.slowGate;
          h.slowGate = null;
          h.slowListed = true;
          await gate;
        }
        return list(p);
      }),
      rename: vi.fn(async (p: string, n: string) => {
        const parent = parentOf(p);
        const dest = `${parent}/${n}`;
        h.dirs.set(parent, (h.dirs.get(parent) ?? []).map((x) => (x === nameOf(p) ? n : x)));
        for (const [k, v] of [...h.dirs]) {
          if (k === p || k.startsWith(`${p}/`)) {
            h.dirs.delete(k);
            h.dirs.set(dest + k.slice(p.length), v);
          }
        }
        for (const f of [...h.folders]) {
          if (f === p || f.startsWith(`${p}/`)) {
            h.folders.delete(f);
            h.folders.add(dest + f.slice(p.length));
          }
        }
        return { ok: true, data: dest };
      }),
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
vi.mock('@/plugins/settings/values-store', async () => (await import('../_helpers/values-store-mock')).emptyValuesStore());
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
// 记下标题栏按钮的回调(「全部展开」)
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({
  ExplorerHeader: (p: { onExpandAll: () => void }) => {
    h.header = p;
    return null;
  },
}));

import { useWorkspaceStore } from '../../stores/workspace.store';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (c: HTMLElement, p: string) => c.querySelector<HTMLElement>(`[title="${p}"]`);
const titles = (c: HTMLElement) => [...c.querySelectorAll('[title^="/work/"]')].map((e) => e.getAttribute('title'));
function key(el: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyDown(el, init);
  });
  act(() => {
    fireEvent.keyUp(el, init);
  });
}

let releaseSlow: () => void = () => {};

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a', 'b', 'z.txt']],
    ['/work/a', ['sub', 'x.txt']],
    ['/work/a/sub', ['y.txt']],
    ['/work/b', ['q.txt']],
  ]);
  h.folders = new Set(['/work/a', '/work/a/sub', '/work/b']);
  h.slowGate = new Promise<void>((r) => (releaseSlow = r));
  h.slowListed = false;
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

describe('「全部展开」进行中改名已展开的文件夹', () => {
  it('改名后的文件夹与其展开的子文件夹保持展开,全部展开结束后仍然展开', async () => {
    const { container: c } = render(<FolderTree key="/work" root="/work" />);
    await waitFor(() => expect(row(c, '/work/z.txt')).not.toBeNull());
    act(() => {
      fireEvent.click(row(c, '/work/a')!);
    });
    await waitFor(() => expect(row(c, '/work/a/x.txt')).not.toBeNull());

    // 全部展开:a 的子树展开完,b 的读取挂住(全部展开仍在进行)
    act(() => h.header!.onExpandAll());
    await waitFor(() => expect(row(c, '/work/a/sub/y.txt')).not.toBeNull());
    await waitFor(() => expect(h.slowListed).toBe(true));

    // 此时把已展开的 a 改名为 a2(F2 → 输入 → Enter)
    key(row(c, '/work/a')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => {
      const el = c.querySelector('input');
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => {
      fireEvent.change(input, { target: { value: 'a2' } });
    });
    key(input, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(row(c, '/work/a2/sub/y.txt')).not.toBeNull());

    // 慢目录读完,全部展开结束(批末写回展开集合)
    await act(async () => {
      releaseSlow();
    });
    await waitFor(() => expect(useExplorerStore.getState().expandedPaths.has('/work/b')).toBe(true));
    await waitFor(() => expect(row(c, '/work/b/q.txt')).not.toBeNull());

    expect(row(c, '/work/a2')!.closest('[aria-expanded]')!.getAttribute('aria-expanded')).toBe('true');
    expect(titles(c)).toEqual([
      '/work/a2',
      '/work/a2/sub',
      '/work/a2/sub/y.txt',
      '/work/a2/x.txt',
      '/work/b',
      '/work/b/q.txt',
      '/work/z.txt',
    ]);
    const expanded = useExplorerStore.getState().expandedPaths;
    expect(expanded.has('/work/a2')).toBe(true);
    expect(expanded.has('/work/a2/sub')).toBe(true);
  });
});
