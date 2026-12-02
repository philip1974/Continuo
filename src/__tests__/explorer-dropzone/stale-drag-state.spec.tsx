// @vitest-environment jsdom
// 树内拖动状态(库 dnd.draggedItems)的生命周期,对齐 VSCode explorerViewer.ts FileDragAndDrop:
//   - 拖动途中源行被虚拟列表卸载 → 库只在 window dragend 清状态,而 dragend 发给已脱离文档的源行、不冒泡到 window →
//     残留的 draggedItems 让下一次 Finder 拖入变成「移动旧文件」。契约:源行 dragend(不冒泡)/ 拖到树外的 drop 都清掉;
//     并按本次 DataTransfer 判定来源:带 Files 而无本树拖动标记 → 外部导入,不看残留。
//   - 拖动开始不改选中(VSCode):拖未选中的行只拖它本身,选中不变;拖选中的行仍拖整个选中集。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';
import { EXPLORER_DRAG_MIME } from '../../lib/explorer-drag';
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';

const h = vi.hoisted(() => ({
  dropInto: vi.fn(async (..._args: unknown[]) => {}),
  // 虚拟列表「滚走」的行下标(不渲染 → 卸载)
  hidden: new Set<number>(),
}));

const files: FileEntry[] = [
  { path: '/work/dir', name: 'dir', isDirectory: true },
  ...Array.from({ length: 4 }, (_, i) => ({
    path: `/work/f${i}.ts`,
    name: `f${i}.ts`,
    isDirectory: false,
  })),
];

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: p === '/work' ? files : [] })),
      move: vi.fn(),
      copy: vi.fn(),
      trash: vi.fn(),
      reveal: vi.fn(),
      writeBinary: vi.fn(async () => ({ ok: true })),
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
      Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })).filter(
        (v) => !h.hidden.has(v.index),
      ),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => {
  const editorFile = { openFileByPath: async () => ({ ok: true }) };
  return { useEditorFile: () => editorFile };
});
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/batch-transfer', async (orig) => ({
  ...(await orig<typeof import('../../panels/Explorer/batch-transfer')>()),
  dropForeignFilesInto: h.dropInto,
}));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (container: HTMLElement, p: string) =>
  container.querySelector(`[title="${p}"]`) as HTMLElement;
const selected = (container: HTMLElement) =>
  [...container.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((el) => el.getAttribute('title'));
const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]');
const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

// dragstart 的 DataTransfer(树写入本树拖动标记等)
const startDT = () => ({ types: [] as string[], setData: vi.fn(), effectAllowed: 'all', dropEffect: 'none' });
// Finder 拖入:只有 Files
const finderDT = () => ({ types: ['Files'], items: [], files: [], getData: () => '', dropEffect: 'none' });
// 不带 Files 的别的拖动(拖文字等)
const textDT = () => ({ types: ['text/plain'], items: [], files: [], getData: () => 'x', dropEffect: 'none' });
// 本树拖动到达落点时的 DataTransfer
const internalDT = () => ({
  types: [EXPLORER_DRAG_MIME, 'text/uri-list', 'text/plain'],
  items: [],
  files: [],
  getData: () => '',
  dropEffect: 'none',
});

pinNavigatorPlatform('Win32');
beforeEach(() => {
  h.dropInto.mockClear();
  h.hidden.clear();
  useExplorerStore.setState({ expandedPaths: new Set() });
});
afterEach(() => cleanup());

async function mount() {
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/f0.ts')).not.toBeNull());
  return r;
}

async function dropOn(el: Element, dataTransfer: object) {
  await act(async () => {
    fireEvent.dragEnter(el, { dataTransfer });
    fireEvent.dragOver(el, { dataTransfer });
    fireEvent.drop(el, { dataTransfer });
  });
  await flush();
}

