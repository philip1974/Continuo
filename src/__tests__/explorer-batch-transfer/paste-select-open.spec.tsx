// @vitest-environment jsdom
// BDD: explorer-batch-transfer / 粘贴后选中并显示第一个粘贴结果;只粘贴了一个文件 → 常驻打开、焦点留在树
//(VSCode fileActions.ts pasteFileHandler:explorerService.select(firstTarget);targets.length === 1 且非目录 →
// openEditor({ pinned: true, preserveFocus: true }))。复制与剪切都如此。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  openFileByPath: vi.fn(
    async (_path: string, _opts?: unknown): Promise<{ ok: true } | { ok: false; code: string; message: string }> => ({
      ok: true,
    }),
  ),
  promptEncoding: vi.fn(),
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
      listDir: vi.fn(async (p: string) => ({
        ok: true,
        data: (h.dirs.get(p) ?? []).map(
          (name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) }),
        ),
      })),
      copy: vi.fn(async (src: string, dest: string) => {
        addEntry(dest);
        if (h.folders.has(src)) h.folders.add(dest);
        return { ok: true, data: undefined };
      }),
      move: vi.fn(async (src: string, dest: string) => {
        removeEntry(src);
        addEntry(dest);
        if (h.folders.delete(src)) h.folders.add(dest);
        const children = h.dirs.get(src);
        if (children !== undefined) {
          h.dirs.set(dest, children);
          h.dirs.delete(src);
        }
        return { ok: true, data: undefined };
      }),
      trash: vi.fn(async (p: string) => {
        removeEntry(p);
        h.dirs.delete(p);
        h.folders.delete(p);
        return { ok: true, data: undefined };
      }),
      // 副本的磁盘内容 = 源的磁盘内容(规则 12a:复制带上未保存修改时按副本路径读盘)
      readFile: vi.fn(async (p: string) => ({ ok: true, data: `disk:${nameOf(p).replace(' copy', '')}` })),
      deletePermanently: vi.fn(),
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
    getVirtualItems: () =>
      Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: h.openFileByPath }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));
vi.mock('@/plugins/editor-encoding/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/plugins/editor-encoding/store')>()),
  promptOpenWithEncoding: h.promptEncoding,
}));

