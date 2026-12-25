// @vitest-environment jsdom
// BDD: explorer-file-undo / 撤销新建时目标已不在 → 不留重做记录(边界审计第 184 轮)
// 边界审计第 184 轮 A 线:「撤销新建」(file-undo.ts undoCreate)在确认框之前校验目标都在,确认之后才移到废纸篓。确认框开着时
// (或废纸篓 IPC 到达之前)目标被改名 / 移走 → 废纸篓报「找不到」按已删除处理,这次撤销没有删掉任何东西,却仍把「新建」记进
// 重做栈 —— 再按重做,就在已改名的文件旁凭空建出一个旧名的空文件。同 2cba1a228 / 7794cd1d2 的口径:只记真正删掉的项。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  /** 移到废纸篓的 IPC 到达磁盘之前先发生的事(模拟两步之间的外部改名)。 */
  beforeTrash: null as null | (() => void),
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
        h.beforeTrash?.();
        if (!h.files.has(p)) return NF;
        h.files.delete(p);
        return { ok: true, data: undefined };
      }),
      createFile: vi.fn(async (dir: string, name: string) => {
        h.files.set(`${dir}/${name}`, '');
        return { ok: true, data: { path: `${dir}/${name}` } };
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
vi.mock('@/plugins/settings/values-store', async () => (await import('../_helpers/values-store-mock')).emptyValuesStore());
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { useEditorStore } from '../../stores/editor.store';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';
import { __resetFileUndoForTest, recordFileOp } from '../../panels/Explorer/file-undo';

const A = '/work/a.txt';
const B = '/work/b.txt';
const RENAMED = '/work/renamed.txt';
const UNDO = { key: 'z', code: 'KeyZ', ctrlKey: true };
const REDO = { key: 'y', code: 'KeyY', ctrlKey: true };

const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`) as HTMLElement | null;
const settle = (ms = 200) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const onDisk = () => [...h.files.keys()].sort();
const dialogButtons = () => [...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')] as HTMLElement[];
const renameB = () => {
  h.files.set(RENAMED, h.files.get(B)!);
  h.files.delete(B);
};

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

/** 挂载(b.txt 是刚新建的,已写入内容)→ 撤销 → 确认框弹出;返回确认按钮(「移到回收站」,框里最后一个按钮)。 */
async function mountAndAskUndoCreate(): Promise<{ container: HTMLElement; confirm: HTMLElement }> {
  recordFileOp(ROOT, { kind: 'create', entries: [{ path: B, redo: { type: 'file' } }] });
  const { container } = render(<FolderTree root={ROOT} />);
  await waitFor(() => expect(row(container, B)).not.toBeNull());
  await focusRow(container, A);
  key(row(container, A)!, UNDO);
  await waitFor(() => expect(dialogButtons().length).toBe(2));
  return { container, confirm: dialogButtons()[1]! };
}

async function confirmThenRedo(container: HTMLElement, confirm: HTMLElement): Promise<void> {
  act(() => {
    fireEvent.click(confirm);
  });
  await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalledTimes(1));
  await settle();
  h.beforeTrash = null;
  await focusRow(container, A);
  key(row(container, A)!, REDO);
  await settle();
}

let originalPlatform: PropertyDescriptor | undefined;

beforeEach(() => {
  originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
  Object.defineProperty(window.navigator, 'platform', { value: 'Win32', configurable: true });
  h.files = new Map([
    [A, 'A'],
    [B, 'written after create'],
  ]);
  h.beforeTrash = null;
  __resetFileUndoForTest();
  vi.mocked(coApi.fs.trash).mockClear();
  vi.mocked(coApi.fs.createFile).mockClear();
  useExplorerStore.setState({ expandedPaths: new Set() });
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
  useEditorStore.setState({ activeTabId: null });
});
afterEach(() => {
  cleanup();
  if (originalPlatform) Object.defineProperty(window.navigator, 'platform', originalPlatform);
  else delete (window.navigator as { platform?: string }).platform;
});

describe('撤销新建的重做记录只含这次真的删掉的项', () => {
  it('对照:撤销新建成功 → 重做,重新建出该文件', async () => {
    const { container, confirm } = await mountAndAskUndoCreate();
    await confirmThenRedo(container, confirm);
    expect(coApi.fs.createFile).toHaveBeenCalledTimes(1);
    expect(onDisk()).toEqual([A, B]);
  });

  it('确认框开着时该项被改名 → 这次撤销没有删掉任何东西,重做不凭空建出旧名文件', async () => {
    const { container, confirm } = await mountAndAskUndoCreate();
    renameB();
    await confirmThenRedo(container, confirm);
    // 现状:createFile('/work', 'b.txt') 被调用,磁盘多出空的 b.txt
    expect(coApi.fs.createFile).not.toHaveBeenCalled();
    expect(onDisk()).toEqual([A, RENAMED]);
  });

  it('确认之后、废纸篓 IPC 到达之前该项被改名 → 同上', async () => {
    const { container, confirm } = await mountAndAskUndoCreate();
    h.beforeTrash = renameB;
    await confirmThenRedo(container, confirm);
    expect(coApi.fs.createFile).not.toHaveBeenCalled();
    expect(onDisk()).toEqual([A, RENAMED]);
  });
});
