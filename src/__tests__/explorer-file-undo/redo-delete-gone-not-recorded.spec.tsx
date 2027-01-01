// @vitest-environment jsdom
// BDD: explorer-file-undo / 重做删除时目标已不在(读回内容之后被改名 / 移走)→ 不带内容回撤销栈(边界审计第 183 轮)
// 2cba1a228 让「删除」的撤销记录只含这次真的删掉的项(RemoveResult.deleted);「重做删除」(file-undo.ts redoDelete)走的是
// 同一条「先读回内容(captureForUndo)、再移到废纸篓」的两步,却仍按 removed(含「本来就已不存在」的)建下一条撤销记录:
// 两步之间该项被改名 / 移走(废纸篓报「找不到」)时,这次重做没有删掉任何东西,读回的内容却回到撤销栈 ——
// 再按一次撤销,就在已改名的文件旁凭空建出旧名文件。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  /** 移到废纸篓的 IPC 到达磁盘之前先发生的事(模拟两步之间的外部改名)。 */
  beforeTrash: null as null | ((p: string) => void),
}));
const ROOT = '/work';
const NF = { ok: false as const, code: 'FS_NOT_FOUND', message: 'ENOENT' };
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const inoOf = (p: string) => (p === ROOT ? 1 : 2 + [...h.files.keys()].indexOf(p));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) =>
        p === ROOT
          ? { ok: true, data: [...h.files.keys()].map((path): FileEntry => ({ path, name: nameOf(path), isDirectory: false })) }
          : NF,
      ),
      stat: vi.fn(async (p: string) =>
        p === ROOT || h.files.has(p) ? { ok: true, data: { mtimeMs: 1, size: 0, ino: inoOf(p) } } : NF,
      ),
      trash: vi.fn(async (p: string) => {
        h.beforeTrash?.(p);
        if (!h.files.has(p)) return NF;
        h.files.delete(p);
        return { ok: true, data: undefined };
      }),
      readForUndo: vi.fn(async (p: string) => {
        const text = h.files.get(p);
        return text === undefined ? NF : { ok: true, data: { kind: 'file', content: new TextEncoder().encode(text) } };
      }),
      writeBinary: vi.fn(async (p: string, content: Uint8Array) => {
        h.files.set(p, new TextDecoder().decode(content));
        return { ok: true, data: undefined };
      }),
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
  // 不弹删除确认(explorer.confirmDelete = false):Delete 直接移到废纸篓
  useSettingValue: (key: string, fallback: unknown) => (key === 'explorer.confirmDelete' ? false : fallback),
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { useEditorStore } from '../../stores/editor.store';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';
import { __resetFileUndoForTest } from '../../panels/Explorer/file-undo';

const A = '/work/a.txt';
const B = '/work/b.txt';
const RENAMED = '/work/renamed.txt';
const UNDO = { key: 'z', code: 'KeyZ', ctrlKey: true };
const REDO = { key: 'y', code: 'KeyY', ctrlKey: true };

const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`) as HTMLElement | null;
const settle = (ms = 200) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const onDisk = () => [...h.files.keys()].sort();
const writes = () => vi.mocked(coApi.fs.writeBinary).mock.calls.map((c) => c[0]);

function key(el: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyDown(el, init);
  });
}
async function focusRow(c: HTMLElement, p: string) {
  act(() => {
    fireEvent.click(row(c, p)!);
  });
  await waitFor(() => expect(row(c, p)!.getAttribute('tabindex')).toBe('0'));
}

/** 挂载 → 删除 b.txt → 撤销(b.txt 按读回的内容重建;重做栈里是这次删除)。 */
async function mountDeleteAndUndo(): Promise<HTMLElement> {
  const { container } = render(<FolderTree root={ROOT} />);
  await waitFor(() => expect(row(container, B)).not.toBeNull());
  await focusRow(container, B);
  key(row(container, B)!, { key: 'Delete', code: 'Delete' });
  await waitFor(() => expect(row(container, B)).toBeNull());
  await focusRow(container, A);
  key(row(container, A)!, UNDO);
  await waitFor(() => expect(row(container, B)).not.toBeNull());
  expect(writes()).toEqual([B]);
  return container;
}

let originalPlatform: PropertyDescriptor | undefined;

beforeEach(() => {
  originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
  Object.defineProperty(window.navigator, 'platform', { value: 'Win32', configurable: true });
  h.files = new Map([
    [A, 'A'],
    [B, 'B'],
  ]);
  h.beforeTrash = null;
  __resetFileUndoForTest();
  vi.mocked(coApi.fs.trash).mockClear();
  vi.mocked(coApi.fs.writeBinary).mockClear();
  useExplorerStore.setState({ expandedPaths: new Set() });
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
  useEditorStore.setState({ activeTabId: null });
});
afterEach(() => {
  cleanup();
  if (originalPlatform) Object.defineProperty(window.navigator, 'platform', originalPlatform);
  else delete (window.navigator as { platform?: string }).platform;
});

describe('重做删除的撤销记录只含这次真的删掉的项', () => {
  it('对照:重做删除成功 → 再撤销,按重做时读回的内容重建', async () => {
    const container = await mountDeleteAndUndo();
    key(row(container, A)!, REDO);
    await waitFor(() => expect(row(container, B)).toBeNull());
    expect(coApi.fs.trash).toHaveBeenCalledTimes(2);
    key(row(container, A)!, UNDO);
    await waitFor(() => expect(row(container, B)).not.toBeNull());
    expect(writes()).toEqual([B, B]);
    expect(onDisk()).toEqual([A, B]);
  });

  it('重做删除读回内容之后该项被改名(废纸篓报找不到)→ 再撤销不凭空建出旧名文件', async () => {
    const container = await mountDeleteAndUndo();
    h.beforeTrash = (p) => {
      h.files.set(RENAMED, h.files.get(p)!);
      h.files.delete(p);
    };
    key(row(container, A)!, REDO);
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledTimes(2));
    await settle();
    h.beforeTrash = null;
    expect(onDisk()).toEqual([A, RENAMED]);

    await focusRow(container, A);
    key(row(container, A)!, UNDO);
    await settle();
    // 这次重做没有删掉任何东西:没有可撤销的删除
    expect(writes()).toEqual([B]);
    expect(onDisk()).toEqual([A, RENAMED]);
  });
});
