// @vitest-environment jsdom
// BDD: explorer-tree / 新建按 Enter 提交后、创建尚未返回时点到别处,失焦的延后处理(setTimeout 0)还没跑、创建失败的结果就先到了
//   (IPC 回包与失焦同一轮事件循环)→ 646370167 只在延后处理里记「提交在途时失过焦」,此刻还没记上,失败走 Enter 分支留内联错误;
//   随后延后处理看到错误提示 → 按「无效输入失焦即取消」直接收起输入条,既没 toast 也没留错误 —— 创建失败对用户完全无声。
//   期望:同失焦提交失败:输入条消失并 toast 带名字的原因。VSCode:Enter 即关闭行内输入框,失败只弹通知,从不无声失败。(边界审计第 255 轮)(边界审计第 255 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  openFileByPath: null as null | ((p: string) => Promise<{ ok: true }>),
  editorFile: null as null | { openFileByPath: (p: string) => Promise<{ ok: true }> },
}));

const entries: FileEntry[] = [
  { path: '/work/alpha', name: 'alpha', isDirectory: true },
  { path: '/work/beta.ts', name: 'beta.ts', isDirectory: false },
  { path: '/work/bravo.ts', name: 'bravo.ts', isDirectory: false },
  { path: '/work/charlie.ts', name: 'charlie.ts', isDirectory: false },
];
const initialTree = (): Map<string, FileEntry[]> => new Map<string, FileEntry[]>([
  ['/work', entries],
  ['/work/alpha', [{ path: '/work/alpha/inner.ts', name: 'inner.ts', isDirectory: false }]],
]);
const fsTree = initialTree();

/**
 * 假 fs 的新建(同 main createFile / createDir):name 可带中间目录(`a/b/c.ts`),缺的逐级建出;返回 path 与 created
 *(本次新建的最上层项)。成功后写进 fsTree,随后的 listDir 能看到。失败由用例 mockResolvedValueOnce 覆盖。
 */
function createIn(dir: string, name: string, isDirectory: boolean) {
  const segs = name.split('/');
  let cur = dir;
  let created: string | null = null;
  segs.forEach((seg, i) => {
    const path = `${cur}/${seg}`;
    const last = i === segs.length - 1;
    const siblings = fsTree.get(cur) ?? [];
    if (!siblings.some((e) => e.path === path)) {
      const isDir = last ? isDirectory : true;
      fsTree.set(cur, [...siblings, { path, name: seg, isDirectory: isDir }]);
      if (isDir) fsTree.set(path, []);
      created ??= path;
    }
    cur = path;
  });
  return { ok: true, data: { path: cur, created: created ?? cur } };
}

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })),
      move: vi.fn(async (_s: string, d: string) => ({ ok: true, data: d })),
      copy: vi.fn(async (_s: string, d: string) => ({ ok: true, data: d })),
      trash: vi.fn(async () => ({ ok: true, data: undefined })),
      // 成功:把新项写进 fsTree(随后的 listDir 能看到);失败由用例 mockResolvedValueOnce 覆盖
      createFile: vi.fn(async (dir: string, name: string) => createIn(dir, name, false)),
      createDir: vi.fn(async (dir: string, name: string) => createIn(dir, name, true)),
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
  useEditorFile: () => h.editorFile,
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { useEditorStore } from '../../stores/editor.store';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { requestExplorer } from '../../panels/Explorer/explorer-requests';
import { notify } from '@/notifications/notify';

const row = (container: HTMLElement, p: string) =>
  container.querySelector(`[title="${p}"]`) as HTMLElement | null;

let originalPlatform: PropertyDescriptor | undefined;
function setPlatform(p: string): void {
  Object.defineProperty(window.navigator, 'platform', { value: p, configurable: true });
}

async function mount() {
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/beta.ts')).not.toBeNull());
  return r;
}

afterEach(() => {
  cleanup();
  if (originalPlatform) Object.defineProperty(window.navigator, 'platform', originalPlatform);
  else delete (window.navigator as { platform?: string }).platform;
});

const input = () => document.querySelector<HTMLInputElement>('input[placeholder]');

describe('FolderTree · Enter 提交在途时失焦,失焦的延后处理之前创建就失败', () => {
  it('输入条消失并 toast 原因,不无声失败', async () => {
    originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
    setPlatform('MacIntel');
    h.openFileByPath = vi.fn(async () => ({ ok: true as const }));
    h.editorFile = { openFileByPath: h.openFileByPath };
    fsTree.clear();
    for (const [k, v] of initialTree()) fsTree.set(k, v);
    useExplorerStore.setState({ expandedPaths: new Set() });
    useEditorStore.setState({ activeTabId: null });
    const notifyError = vi.spyOn(notify, 'error').mockImplementation(() => '');
    let fail!: () => void;
    vi.mocked(coApi.fs.createFile).mockImplementationOnce(
      () =>
        new Promise((res) => {
          fail = () => res({ ok: false, code: 'FS_EEXIST', message: 'EEXIST: file already exists' } as never);
        }) as never,
    );
    await mount();
    act(() => requestExplorer({ kind: 'create', type: 'file' }));
    const el = await waitFor(() => {
      expect(input()).not.toBeNull();
      return input()!;
    });
    await waitFor(() => expect(document.activeElement).toBe(el));
    act(() => {
      fireEvent.change(el, { target: { value: 'ghost.ts' } });
    });
    act(() => {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(coApi.fs.createFile).toHaveBeenCalledWith('/work', 'ghost.ts'));
    const other = document.body.appendChild(document.createElement('button'));
    // 失焦后、它的延后处理(setTimeout 0)跑之前,创建失败的结果先到并渲染
    act(() => other.focus());
    await act(async () => {
      fail();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(document.activeElement).toBe(other);
    await waitFor(() => expect(notifyError).toHaveBeenCalled());
    expect(notifyError.mock.calls[0]![0]).toBe('无法创建文件「ghost.ts」：已存在');
    expect(input()).toBeNull();
    other.remove();
    notifyError.mockRestore();
  });
});
