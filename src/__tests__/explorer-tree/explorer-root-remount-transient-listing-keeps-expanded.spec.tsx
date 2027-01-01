// @vitest-environment jsdom
// BDD: explorer-tree / 根读取失败后读回来的头几次是过渡态:不据它作废展开状态(边界审计第 357 轮,全量 e2e 查出)
// 工作区根是可移动卷:卸载后根读取失败;挂回途中挂载点先只有 .autodiskmounted,这时的重读(变更事件 / loader)列表里没有原来的
// 子文件夹。7a1018d74 起「列表里不见了的展开中子文件夹」一律作废展开状态 → 挂回后已展开的子目录全部收起(main 上保持展开)。
// 读取失败过的目录读回来缺了子文件夹:先不作废,读到一次都在即恢复照常核对;仍缺则约 1 秒后重读确认,真删了的照常作废
// (不能一直豁免:卸载期间真被删的文件夹 / 权限错误恢复后被删的子文件夹,展开状态会永远残留,第 358 轮复审)。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;
const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  denied: new Set<string>(),
  cbs: new Set<(p: string, files?: readonly string[], changeOnly?: boolean) => void>(),
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        if (h.denied.has(p)) return { ok: false, code: 'FS_PERMISSION_DENIED', message: 'EACCES' };
        const names = h.dirs.get(p);
        if (names === undefined) return { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
        return {
          ok: true,
          data: names.map((name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) })),
        };
      }),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: DirChangedCb) => {
        h.cbs.add(cb);
        return () => {
          h.cbs.delete(cb);
        };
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
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { requestExplorer } from '../../panels/Explorer/explorer-requests';

const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`);
const emit = (dir: string, files?: readonly string[]) =>
  act(() => {
    for (const cb of [...h.cbs]) cb(dir, files);
  });

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a.txt', 'd1']],
    ['/work/d1', ['x.txt', 's']],
    ['/work/d1/s', ['z.txt']],
  ]);
  h.folders = new Set(['/work/d1', '/work/d1/s']);
  h.cbs.clear();
  h.denied.clear();
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set(['/work/d1', '/work/d1/s']) });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

async function mountExpanded(): Promise<ReturnType<typeof render>> {
  const r = render(<FolderTree key="/work" root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/d1/s/z.txt')).not.toBeNull());
  return r;
}

/** 卸载:根及其下全部读不到。 */
async function unmount(r: ReturnType<typeof render>): Promise<void> {
  h.dirs.clear();
  emit('/work');
  await waitFor(() => expect(row(r.container, '/work/a.txt')).toBeNull());
}

/** 挂回途中:挂载点只有占位文件。 */
function transient(): void {
  h.dirs.set('/work', ['.autodiskmounted']);
}

function remounted(): void {
  h.dirs.set('/work', ['a.txt', 'd1']);
  h.dirs.set('/work/d1', ['x.txt', 's']);
  h.dirs.set('/work/d1/s', ['z.txt']);
}

const settle = () => act(() => new Promise((res) => setTimeout(res, 50)));

describe('根读取失败后读回来的过渡态列表', () => {
  it('变更事件重读到过渡态列表:展开状态保留,挂回后子目录照常展开显示', async () => {
    const r = await mountExpanded();
    await unmount(r);
    transient();
    emit('/work');
    await settle();
    expect([...useExplorerStore.getState().expandedPaths].sort()).toEqual(['/work/d1', '/work/d1/s']);
    remounted();
    emit('/work');
    await waitFor(() => expect(row(r.container, '/work/d1/s/z.txt')).not.toBeNull());
  });

  it('过渡态期间的「刷新」(loader 整树重读)同样不作废', async () => {
    const r = await mountExpanded();
    await unmount(r);
    transient();
    emit('/work');
    await settle();
    act(() => requestExplorer({ kind: 'refresh' }));
    await settle();
    expect([...useExplorerStore.getState().expandedPaths].sort()).toEqual(['/work/d1', '/work/d1/s']);
    remounted();
    // 过渡态期间 d1 / s 的读取也失败了:挂回后各自的监视(重装上)报告变更,同真实卷
    emit('/work');
    emit('/work/d1');
    emit('/work/d1/s');
    await waitFor(() => expect(row(r.container, '/work/d1/s/z.txt')).not.toBeNull());
  });

  it('读全一次之后照常核对:再刷新发现文件夹已删,移出展开集合', async () => {
    const r = await mountExpanded();
    await unmount(r);
    remounted();
    emit('/work');
    await waitFor(() => expect(row(r.container, '/work/d1/s/z.txt')).not.toBeNull());
    h.dirs.set('/work', ['a.txt']);
    h.dirs.delete('/work/d1');
    h.dirs.delete('/work/d1/s');
    h.folders.clear();
    act(() => requestExplorer({ kind: 'refresh' }));
    await waitFor(() => expect(row(r.container, '/work/d1')).toBeNull());
    await waitFor(() => expect([...useExplorerStore.getState().expandedPaths]).toEqual([]));
  });

  const expanded = () => [...useExplorerStore.getState().expandedPaths].sort();

  it('卸载期间文件夹真被删:挂回后确认重读作废其展开状态,之后同名新建按默认折叠', async () => {
    const r = await mountExpanded();
    await unmount(r);
    h.dirs.set('/work', ['a.txt']);
    emit('/work');
    await waitFor(() => expect(row(r.container, '/work/a.txt')).not.toBeNull());
    await waitFor(() => expect(expanded()).toEqual([]), { timeout: 4000 });
    h.dirs.set('/work', ['a.txt', 'd1']);
    h.dirs.set('/work/d1', ['fresh.txt']);
    h.folders.add('/work/d1');
    emit('/work');
    await waitFor(() => expect(row(r.container, '/work/d1')).not.toBeNull());
    expect(row(r.container, '/work/d1')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('确认之后不再豁免:另一个展开中文件夹之后被静默删除,「刷新」照常作废', async () => {
    h.dirs.set('/work', ['a.txt', 'd1', 'd2']);
    h.dirs.set('/work/d2', ['y.txt']);
    h.folders.add('/work/d2');
    useExplorerStore.setState({ expandedPaths: new Set(['/work/d1', '/work/d1/s', '/work/d2']) });
    const r = await mountExpanded();
    await waitFor(() => expect(row(r.container, '/work/d2/y.txt')).not.toBeNull());
    await unmount(r);
    h.dirs.set('/work', ['a.txt', 'd2']);
    h.dirs.set('/work/d2', ['y.txt']);
    h.folders = new Set(['/work/d2']);
    emit('/work');
    await waitFor(() => expect(row(r.container, '/work/a.txt')).not.toBeNull());
    await waitFor(() => expect(expanded()).toEqual(['/work/d2']), { timeout: 4000 });
    h.dirs.set('/work', ['a.txt']);
    h.dirs.delete('/work/d2');
    h.folders.clear();
    act(() => requestExplorer({ kind: 'refresh' }));
    await waitFor(() => expect(row(r.container, '/work/d2')).toBeNull());
    await waitFor(() => expect(expanded()).toEqual([]));
  });

  it('子文件夹权限错误后恢复、期间其下展开中的文件夹被删:确认重读作废', async () => {
    const r = await mountExpanded();
    h.denied.add('/work/d1');
    act(() => requestExplorer({ kind: 'refresh' }));
    await settle();
    h.denied.delete('/work/d1');
    h.dirs.set('/work/d1', ['x.txt']);
    h.dirs.delete('/work/d1/s');
    h.folders.delete('/work/d1/s');
    act(() => requestExplorer({ kind: 'refresh' }));
    await waitFor(() => expect(row(r.container, '/work/d1/x.txt')).not.toBeNull());
    await waitFor(() => expect(expanded()).toEqual(['/work/d1']), { timeout: 4000 });
  });

  it('宽限期内卷又掉线再挂回:第二次过渡态重新给满宽限,挂回后仍展开', async () => {
    const r = await mountExpanded();
    await unmount(r);
    transient();
    emit('/work');
    await act(() => new Promise((res) => setTimeout(res, 500)));
    h.dirs.clear();
    emit('/work');
    await act(() => new Promise((res) => setTimeout(res, 400)));
    transient();
    emit('/work');
    await act(() => new Promise((res) => setTimeout(res, 300)));
    expect(expanded()).toEqual(['/work/d1', '/work/d1/s']);
    remounted();
    emit('/work');
    emit('/work/d1');
    emit('/work/d1/s');
    await waitFor(() => expect(row(r.container, '/work/d1/s/z.txt')).not.toBeNull());
  });
});