import { notify } from '@/notifications/notify';
import { coApi } from '@/lib/co-api';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`) as HTMLElement | null;

async function pasteOn(p: string): Promise<HTMLElement> {
  const { container } = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(container, p)).not.toBeNull());
  act(() => {
    fireEvent.click(row(container, p)!);
  });
  await waitFor(() => expect(row(container, p)!.getAttribute('tabindex')).toBe('0'));
  // 单击文件行会预览打开它,与粘贴无关
  await new Promise((r) => setTimeout(r, 20));
  h.openFileByPath.mockClear();
  act(() => {
    fireEvent.keyDown(row(container, p)!, { key: 'v', code: 'KeyV', metaKey: true });
  });
  return container;
}

const selectedIds = (container: HTMLElement) =>
  [...container.querySelectorAll('[aria-selected="true"]')].map((el) => el.getAttribute('title'));

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a.txt', 'b.txt', 'dir', 'sub']],
    ['/work/sub', ['inner']],
    ['/work/sub/inner', ['x.txt']],
    ['/work/dir', ['d.txt']],
  ]);
  h.folders = new Set(['/work/sub', '/work/sub/inner', '/work/dir']);
  h.openFileByPath.mockReset();
  h.openFileByPath.mockImplementation(async () => ({ ok: true }));
  h.promptEncoding.mockClear();
  vi.spyOn(notify, 'error').mockClear();
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useEditorStore.setState({ activeTabId: null });
});
afterEach(() => {
  cleanup();
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
});

describe('粘贴单个文件', () => {
  it('复制粘贴 → 选中并聚焦粘贴出的文件,以常驻方式打开(不是预览)', async () => {
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/a.txt'] });
    const container = await pasteOn('/work/b.txt');
    await waitFor(() => expect(row(container, '/work/a copy.txt')).not.toBeNull());
    await waitFor(() => expect(selectedIds(container)).toEqual(['/work/a copy.txt']));
    expect(row(container, '/work/a copy.txt')!.getAttribute('tabindex')).toBe('0');
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledTimes(1));
    expect(h.openFileByPath.mock.calls[0]![0]).toBe('/work/a copy.txt');
    expect(h.openFileByPath.mock.calls[0]![1]).toMatchObject({ preview: false });
  });

  it('剪切粘贴进折叠的深层目录 → 逐级展开父目录,选中移入的文件并打开', async () => {
    useExplorerClipboardStore.setState({ kind: 'cut', paths: ['/work/a.txt'] });
    const container = await pasteOn('/work/sub');
    // 粘贴目标是选中的文件夹 /work/sub:移到 /work/sub/a.txt,sub 被展开
    await waitFor(() => expect(selectedIds(container)).toEqual(['/work/sub/a.txt']));
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledTimes(1));
    expect(h.openFileByPath.mock.calls[0]![0]).toBe('/work/sub/a.txt');
  });
});

describe('粘贴文件夹或多项', () => {
  it('粘贴一个文件夹 → 选中它,不打开', async () => {
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/dir'] });
    const container = await pasteOn('/work/b.txt');
    await waitFor(() => expect(selectedIds(container)).toEqual(['/work/dir copy']));
    await new Promise((r) => setTimeout(r, 20));
    expect(h.openFileByPath).not.toHaveBeenCalled();
  });

  it('粘贴两个文件 → 只选中第一个结果,不打开', async () => {
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/a.txt', '/work/b.txt'] });
    const container = await pasteOn('/work/sub');
    await waitFor(() => expect(selectedIds(container)).toEqual(['/work/sub/a.txt']));
    expect(row(container, '/work/sub/b.txt')).not.toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(h.openFileByPath).not.toHaveBeenCalled();
  });

  // 第 144 轮:剪贴板跨工作区保留,换根后本树没有源项数据 —— 是不是文件夹按粘贴结果本身判断(VSCode findClosest(firstTarget).isDirectory)
  it('从别的工作区复制 / 剪切的文件夹粘贴进来 → 选中它,不当文件打开、不报「打开失败」', async () => {
    h.dirs.set('/other', ['pkg']);
    h.dirs.set('/other/pkg', ['p.txt']);
    h.folders.add('/other/pkg');
    useExplorerClipboardStore.setState({ kind: 'cut', paths: ['/other/pkg'] });
    const container = await pasteOn('/work/b.txt');
    await waitFor(() => expect(selectedIds(container)).toEqual(['/work/pkg']));
    await new Promise((r) => setTimeout(r, 20));
    expect(h.openFileByPath).not.toHaveBeenCalled();
    expect(notify.error).not.toHaveBeenCalled();
  });
});

// 第 230 轮(规则 12a):复制带上源的未保存修改(VSCode COPY 以源脏模型快照建目标模型),源仍脏
describe('复制有未保存修改的文件 / 文件夹', () => {
  beforeEach(() => {
    useEditorStore.setState({
      tabs: [],
      activeTabId: null,
      groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
      activeGroupId: 'editor',
      stickyTabs: new Map(),
      previewTabs: new Map(),
    });
  });
  const st = () => useEditorStore.getState();
  const tabOf = (p: string) => st().tabs.find((t) => t.filePath === p);

  it('单个文件 → 打开副本前已建好含未保存内容的脏 tab;源仍脏', async () => {
    st().openTab(createTab('/work/a.txt', 'disk:a.txt'));
    st().updateContent('/work/a.txt', 'disk:a.txt // UNSAVED');
    let atOpen: unknown;
    h.openFileByPath.mockImplementation(async (p: string) => {
      atOpen = tabOf(p);
      return { ok: true };
    });
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/a.txt'] });
    await pasteOn('/work/b.txt');
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledTimes(1));
    expect(atOpen).toMatchObject({ content: 'disk:a.txt // UNSAVED', originalContent: 'disk:a.txt', dirty: true });
    expect(tabOf('/work/a.txt')).toMatchObject({ content: 'disk:a.txt // UNSAVED', dirty: true });
  });

  it('文件夹 → 其下脏文件的副本以后台脏 tab 建立(不激活),干净的不建', async () => {
    h.dirs.get('/work/dir')!.push('e.txt');
    st().openTab(createTab('/work/dir/d.txt', 'disk:d.txt'));
    st().updateContent('/work/dir/d.txt', 'disk:d.txt // UNSAVED');
    st().openTab(createTab('/work/dir/e.txt', 'disk:e.txt'));
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/dir'] });
    await pasteOn('/work/b.txt');
    await waitFor(() => expect(tabOf('/work/dir copy/d.txt')).toMatchObject({ content: 'disk:d.txt // UNSAVED', dirty: true }));
    expect(tabOf('/work/dir copy/e.txt')).toBeUndefined();
    expect(st().activeTabId).not.toBe('/work/dir copy/d.txt');
  });
});

// 第 144 轮:粘贴后的打开是隐式的(VSCode 打开二进制占位编辑器,无错误)。打不成文本的文件不弹「打开失败」、不弹编码选择器(会抢走树的焦点),
// 只选中;用户主动打开(单击 / 回车)照旧提示。
describe('粘贴单个打不成文本的文件', () => {
  beforeEach(() => {
    h.dirs.get('/work')!.push('bin.dat');
  });

  it.each(['FS_NOT_UTF8', 'FS_UNKNOWN_ENCODING', 'FS_FILE_TOO_LARGE'])(
    '%s → 选中粘贴结果,不弹「打开失败」也不弹编码选择器',
    async (code) => {
      h.openFileByPath.mockImplementation(async (p: string) =>
        p.endsWith('.dat') ? { ok: false, code, message: 'x' } : { ok: true },
      );
      useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/bin.dat'] });
      const container = await pasteOn('/work/b.txt');
      await waitFor(() => expect(selectedIds(container)).toEqual(['/work/bin copy.dat']));
      await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledTimes(1));
      await new Promise((r) => setTimeout(r, 20));
      expect(notify.error).not.toHaveBeenCalled();
      expect(h.promptEncoding).not.toHaveBeenCalled();
    },
  );

  it('其它原因打开失败(如拒绝访问)照常提示', async () => {
    h.openFileByPath.mockImplementation(async (p: string) =>
      p.endsWith('.dat') ? { ok: false, code: 'FS_DENIED', message: 'x' } : { ok: true },
    );
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/bin.dat'] });
    await pasteOn('/work/b.txt');
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1));
  });
});

// 第 144 轮:替换同名文件夹后目标目录列表不变(仍是 lib),树此前只刷新目标目录 → 已展开的 sub/lib 一直显示原子项
//(e2e 里只有 watcher 碰巧报到 sub/lib 才刷新,约 10% 不报)。
describe('剪切替换已展开的同名文件夹', () => {
  const listedCount = (p: string) => vi.mocked(coApi.fs.listDir).mock.calls.filter((c) => c[0] === p).length;
  // 剪切 src 粘贴到 /work/sub 并选「替换」(单击 sub 会把它收起,粘贴后按粘贴结果展开回来,同 e2e)。
  async function cutReplaceInto(container: HTMLElement, src: string): Promise<void> {
    useExplorerClipboardStore.setState({ kind: 'cut', paths: [src] });
    act(() => {
      fireEvent.click(row(container, '/work/sub')!);
    });
    await waitFor(() => expect(row(container, '/work/sub')!.getAttribute('tabindex')).toBe('0'));
    act(() => {
      fireEvent.keyDown(row(container, '/work/sub')!, { key: 'v', code: 'KeyV', metaKey: true });
    });
    const dialog = await screen.findByRole('alertdialog');
    act(() => {
      fireEvent.click(within(dialog).getByRole('button', { name: /^(替换|Replace|바꾸기)$/ }));
    });
  }
  beforeEach(() => {
    h.dirs.get('/work/sub')!.push('lib');
    h.dirs.set('/work/sub/lib', ['old.txt']);
    h.folders.add('/work/sub/lib');
    useExplorerStore.setState({ expandedPaths: new Set(['/work/sub', '/work/sub/lib']) });
  });

  // 第 145 轮:照 VSCode MOVE(被替换的节点换成移入的节点):展开状态跟着移入的项走 —— 移入的文件夹原本折叠 → 替换后折叠,
  // 展开后是移入的内容,不残留原子项。
  it('移入折叠的文件夹 → 替换后折叠,不残留原子项;展开显示移入的内容', async () => {
    h.dirs.get('/work')!.push('lib');
    h.dirs.set('/work/lib', ['new.txt']);
    h.folders.add('/work/lib');
    const { container } = render(<FolderTree root="/work" />);
    await waitFor(() => expect(row(container, '/work/sub/lib/old.txt')).not.toBeNull());
    await cutReplaceInto(container, '/work/lib');
    await waitFor(() => expect(row(container, '/work/sub/lib/old.txt')).toBeNull());
    await waitFor(() => expect(row(container, '/work/sub/lib')).not.toBeNull());
    expect(row(container, '/work/sub/lib')!.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      fireEvent.click(row(container, '/work/sub/lib')!);
    });
    await waitFor(() => expect(row(container, '/work/sub/lib/new.txt')).not.toBeNull());
    expect(row(container, '/work/sub/lib/old.txt')).toBeNull();
  });

  it('移入展开着的文件夹 → 替换后仍展开,显示移入的内容', async () => {
    h.dirs.get('/work')!.push('lib');
    h.dirs.set('/work/lib', ['new.txt']);
    h.folders.add('/work/lib');
    useExplorerStore.setState({ expandedPaths: new Set(['/work/sub', '/work/sub/lib', '/work/lib']) });
    const { container } = render(<FolderTree root="/work" />);
    await waitFor(() => expect(row(container, '/work/lib/new.txt')).not.toBeNull());
    await cutReplaceInto(container, '/work/lib');
    await waitFor(() => expect(row(container, '/work/sub/lib/new.txt')).not.toBeNull());
    expect(row(container, '/work/sub/lib/old.txt')).toBeNull();
  });

  // 第 145 轮(4d7d44e1 引入):用文件替换已展开的同名文件夹 → 不再对已变成文件的路径 listDir(此前读屏播报假的「无法读取 lib:不是目录」)。
  it('用文件替换已展开的同名文件夹 → 不读该路径,不留读取失败', async () => {
    h.dirs.get('/work')!.push('lib');
    const { container } = render(<FolderTree root="/work" />);
    await waitFor(() => expect(row(container, '/work/sub/lib/old.txt')).not.toBeNull());
    const before = listedCount('/work/sub/lib');
    await cutReplaceInto(container, '/work/lib');
    await waitFor(() => expect(row(container, '/work/sub/lib/old.txt')).toBeNull());
    await waitFor(() => expect(row(container, '/work/sub/lib')).not.toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(listedCount('/work/sub/lib')).toBe(before);
    expect(row(container, '/work/sub/lib')!.hasAttribute('aria-expanded')).toBe(false);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('被替换的文件夹已进废纸篓但移动失败 → 不读已不存在的路径', async () => {
    h.dirs.get('/work')!.push('lib');
    h.dirs.set('/work/lib', ['new.txt']);
    h.folders.add('/work/lib');
    vi.mocked(coApi.fs.move).mockResolvedValueOnce({ ok: false, code: 'FS_IO', message: 'x' } as never);
    const { container } = render(<FolderTree root="/work" />);
    await waitFor(() => expect(row(container, '/work/sub/lib/old.txt')).not.toBeNull());
    const before = listedCount('/work/sub/lib');
    await cutReplaceInto(container, '/work/lib');
    await waitFor(() => expect(row(container, '/work/sub/lib')).toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(listedCount('/work/sub/lib')).toBe(before);
  });
});

// 第 145 轮:同一路径换成另一个文件夹(先把 A 移走,再把另一个 A 移进来)→ 显示移入的内容,不残留原 A 的缓存子项
//(VSCode 节点随 MOVE 移动,结果确定;此前只刷新父目录、父目录列表不变,只能靠 watcher)。改名 / 撤销重做移动同走 onPathMoved。
describe('同一路径换成另一个文件夹', () => {
  it('剪切 /work/A 到 sub,再把展开着的 /work/dir/A 剪切到 /work → /work/A 下是移入的内容', async () => {
    h.dirs.get('/work')!.push('A');
    h.dirs.set('/work/A', ['a1.txt']);
    h.dirs.get('/work/dir')!.push('A');
    h.dirs.set('/work/dir/A', ['c1.txt']);
    h.folders.add('/work/A');
    h.folders.add('/work/dir/A');
    useExplorerStore.setState({ expandedPaths: new Set(['/work/A', '/work/dir', '/work/dir/A']) });
    const { container } = render(<FolderTree root="/work" />);
    await waitFor(() => expect(row(container, '/work/A/a1.txt')).not.toBeNull());
    await waitFor(() => expect(row(container, '/work/dir/A/c1.txt')).not.toBeNull());
    // 1) /work/A → /work/sub/A
    useExplorerClipboardStore.setState({ kind: 'cut', paths: ['/work/A'] });
    act(() => {
      fireEvent.click(row(container, '/work/sub')!);
    });
    await waitFor(() => expect(row(container, '/work/sub')!.getAttribute('tabindex')).toBe('0'));
    act(() => {
      fireEvent.keyDown(row(container, '/work/sub')!, { key: 'v', code: 'KeyV', metaKey: true });
    });
    await waitFor(() => expect(row(container, '/work/A')).toBeNull());
    // 2) /work/dir/A → /work/A
    useExplorerClipboardStore.setState({ kind: 'cut', paths: ['/work/dir/A'] });
    act(() => {
      fireEvent.click(row(container, '/work/b.txt')!);
    });
    await waitFor(() => expect(row(container, '/work/b.txt')!.getAttribute('tabindex')).toBe('0'));
    act(() => {
      fireEvent.keyDown(row(container, '/work/b.txt')!, { key: 'v', code: 'KeyV', metaKey: true });
    });
    await waitFor(() => expect(row(container, '/work/A/c1.txt')).not.toBeNull());
    expect(row(container, '/work/A/a1.txt')).toBeNull();
  });
});