describe('FolderTree · 树内拖动结束后不留残留状态', () => {
  it('拖动途中源行被虚拟列表卸载,dragend 发给脱离文档的源行 → 之后拖文字到目录行不会移动旧文件', async () => {
    const { container, rerender } = await mount();
    const src = row(container, '/work/f0.ts');
    act(() => {
      fireEvent.dragStart(src, { dataTransfer: startDT() });
    });
    h.hidden.add(1); // f0 在 dir 之后(下标 1)
    rerender(<FolderTree root="/work" />);
    await waitFor(() => expect(row(container, '/work/f0.ts')).toBeNull());
    expect(src.isConnected).toBe(false);
    act(() => {
      src.dispatchEvent(new Event('dragend', { bubbles: true }));
    });
    await dropOn(row(container, '/work/dir'), textDT());
    expect(dialog()).toBeNull();
  });

  it('拖到树外松手(drop 落在别处)→ 状态随之清掉', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.dragStart(row(container, '/work/f0.ts'), { dataTransfer: startDT() });
    });
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    try {
      act(() => {
        fireEvent.drop(outside, { dataTransfer: internalDT() });
      });
      await flush();
      await dropOn(row(container, '/work/dir'), textDT());
      expect(dialog()).toBeNull();
    } finally {
      outside.remove();
    }
  });

  it('dragend 完全丢失时,Finder 拖到目录行 → 按外部导入写入该目录,不弹移动确认', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.dragStart(row(container, '/work/f0.ts'), { dataTransfer: startDT() });
    });
    await dropOn(row(container, '/work/dir'), finderDT());
    expect(dialog()).toBeNull();
    expect(h.dropInto).toHaveBeenCalledTimes(1);
    expect(h.dropInto.mock.calls[0]![1]).toBe('/work/dir');
  });

  it('dragend 完全丢失时,Finder 拖到树容器(根)→ 按外部导入,不弹移动确认', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.dragStart(row(container, '/work/dir'), { dataTransfer: startDT() });
    });
    await dropOn(container.querySelector('[role="tree"]')!, finderDT());
    expect(dialog()).toBeNull();
    expect(h.dropInto).toHaveBeenCalledTimes(1);
  });

  it('正常的树内拖动(带本树拖动标记)仍按移动处理', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.dragStart(row(container, '/work/f0.ts'), { dataTransfer: startDT() });
    });
    await dropOn(row(container, '/work/dir'), internalDT());
    expect(dialog()?.textContent).toContain('f0.ts');
    expect(h.dropInto).not.toHaveBeenCalled();
  });
});

describe('FolderTree · 拖动开始不改选中', () => {
  it('选中 f0、Ctrl 选 f1,拖未选中的 f2 → 选中仍是 f0 / f1,被拖的只有 f2', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.click(row(container, '/work/f0.ts'));
    });
    act(() => {
      fireEvent.click(row(container, '/work/f1.ts'), { ctrlKey: true });
    });
    await waitFor(() => expect(selected(container)).toEqual(['/work/f0.ts', '/work/f1.ts']));
    act(() => {
      fireEvent.dragStart(row(container, '/work/f2.ts'), { dataTransfer: startDT() });
    });
    await flush();
    expect(selected(container)).toEqual(['/work/f0.ts', '/work/f1.ts']);
    await dropOn(row(container, '/work/dir'), internalDT());
    const text = dialog()?.textContent ?? '';
    expect(text).toContain('f2.ts');
    expect(text).not.toContain('f0.ts');
    expect(text).not.toContain('f1.ts');
  });

  it('拖选中集里的行 → 拖整个选中集', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.click(row(container, '/work/f0.ts'));
    });
    act(() => {
      fireEvent.click(row(container, '/work/f1.ts'), { ctrlKey: true });
    });
    await waitFor(() => expect(selected(container)).toEqual(['/work/f0.ts', '/work/f1.ts']));
    act(() => {
      fireEvent.dragStart(row(container, '/work/f1.ts'), { dataTransfer: startDT() });
    });
    await dropOn(row(container, '/work/dir'), internalDT());
    const text = dialog()?.textContent ?? '';
    expect(text).toContain('f0.ts');
    expect(text).toContain('f1.ts');
  });
});
