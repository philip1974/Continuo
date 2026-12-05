// @vitest-environment jsdom
// 资源管理器只在树列表区域(树行 / 树内空白)接收拖放(VSCode:paneview.ts PaneDraggable 视图标题栏只接收视图面板拖动,
// explorerViewer.ts FileDragAndDrop 的「拖到根」只在列表本身空白处)。标题栏、查找条等非树区域:
//   - 树内拖动 dragover 不 preventDefault(禁止光标)、放下不移动 / 不复制、不弹确认;
//   - Finder 拖入不由资源管理器导入、不显示「放下以上传」覆盖层,交给窗口级处理(在编辑器里打开,见 os-file-drop)。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, createEvent, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';
import { EXPLORER_DRAG_MIME } from '../../lib/explorer-drag';
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';

const h = vi.hoisted(() => ({
  dropInto: vi.fn(async (..._args: unknown[]) => {}),
  copy: vi.fn(async () => ({ ok: true })),
}));

const listing: Record<string, FileEntry[]> = {
  '/work': [
    { path: '/work/src', name: 'src', isDirectory: true },
    { path: '/work/f0.ts', name: 'f0.ts', isDirectory: false },
  ],
  '/work/src': [{ path: '/work/src/a.ts', name: 'a.ts', isDirectory: false }],
};

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: listing[p] ?? [] })),
      move: vi.fn(),
      copy: h.copy,
      trash: vi.fn(),
      reveal: vi.fn(),
      stat: vi.fn(async () => ({ ok: false })),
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
    getVirtualItems: () => Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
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
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({
  ExplorerHeader: () => <div data-testid="explorer-header">WORK</div>,
}));

import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`) as HTMLElement;
const header = (container: HTMLElement) => container.querySelector('[data-testid="explorer-header"]') as HTMLElement;
// 树内空白处:滚动容器本身(树行下方)
const blank = (container: HTMLElement) => container.querySelector('[role="tree"]')!.parentElement as HTMLElement;
const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]');
const overlay = (container: HTMLElement) => container.querySelector('.border-dashed');
const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

const startDT = () => ({ types: [] as string[], setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: 'all', dropEffect: 'none' });
const finderDT = () => ({ types: ['Files'], items: [], files: [], getData: () => '', dropEffect: 'none' });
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
  h.copy.mockClear();
  useExplorerStore.setState({ expandedPaths: new Set(['/work/src']) });
});
afterEach(() => cleanup());

async function mount() {
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/src/a.ts')).not.toBeNull());
  return r;
}

async function openFind(container: HTMLElement) {
  const a = row(container, '/work/src/a.ts');
  act(() => {
    fireEvent.click(a);
  });
  act(() => {
    fireEvent.keyDown(a, { key: 'f', code: 'KeyF', ctrlKey: true, altKey: true });
  });
  await waitFor(() => expect(container.querySelector('input')).not.toBeNull());
  return container.querySelector('input') as HTMLInputElement;
}

function startInternalDrag(container: HTMLElement, opts: { ctrlKey?: boolean } = {}) {
  act(() => {
    fireEvent.dragStart(row(container, '/work/src/a.ts'), { dataTransfer: startDT(), ...opts });
  });
}

/** dragenter + dragover(返回 dragover 是否被 preventDefault)+ drop。 */
async function dragAndDrop(el: Element, dataTransfer: object, opts: { ctrlKey?: boolean } = {}) {
  let accepted = false;
  await act(async () => {
    fireEvent.dragEnter(el, { dataTransfer, ...opts });
    const over = createEvent.dragOver(el, { dataTransfer, ...opts });
    fireEvent(el, over);
    accepted = over.defaultPrevented;
    fireEvent.drop(el, { dataTransfer, ...opts });
  });
  await flush();
  return accepted;
}

describe('资源管理器 · 只在树列表区域接收拖放', () => {
  it('树内拖文件到标题栏:dragover 不接收,放下不弹「移到根目录」确认', async () => {
    const { container } = await mount();
    startInternalDrag(container);
    expect(await dragAndDrop(header(container), internalDT())).toBe(false);
    expect(dialog()).toBeNull();
  });

  it('树内拖文件到查找框:dragover 不接收,放下不弹确认', async () => {
    const { container } = await mount();
    const input = await openFind(container);
    startInternalDrag(container);
    expect(await dragAndDrop(input, internalDT())).toBe(false);
    expect(dialog()).toBeNull();
  });

  it('树内按 Ctrl 拖文件到标题栏:不复制到根目录', async () => {
    const { container } = await mount();
    startInternalDrag(container, { ctrlKey: true });
    expect(await dragAndDrop(header(container), internalDT(), { ctrlKey: true })).toBe(false);
    expect(h.copy).not.toHaveBeenCalled();
  });

  it('树内拖文件到树内空白处:仍弹「移到根目录」确认', async () => {
    const { container } = await mount();
    startInternalDrag(container);
    expect(await dragAndDrop(blank(container), internalDT())).toBe(true);
    expect(dialog()?.textContent).toContain('a.ts');
  });

  it('Finder 拖到标题栏:不显示上传覆盖层、不导入,drop 冒泡到窗口级处理', async () => {
    const { container } = await mount();
    const seen = vi.fn();
    window.addEventListener('drop', seen);
    try {
      const el = header(container);
      const dt = finderDT();
      let over: Event | undefined;
      act(() => {
        fireEvent.dragEnter(el, { dataTransfer: dt });
        over = createEvent.dragOver(el, { dataTransfer: dt });
        fireEvent(el, over);
      });
      expect(over!.defaultPrevented).toBe(false);
      expect(overlay(container)).toBeNull();
      await act(async () => {
        fireEvent.drop(el, { dataTransfer: dt });
      });
      await flush();
      expect(h.dropInto).not.toHaveBeenCalled();
      expect(seen).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('drop', seen);
    }
  });

  it('Finder 拖到树内空白处:显示上传覆盖层并导入到根', async () => {
    const { container } = await mount();
    const el = blank(container);
    const dt = finderDT();
    act(() => {
      fireEvent.dragEnter(el, { dataTransfer: dt });
      fireEvent.dragOver(el, { dataTransfer: dt });
    });
    expect(overlay(container)).not.toBeNull();
    await act(async () => {
      fireEvent.drop(el, { dataTransfer: dt });
    });
    await flush();
    expect(h.dropInto).toHaveBeenCalledTimes(1);
    expect(h.dropInto.mock.calls[0]![1]).toBe('/work');
  });
});
