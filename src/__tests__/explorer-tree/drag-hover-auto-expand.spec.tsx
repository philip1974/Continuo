// @vitest-environment jsdom
// BDD: explorer-tree / 拖动悬停文件夹 500ms 自动展开(库的 openOnDropDelay):悬停结束(换行 / 离开 / 拖动结束 / 放下)、
// 悬停的目录被外部删除、换文件夹后不再展开,不把已不存在的路径写进展开集合(边界审计第 132 轮)。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { EXPLORER_DRAG_MIME } from '../../lib/explorer-drag';

type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;
const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  cb: null as null | ((p: string, files?: readonly string[], changeOnly?: boolean) => void),
  listed: [] as string[],
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        h.listed.push(p);
        const names = h.dirs.get(p);
        if (names === undefined) return { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
        return {
          ok: true,
          data: names.map((name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) })),
        };
      }),
      move: vi.fn(async () => ({ ok: true, data: undefined })),
      copy: vi.fn(),
      trash: vi.fn(),
      reveal: vi.fn(),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: DirChangedCb) => {
        h.cb = cb;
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
vi.mock('@/panels/Editor/useEditorFile', () => {
  const editorFile = { openFileByPath: async () => ({ ok: true }) };
  return { useEditorFile: () => editorFile };
});
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`) as HTMLElement | null;
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const expanded = () => [...useExplorerStore.getState().expandedPaths].filter((p) => p !== '/work' && p !== '/other').sort();
const startDT = () => ({ types: [] as string[], setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: 'all', dropEffect: 'none' });
const internalDT = () => ({ types: [EXPLORER_DRAG_MIME, 'text/uri-list', 'text/plain'], items: [], files: [], getData: () => '', dropEffect: 'none' });
const finderDT = () => ({ types: ['Files'], items: [], files: [], getData: () => '', dropEffect: 'none' });

const errors: unknown[] = [];
const onErr = (e: ErrorEvent) => void errors.push(e.error ?? e.message);
const onRej = (e: PromiseRejectionEvent) => void errors.push(e.reason);

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['dirA', 'dirB', 'f0.ts', 'f1.ts']],
    ['/work/dirA', ['inA.ts']],
    ['/work/dirB', ['inB.ts']],
    ['/other', ['odir', 'o.txt']],
    ['/other/odir', []],
  ]);
  h.folders = new Set(['/work/dirA', '/work/dirB', '/other/odir']);
  h.cb = null;
  h.listed = [];
  errors.length = 0;
  window.addEventListener('error', onErr);
  window.addEventListener('unhandledrejection', onRej);
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => {
  cleanup();
  window.removeEventListener('error', onErr);
  window.removeEventListener('unhandledrejection', onRej);
});

async function mount() {
  const r = render(<FolderTree key="/work" root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/f0.ts')).not.toBeNull());
  return r;
}
function startDrag(c: HTMLElement, p: string) {
  const src = row(c, p)!;
  act(() => {
    fireEvent.dragStart(src, { dataTransfer: startDT() });
  });
  return src;
}
function over(el: Element, dataTransfer: object = internalDT()) {
  act(() => {
    fireEvent.dragEnter(el, { dataTransfer });
    fireEvent.dragOver(el, { dataTransfer });
  });
}
function leave(el: Element, relatedTarget: Element | null, dataTransfer: object = internalDT()) {
  act(() => {
    fireEvent.dragLeave(el, { dataTransfer, relatedTarget });
  });
}

describe('悬停自动展开', () => {
  it('a 基线:悬停折叠目录 500ms → 展开', async () => {
    const { container } = await mount();
    startDrag(container, '/work/f0.ts');
    over(row(container, '/work/dirA')!);
    await wait(300);
    const mid = expanded();
    await wait(350);
    expect({ mid, end: expanded(), child: row(container, '/work/dirA/inA.ts') !== null, errors }).toEqual({
      mid: [],
      end: ['/work/dirA'],
      child: true,
      errors: [],
    });
  });

  it('b1 悬停 200ms 后 Esc 取消(dragleave + dragend,Chromium 顺序)→ 不展开', async () => {
    const { container } = await mount();
    const src = startDrag(container, '/work/f0.ts');
    over(row(container, '/work/dirA')!);
    await wait(200);
    leave(row(container, '/work/dirA')!, null);
    act(() => {
      fireEvent.dragEnd(src, { dataTransfer: internalDT() });
    });
    await wait(600);
    expect({ end: expanded(), errors }).toEqual({ end: [], errors: [] });
  });

  it('b2 悬停 200ms 后只有 dragend(没有 dragleave)→ 不应展开', async () => {
    const { container } = await mount();
    const src = startDrag(container, '/work/f0.ts');
    over(row(container, '/work/dirA')!);
    await wait(200);
    act(() => {
      fireEvent.dragEnd(src, { dataTransfer: internalDT() });
    });
    await wait(600);
    expect({ end: expanded(), errors }).toEqual({ end: [], errors: [] });
  });

  it('b3 悬停 200ms 后放到该目录(弹移动确认框)→ 之后不展开', async () => {
    const { container } = await mount();
    startDrag(container, '/work/f0.ts');
    const dir = row(container, '/work/dirA')!;
    over(dir);
    await wait(200);
    await act(async () => {
      fireEvent.drop(dir, { dataTransfer: internalDT() });
    });
    await wait(600);
    expect({ end: expanded(), errors }).toEqual({ end: [], errors: [] });
  });

  it('c 悬停 dirA 200ms 后移到 dirB → dirA 不展开,dirB 500ms 后展开', async () => {
    const { container } = await mount();
    startDrag(container, '/work/f0.ts');
    const a = row(container, '/work/dirA')!;
    const b = row(container, '/work/dirB')!;
    over(a);
    await wait(200);
    over(b);
    leave(a, b);
    await wait(150);
    act(() => {
      fireEvent.dragOver(b, { dataTransfer: internalDT() });
    });
    await wait(230);
    const mid = expanded();
    await wait(400);
    expect({ mid, end: expanded(), errors }).toEqual({ mid: [], end: ['/work/dirB'], errors: [] });
  });

  it('c2 悬停 dirA 200ms 后移到文件行 f1 → dirA 不展开', async () => {
    const { container } = await mount();
    startDrag(container, '/work/f0.ts');
    const a = row(container, '/work/dirA')!;
    const f = row(container, '/work/f1.ts')!;
    over(a);
    await wait(200);
    over(f);
    leave(a, f);
    await wait(600);
    expect({ end: expanded(), errors }).toEqual({ end: [], errors: [] });
  });

  it('c3 悬停 dirA 200ms 后移到树内空白(容器,只有 dragleave)→ dirA 不展开', async () => {
    const { container } = await mount();
    startDrag(container, '/work/f0.ts');
    const a = row(container, '/work/dirA')!;
    const tree = container.querySelector('[role="tree"]')!;
    over(a);
    await wait(200);
    leave(a, tree);
    act(() => {
      fireEvent.dragOver(tree, { dataTransfer: internalDT() });
    });
    await wait(600);
    expect({ end: expanded(), errors }).toEqual({ end: [], errors: [] });
  });

  it('d 悬停期间目录被外部删除(行消失,之后无行级 dragover)→ 不抛、不把已删路径写进展开集合', async () => {
    const { container } = await mount();
    startDrag(container, '/work/f0.ts');
    const b = row(container, '/work/dirB')!;
    over(b);
    await wait(150);
    h.dirs.set('/work', ['dirA', 'f0.ts', 'f1.ts']);
    h.dirs.delete('/work/dirB');
    h.folders.delete('/work/dirB');
    act(() => h.cb?.('/work'));
    await waitFor(() => expect(row(container, '/work/dirB')).toBeNull(), { timeout: 300 });
    const goneAt = b.isConnected;
    await wait(700);
    expect({ goneAt, end: expanded(), listedGone: h.listed.filter((p) => p === '/work/dirB').length, errors }).toEqual({
      goneAt: false,
      end: [],
      listedGone: 0,
      errors: [],
    });
  });

  it('e 悬停期间换文件夹(key=root 卸载)→ 不抛、不动展开集合', async () => {
    const r = await mount();
    startDrag(r.container, '/work/f0.ts');
    over(row(r.container, '/work/dirA')!);
    await wait(200);
    act(() => {
      useWorkspaceStore.getState().setRoot('/other');
      r.rerender(<FolderTree key="/other" root="/other" />);
    });
    await waitFor(() => expect(row(r.container, '/other/o.txt')).not.toBeNull());
    const before = expanded();
    h.listed = [];
    await wait(600);
    expect({ before, end: expanded(), listed: h.listed, errors }).toEqual({ before: [], end: [], listed: [], errors: [] });
  });

  it('e2 同 e 但不经 workspace store(只换 key)→ 不动展开集合', async () => {
    const r = await mount();
    startDrag(r.container, '/work/f0.ts');
    over(row(r.container, '/work/dirA')!);
    await wait(200);
    act(() => {
      r.rerender(<FolderTree key="/other" root="/other" />);
    });
    await waitFor(() => expect(row(r.container, '/other/o.txt')).not.toBeNull());
    await wait(600);
    expect({ end: expanded(), raw: [...useExplorerStore.getState().expandedPaths], errors }).toEqual({ end: [], raw: [], errors: [] });
  });

  it('d2 d 之后:再来一次目录变更事件是否补剪;同名目录重新出现时是否显示为展开', async () => {
    const { container } = await mount();
    startDrag(container, '/work/f0.ts');
    const b = row(container, '/work/dirB')!;
    over(b);
    await wait(150);
    h.dirs.set('/work', ['dirA', 'f0.ts', 'f1.ts']);
    h.dirs.delete('/work/dirB');
    h.folders.delete('/work/dirB');
    act(() => h.cb?.('/work'));
    await waitFor(() => expect(row(container, '/work/dirB')).toBeNull(), { timeout: 300 });
    await wait(700);
    const afterTimer = expanded();
    act(() => {
      fireEvent.dragEnd(row(container, '/work/f0.ts')!, { dataTransfer: internalDT() });
    });
    // 无关的又一次刷新
    h.dirs.set('/work', ['dirA', 'f0.ts', 'f1.ts', 'f2.ts']);
    act(() => h.cb?.('/work'));
    await wait(300);
    const afterRefresh = expanded();
    // 同名目录重新出现
    h.dirs.set('/work', ['dirA', 'dirB', 'f0.ts', 'f1.ts', 'f2.ts']);
    h.dirs.set('/work/dirB', ['newB.ts']);
    h.folders.add('/work/dirB');
    act(() => h.cb?.('/work'));
    await waitFor(() => expect(row(container, '/work/dirB')).not.toBeNull());
    await wait(300);
    expect({
      afterTimer,
      afterRefresh,
      reappearedExpanded: row(container, '/work/dirB')!.getAttribute('aria-expanded'),
      childShown: row(container, '/work/dirB/newB.ts') !== null,
      errors,
    }).toEqual({ afterTimer: [], afterRefresh: [], reappearedExpanded: 'false', childShown: false, errors: [] });
  });

  it('d3 对照:删除后光标下换成别的行(有新的行级 dragover)→ 不写入', async () => {
    const { container } = await mount();
    startDrag(container, '/work/f0.ts');
    over(row(container, '/work/dirB')!);
    await wait(150);
    h.dirs.set('/work', ['dirA', 'f0.ts', 'f1.ts']);
    h.dirs.delete('/work/dirB');
    h.folders.delete('/work/dirB');
    act(() => h.cb?.('/work'));
    await waitFor(() => expect(row(container, '/work/dirB')).toBeNull(), { timeout: 300 });
    over(row(container, '/work/f1.ts')!);
    await wait(700);
    expect({ end: expanded(), errors }).toEqual({ end: [], errors: [] });
  });

  it('f1 外部文件(Finder)悬停折叠目录 500ms → 同样展开', async () => {
    const { container } = await mount();
    over(row(container, '/work/dirA')!, finderDT());
    await wait(650);
    expect({ end: expanded(), errors }).toEqual({ end: ['/work/dirA'], errors: [] });
  });

  it('f2 外部文件悬停 200ms 后离开窗口(dragleave relatedTarget=null)→ 不展开', async () => {
    const { container } = await mount();
    const a = row(container, '/work/dirA')!;
    over(a, finderDT());
    await wait(200);
    leave(a, null, finderDT());
    await wait(600);
    expect({ end: expanded(), errors }).toEqual({ end: [], errors: [] });
  });

  it('g 拖目录悬停在它自身 / 拖文字悬停目录 → 不展开', async () => {
    const { container } = await mount();
    startDrag(container, '/work/dirA');
    over(row(container, '/work/dirA')!);
    await wait(650);
    const self = expanded();
    act(() => {
      fireEvent.dragEnd(row(container, '/work/dirA')!, { dataTransfer: internalDT() });
    });
    over(row(container, '/work/dirB')!, { types: ['text/plain'], items: [], files: [], getData: () => 'x', dropEffect: 'none' });
    await wait(650);
    expect({ self, end: expanded(), errors }).toEqual({ self: [], end: [], errors: [] });
  });
});
