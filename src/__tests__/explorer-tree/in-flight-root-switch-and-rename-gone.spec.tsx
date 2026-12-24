// @vitest-environment jsdom
// BDD: explorer-tree / 在途操作(粘贴、新建)期间换文件夹 → 不在新工作区打开旧根的文件;重命名框开着时条目被外部删除 → 结束重命名态
//(边界审计第 124 轮)。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;
const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  cb: null as null | ((p: string, files?: readonly string[], changeOnly?: boolean) => void),
  copyGate: null as null | Promise<void>,
  createGate: null as null | Promise<void>,
  renameGate: null as null | Promise<void>,
  notifyError: vi.fn(),
  showHidden: null as null | boolean,
  failAlways: new Map<string, string>(),
}));

const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
function addEntry(p: string) {
  const list = h.dirs.get(parentOf(p)) ?? [];
  if (!list.includes(nameOf(p))) list.push(nameOf(p));
  h.dirs.set(parentOf(p), list);
}
function removeEntry(p: string) {
  h.dirs.set(parentOf(p), (h.dirs.get(parentOf(p)) ?? []).filter((n) => n !== nameOf(p)));
}

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        const failCode = h.failAlways.get(p);
        if (failCode !== undefined) return { ok: false, code: failCode, message: failCode };
        const names = h.dirs.get(p);
        if (names === undefined) return { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
        return {
          ok: true,
          data: names.map((name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) })),
        };
      }),
      copy: vi.fn(async (_src: string, dest: string) => {
        if (h.copyGate) await h.copyGate;
        addEntry(dest);
        return { ok: true, data: undefined };
      }),
      move: vi.fn(),
      trash: vi.fn(async (p: string) => {
        removeEntry(p);
        return { ok: true, data: undefined };
      }),
      rename: vi.fn(async (p: string, n: string) => {
        if (h.renameGate) await h.renameGate;
        if (!(h.dirs.get(parentOf(p)) ?? []).includes(nameOf(p))) return { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
        removeEntry(p);
        addEntry(`${parentOf(p)}/${n}`);
        return { ok: true, data: `${parentOf(p)}/${n}` };
      }),
      createFile: vi.fn(async (dir: string, name: string) => {
        if (h.createGate) await h.createGate;
        addEntry(`${dir}/${name}`);
        return { ok: true, data: { path: `${dir}/${name}`, created: `${dir}/${name}` } };
      }),
      createDir: vi.fn(),
      readFile: vi.fn(async (p: string) => ({ ok: true, data: `disk:${nameOf(p)}` })),
      deletePermanently: vi.fn(),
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
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (key: string, fallback: unknown) => 
    key === 'explorer.confirmDelete' ? false : key === 'explorer.showHiddenFiles' && h.showHidden !== null ? h.showHidden : fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('@/notifications/notify', () => ({ notify: { error: h.notifyError, info: vi.fn(), warn: vi.fn(), success: vi.fn() } }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';
import { requestExplorer } from '../../panels/Explorer/explorer-requests';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`) as HTMLElement | null;
const settle = (ms = 300) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const tabPaths = () => useEditorStore.getState().tabs.map((t) => t.filePath);
function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((r) => (open = r));
  return { promise, open };
}
function key(el: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyDown(el, init);
  });
  act(() => {
    fireEvent.keyUp(el, init);
  });
}

beforeEach(() => {
  h.showHidden = null;
  h.failAlways = new Map();
  h.dirs = new Map([
    ['/work', ['a.txt', 'b.txt', 'c.txt']],
    ['/other', ['o.txt']],
  ]);
  h.folders = new Set();
  h.cb = null;
  h.copyGate = h.createGate = h.renameGate = null;
  h.notifyError.mockClear();
  vi.mocked(coApi.fs.rename).mockClear();
  vi.mocked(coApi.fs.trash).mockClear();
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useEditorStore.setState({ tabs: [], activeTabId: null });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => {
  cleanup();
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
});

async function mountClicked(p: string) {
  const r = render(<FolderTree key="/work" root="/work" />);
  await waitFor(() => expect(row(r.container, p)).not.toBeNull());
  act(() => {
    fireEvent.click(row(r.container, p)!);
  });
  await waitFor(() => expect(row(r.container, p)!.getAttribute('tabindex')).toBe('0'));
  await settle(50);
  return r;
}
function switchRoot(r: ReturnType<typeof render>) {
  act(() => {
    useWorkspaceStore.getState().setRoot('/other');
    r.rerender(<FolderTree key="/other" root="/other" />);
  });
}

describe('粘贴在途时换文件夹', () => {
  it('复制粘贴单文件,copy 在途 → 换到 /other → copy 完成:新根下不应打开旧根的粘贴结果', async () => {
    const r = await mountClicked('/work/b.txt');
    useEditorStore.setState({ tabs: [], activeTabId: null });
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/a.txt'] });
    const g = gate();
    h.copyGate = g.promise;
    act(() => {
      fireEvent.keyDown(row(r.container, '/work/b.txt')!, { key: 'v', code: 'KeyV', metaKey: true });
    });
    await waitFor(() => expect(coApi.fs.copy).toHaveBeenCalled());
    switchRoot(r);
    await settle(50);
    expect(tabPaths()).toEqual([]);
    g.open();
    await settle(200);
    expect(tabPaths()).toEqual([]);
  });
});

describe('新建文件在途时换文件夹', () => {
  it('createFile 在途 → 换根 → 完成:新根下不应打开旧根的新文件', async () => {
    const r = await mountClicked('/work/b.txt');
    useEditorStore.setState({ tabs: [], activeTabId: null });
    act(() => requestExplorer({ kind: 'create', type: 'file' }));
    const input = await waitFor(() => {
      const el = document.querySelector<HTMLInputElement>('input[placeholder]');
      expect(el).not.toBeNull();
      return el!;
    });
    const g = gate();
    h.createGate = g.promise;
    act(() => {
      fireEvent.change(input, { target: { value: 'new.ts' } });
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(coApi.fs.createFile).toHaveBeenCalled());
    switchRoot(r);
    await settle(50);
    g.open();
    await settle(200);
    expect(tabPaths()).toEqual([]);
  });
});

describe('重命名输入框开着时条目被外部删除', () => {
  it('输入框随行消失后,树的键盘操作应恢复(不卡在重命名态);同名文件重新出现不应带着重命名框', async () => {
    const r = await mountClicked('/work/b.txt');
    await waitFor(() => expect(h.cb).not.toBeNull());
    key(row(r.container, '/work/b.txt')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => {
      const el = r.container.querySelector('input');
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => {
      fireEvent.change(input, { target: { value: 'renamed.txt' } });
    });
    // 外部删除 b.txt
    removeEntry('/work/b.txt');
    act(() => h.cb!('/work'));
    await settle(400);
    expect(row(r.container, '/work/b.txt')).toBeNull();
    expect(r.container.querySelector('input')).toBeNull();
    // 键盘:点 c.txt 后按 Delete(confirmDelete=false → 直接 trash)
    act(() => {
      fireEvent.click(row(r.container, '/work/c.txt')!);
    });
    await settle(50);
    key(row(r.container, '/work/c.txt')!, { key: 'Delete', code: 'Delete' });
    await settle(100);
    const trashCalls = vi.mocked(coApi.fs.trash).mock.calls.map((c) => c[0]);
    // 同名文件外部重新出现
    addEntry('/work/b.txt');
    act(() => h.cb!('/work'));
    await settle(400);
    const inp = r.container.querySelector('input');
    expect(trashCalls).toEqual(['/work/c.txt']);
    expect(inp).toBeNull();
  });
});

describe('重命名态不转移到之后同路径的新文件', () => {
  it('同名文件重新出现 → 没有重命名框,不会把新文件改名', async () => {
    const r = await mountClicked('/work/b.txt');
    await waitFor(() => expect(h.cb).not.toBeNull());
    key(row(r.container, '/work/b.txt')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => {
      const el = r.container.querySelector('input');
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => {
      fireEvent.change(input, { target: { value: 'renamed.txt' } });
    });
    removeEntry('/work/b.txt');
    act(() => h.cb!('/work'));
    await settle(400);
    addEntry('/work/b.txt');
    act(() => h.cb!('/work'));
    await settle(400);
    expect(row(r.container, '/work/b.txt')).not.toBeNull();
    expect(r.container.querySelector('input')).toBeNull();
    expect(vi.mocked(coApi.fs.rename).mock.calls).toEqual([]);
  });
});

describe('重命名框开着时祖先被折叠(不移动焦点的方式)', () => {
  it('全部折叠 → 结束重命名态:按键恢复,重新展开不带旧输入的框(第 125 轮复审)', async () => {
    h.dirs.set('/work', ['a.txt', 'c.txt', 'sub']);
    h.dirs.set('/work/sub', ['d.txt']);
    h.folders.add('/work/sub');
    useExplorerStore.setState({ expandedPaths: new Set(['/work/sub']) });
    const r = await mountClicked('/work/sub/d.txt');
    key(row(r.container, '/work/sub/d.txt')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => {
      const el = r.container.querySelector('input');
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => {
      fireEvent.change(input, { target: { value: 'deep.txt' } });
    });
    act(() => requestExplorer({ kind: 'collapseAll' }));
    await settle(200);
    expect(r.container.querySelector('input')).toBeNull();
    act(() => {
      fireEvent.click(row(r.container, '/work/c.txt')!);
    });
    await settle(50);
    key(row(r.container, '/work/c.txt')!, { key: 'Delete', code: 'Delete' });
    await settle(100);
    expect(vi.mocked(coApi.fs.trash).mock.calls.map((c) => c[0])).toEqual(['/work/c.txt']);
    expect(coApi.fs.rename).not.toHaveBeenCalled();
  });
});

describe('剪贴板里的源被外部删除', () => {
  it('剪切两项后其中一项被外部删除 → 剪除它,粘贴移走剩下的那项(边界审计第 125 轮)', async () => {
    h.dirs.set('/work', ['a.txt', 'b.txt', 'c.txt', 'sub']);
    h.dirs.set('/work/sub', []);
    h.folders.add('/work/sub');
    vi.mocked(coApi.fs.move).mockReset();
    vi.mocked(coApi.fs.move).mockImplementation((async (src: string, destDir: string) => {
      if (!(h.dirs.get(parentOf(src)) ?? []).includes(nameOf(src))) return { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
      removeEntry(src);
      addEntry(`${destDir}/${nameOf(src)}`);
      return { ok: true, data: `${destDir}/${nameOf(src)}` };
    }) as never);
    const r = await mountClicked('/work/a.txt');
    await waitFor(() => expect(h.cb).not.toBeNull());
    act(() => {
      fireEvent.click(row(r.container, '/work/c.txt')!, { metaKey: true });
    });
    await settle(50);
    key(row(r.container, '/work/c.txt')!, { key: 'x', code: 'KeyX', metaKey: true });
    await settle(50);
    expect([...useExplorerClipboardStore.getState().paths].sort()).toEqual(['/work/a.txt', '/work/c.txt']);
    removeEntry('/work/a.txt');
    act(() => h.cb!('/work'));
    await settle(400);
    expect([...useExplorerClipboardStore.getState().paths]).toEqual(['/work/c.txt']);
    act(() => {
      fireEvent.click(row(r.container, '/work/sub')!);
    });
    await settle(50);
    key(row(r.container, '/work/sub')!, { key: 'v', code: 'KeyV', metaKey: true });
    await settle(300);
    expect(vi.mocked(coApi.fs.move).mock.calls.map((c) => c[0])).toEqual(['/work/c.txt']);
    expect(h.notifyError).not.toHaveBeenCalled();
  });

  it('剪切的文件被外部删除后同名文件再出现 → 不带剪切态,粘贴不会把新文件移走', async () => {
    h.dirs.set('/work', ['a.txt', 'b.txt', 'c.txt']);
    const r = await mountClicked('/work/b.txt');
    await waitFor(() => expect(h.cb).not.toBeNull());
    key(row(r.container, '/work/b.txt')!, { key: 'x', code: 'KeyX', metaKey: true });
    await settle(50);
    expect(useExplorerClipboardStore.getState().kind).toBe('cut');
    removeEntry('/work/b.txt');
    act(() => h.cb!('/work'));
    await settle(400);
    addEntry('/work/b.txt');
    act(() => h.cb!('/work'));
    await settle(400);
    expect(useExplorerClipboardStore.getState()).toMatchObject({ kind: null, paths: [] });
  });

  it('树里本来就不列的源不算消失:换到上级文件夹后 node_modules 下的源、关掉「显示隐藏文件」后的点文件都保留(第 126 轮复审)', async () => {
    h.dirs = new Map([
      ['/proj', ['src']], // 主进程 listDir 默认排除 node_modules
      ['/proj/node_modules/pkg', ['index.d.ts']],
    ]);
    useWorkspaceStore.setState({ root: '/proj/node_modules/pkg' });
    const r = render(<FolderTree key="/proj/node_modules/pkg" root="/proj/node_modules/pkg" />);
    const p = '/proj/node_modules/pkg/index.d.ts';
    await waitFor(() => expect(row(r.container, p)).not.toBeNull());
    act(() => {
      fireEvent.click(row(r.container, p)!);
    });
    await settle(50);
    key(row(r.container, p)!, { key: 'c', code: 'KeyC', metaKey: true });
    await settle(50);
    act(() => {
      useWorkspaceStore.getState().setRoot('/proj');
      r.rerender(<FolderTree key="/proj" root="/proj" />);
    });
    await waitFor(() => expect(row(r.container, '/proj/src')).not.toBeNull());
    await settle(300);
    expect([...useExplorerClipboardStore.getState().paths]).toEqual([p]);
  });

  it('复制点文件后关掉「显示隐藏文件」→ 剪贴板保留', async () => {
    h.showHidden = true;
    h.dirs.set('/work', ['.env', 'a.txt']);
    const r = await mountClicked('/work/.env');
    key(row(r.container, '/work/.env')!, { key: 'c', code: 'KeyC', metaKey: true });
    await settle(50);
    h.showHidden = false;
    act(() => {
      r.rerender(<FolderTree key="/work" root="/work" />);
    });
    await settle(400);
    expect(row(r.container, '/work/.env')).toBeNull();
    expect(useExplorerClipboardStore.getState()).toMatchObject({ kind: 'copy', paths: ['/work/.env'] });
    // 再开启:列表要等刷新才含隐藏项,中间那一帧不能把它当成消失(第 127 轮复审)
    h.showHidden = true;
    act(() => {
      r.rerender(<FolderTree key="/work" root="/work" />);
    });
    await settle(400);
    expect(row(r.container, '/work/.env')).not.toBeNull();
    expect(useExplorerClipboardStore.getState()).toMatchObject({ kind: 'copy', paths: ['/work/.env'] });
  });

  it('目录读取失败不算消失:根 / 子目录列不出来时剪贴板保留,恢复后仍可粘贴(第 128 轮复审)', async () => {
    h.dirs.set('/work', ['a.txt', 'sub']);
    h.dirs.set('/work/sub', ['d.txt']);
    h.folders.add('/work/sub');
    useExplorerStore.setState({ expandedPaths: new Set(['/work/sub']) });
    const r = await mountClicked('/work/sub/d.txt');
    await waitFor(() => expect(h.cb).not.toBeNull());
    act(() => {
      fireEvent.click(row(r.container, '/work/a.txt')!, { metaKey: true });
    });
    await settle(50);
    key(row(r.container, '/work/a.txt')!, { key: 'c', code: 'KeyC', metaKey: true });
    await settle(50);
    const both = ['/work/a.txt', '/work/sub/d.txt'];
    expect([...useExplorerClipboardStore.getState().paths].sort()).toEqual(both);
    h.failAlways.set('/work/sub', 'FS_PERMISSION_DENIED');
    act(() => h.cb!('/work/sub'));
    await settle(500);
    expect([...useExplorerClipboardStore.getState().paths].sort()).toEqual(both);
    h.failAlways.set('/work', 'FS_IO');
    act(() => h.cb!('/work'));
    await settle(500);
    expect([...useExplorerClipboardStore.getState().paths].sort()).toEqual(both);
    // 恢复后:真被删的照样剪除
    h.failAlways.clear();
    removeEntry('/work/a.txt');
    act(() => h.cb!('/work'));
    await settle(500);
    expect([...useExplorerClipboardStore.getState().paths]).toEqual(['/work/sub/d.txt']);
  });

  it('目录被外部删除(读它得到「找不到」)不算读取失败:其下的剪贴板项照样剪除;失败期间删光、恢复为空也当场剪除(第 129 轮复审)', async () => {
    h.dirs.set('/work', ['a.txt', 'sub', 'sub2']);
    h.dirs.set('/work/sub', ['d.txt']);
    h.dirs.set('/work/sub2', ['e.txt']);
    h.folders.add('/work/sub');
    h.folders.add('/work/sub2');
    useExplorerStore.setState({ expandedPaths: new Set(['/work/sub', '/work/sub2']) });
    const r = await mountClicked('/work/sub/d.txt');
    await waitFor(() => expect(h.cb).not.toBeNull());
    await waitFor(() => expect(row(r.container, '/work/sub2/e.txt')).not.toBeNull());
    act(() => useExplorerClipboardStore.getState().set('cut', ['/work/sub/d.txt', '/work/sub2/e.txt', '/work/a.txt']));
    // sub 整个被外部删除,经 Header 刷新发现
    removeEntry('/work/sub');
    h.dirs.delete('/work/sub');
    act(() => void requestExplorer({ kind: 'refresh' }));
    await settle(700);
    expect(row(r.container, '/work/sub')).toBeNull();
    expect([...useExplorerClipboardStore.getState().paths]).toEqual(['/work/sub2/e.txt', '/work/a.txt']);
    // sub2 读取失败期间其下文件被删光;故障消失后经 watcher 读回空列表(与失败时的空列表相同)
    h.failAlways.set('/work/sub2', 'FS_IO');
    act(() => h.cb!('/work/sub2'));
    await settle(500);
    expect([...useExplorerClipboardStore.getState().paths]).toEqual(['/work/sub2/e.txt', '/work/a.txt']);
    h.dirs.set('/work/sub2', []);
    h.failAlways.clear();
    act(() => h.cb!('/work/sub2'));
    await settle(600);
    expect([...useExplorerClipboardStore.getState().paths]).toEqual(['/work/a.txt']);
  });
});
