// @vitest-environment jsdom
// BDD:资源管理器双击打不开的文件只提示一次(见同目录 README)。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  openFileByPath: vi.fn(async (_p: string, _o?: unknown): Promise<{ ok: boolean; code?: string; message?: string }> => ({ ok: true })),
  error: vi.fn(),
}));

const entries: FileEntry[] = [
  { path: '/work/a.bin', name: 'a.bin', isDirectory: false },
  { path: '/work/b.ts', name: 'b.ts', isDirectory: false },
];

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: p === '/work' ? entries : [] })),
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
    measureElement: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: h.openFileByPath }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/notifications/notify', async (orig) => {
  const real = await orig<typeof import('@/notifications/notify')>();
  return { ...real, notify: { ...real.notify, error: h.error } };
});
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`) as HTMLElement;
const FAIL = { ok: false, code: 'FS_BINARY_FILE', message: 'binary' };

beforeEach(() => {
  h.openFileByPath.mockReset();
  h.openFileByPath.mockImplementation(async (p: string) => (p === '/work/a.bin' ? FAIL : { ok: true }));
  h.error.mockClear();
  useExplorerStore.setState({ expandedPaths: new Set() });
});
afterEach(() => cleanup());

async function mount() {
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/a.bin')).not.toBeNull());
  return r.container;
}
const settle = () => act(async () => {});
const dblClick = (el: HTMLElement) =>
  act(() => {
    fireEvent.click(el, { detail: 1 });
    fireEvent.click(el, { detail: 2 });
  });

describe('资源管理器 · 双击打不开的文件', () => {
  it('只读盘一次、只提示一次', async () => {
    const c = await mount();
    dblClick(row(c, '/work/a.bin'));
    await settle();
    await settle();
    expect(h.openFileByPath).toHaveBeenCalledTimes(1);
    expect(h.error).toHaveBeenCalledTimes(1);
  });

  it('再双击一次(新操作)→ 再提示一次', async () => {
    const c = await mount();
    dblClick(row(c, '/work/a.bin'));
    await settle();
    dblClick(row(c, '/work/a.bin'));
    await settle();
    await settle();
    expect(h.error).toHaveBeenCalledTimes(2);
  });

  it('单击失败后按 Enter(新操作)→ 照常再试并提示', async () => {
    const c = await mount();
    const r = row(c, '/work/a.bin');
    act(() => {
      fireEvent.click(r, { detail: 1 });
    });
    await settle();
    act(() => {
      r.focus();
      fireEvent.keyDown(r, { key: 'Enter' });
    });
    await settle();
    expect(h.openFileByPath).toHaveBeenCalledTimes(2);
    expect(h.error).toHaveBeenCalledTimes(2);
  });

  it('单击没打开(如取消编码选择)后 ⇧ 双击同一文件 → 照常常驻打开(⇧ 第一下是多选单击,不沿用上一手势的失败)', async () => {
    const c = await mount();
    const r = row(c, '/work/b.ts');
    h.openFileByPath.mockImplementationOnce(async () => FAIL);
    act(() => {
      fireEvent.click(r, { detail: 1 });
    });
    await settle();
    act(() => {
      fireEvent.click(r, { detail: 1, shiftKey: true });
      fireEvent.click(r, { detail: 2, shiftKey: true });
    });
    await waitFor(() => expect(h.openFileByPath).toHaveBeenLastCalledWith('/work/b.ts', { preview: false, onSuperseded: expect.any(Function) }));
    expect(h.openFileByPath).toHaveBeenCalledTimes(2);
  });

  it('能打开的文件双击:预览后转常驻,不提示', async () => {
    const c = await mount();
    dblClick(row(c, '/work/b.ts'));
    await waitFor(() => expect(h.openFileByPath).toHaveBeenLastCalledWith('/work/b.ts', { preview: false, onSuperseded: expect.any(Function) }));
    expect(h.openFileByPath.mock.calls.map((call) => call[1])).toEqual([
      { preview: true, onSuperseded: expect.any(Function) },
      { preview: false, onSuperseded: expect.any(Function) },
    ]);
    expect(h.error).not.toHaveBeenCalled();
  });
});
