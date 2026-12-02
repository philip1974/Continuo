// @vitest-environment jsdom
// 外部工具在磁盘上替换已展开的目录(`rm -rf a && mkdir a && touch a/y.ts`、`mv a2 a`、git checkout 切分支):
// watcher 事件落在父目录、点名被替换目录(父目录列表不变,refreshParent 比对后什么都不做);macOS 对被替换目录自身的
// 事件会被合并成「仅内容变化」(changeOnly)。契约:事件点名的子项是已加载子项的目录 → 重读该目录(changeOnly 亦然);
// 点名文件的 changeOnly 不触发任何 listDir;点名从未加载过的目录不触发 listDir。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const fsTree = new Map<string, FileEntry[]>();
function resetTree(): void {
  fsTree.clear();
  fsTree.set('/work', [
    { path: '/work/a', name: 'a', isDirectory: true },
    { path: '/work/b', name: 'b', isDirectory: true },
  ]);
  fsTree.set('/work/a', [{ path: '/work/a/x.ts', name: 'x.ts', isDirectory: false }]);
  fsTree.set('/work/b', []);
}
type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;
const dirChanged = vi.hoisted(() => ({ cb: null as null | DirChangedCb }));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })),
      move: vi.fn(),
      copy: vi.fn(),
      trash: vi.fn(),
      reveal: vi.fn(),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: DirChangedCb) => {
        dirChanged.cb = cb;
        return vi.fn();
      }),
      onWatchLost: vi.fn(() => vi.fn()),
      onRootPresenceChanged: vi.fn(() => vi.fn()),
    },
    terminal: { create: vi.fn() },
  },
}));

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => ({ getTotalSize: () => 0, getVirtualItems: () => [] }),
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

import { coApi } from '@/lib/co-api';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const listed = (p: string) =>
  vi.mocked(coApi.fs.listDir).mock.calls.filter((c) => c[0] === p).length;

// 越过 useFsWatcher 的 100ms per-path debounce 与随后的异步加载
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 250)));

async function mountLoaded(expanded: string[]): Promise<(p: string) => number> {
  useExplorerStore.setState({ expandedPaths: new Set(expanded) });
  render(<FolderTree root="/work" />);
  await waitFor(() => expect(dirChanged.cb).not.toBeNull());
  await waitFor(() => expect(listed('/work')).toBeGreaterThan(0));
  for (const p of expanded) await waitFor(() => expect(listed(p)).toBeGreaterThan(0));
  await settle();
  const base = new Map(['/work', ...expanded].map((p) => [p, listed(p)]));
  return (p) => listed(p) - (base.get(p) ?? 0);
}

beforeEach(() => {
  resetTree();
  dirChanged.cb = null;
  vi.mocked(coApi.fs.listDir).mockClear();
  useExplorerStore.setState({ expandedPaths: new Set() });
});

afterEach(() => {
  cleanup();
});

describe('FolderTree · 外部替换已加载的目录', () => {
  it('父目录事件点名已展开目录(rename)→ 重读该目录,显示新子项', async () => {
    const delta = await mountLoaded(['/work/a']);
    fsTree.set('/work/a', [{ path: '/work/a/y.ts', name: 'y.ts', isDirectory: false }]);
    act(() => dirChanged.cb!('/work', ['a'], false));
    await waitFor(() => expect(delta('/work/a')).toBe(1));
  });

  it('点名已展开目录的 changeOnly 事件 → 同样重读该目录(父目录不重读)', async () => {
    const delta = await mountLoaded(['/work/a']);
    act(() => dirChanged.cb!('/work', ['a'], true));
    await waitFor(() => expect(delta('/work/a')).toBe(1));
    expect(delta('/work')).toBe(0);
  });

  it('点名文件的 changeOnly 事件不触发 listDir;点名从未加载的目录也不触发', async () => {
    const delta = await mountLoaded(['/work/a']);
    act(() => {
      dirChanged.cb!('/work/a', ['x.ts'], true);
      dirChanged.cb!('/work', ['b'], true);
    });
    await settle();
    expect(delta('/work/a')).toBe(0);
    expect(delta('/work')).toBe(0);
    expect(listed('/work/b')).toBe(0);
  });
});
