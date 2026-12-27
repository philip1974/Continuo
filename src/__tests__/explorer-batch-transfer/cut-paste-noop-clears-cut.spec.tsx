// @vitest-environment jsdom
// BDD: explorer-batch-transfer / 剪切后粘贴回源所在目录(整批或其中几项是 no-op)→ 剪切状态照样结束:剪贴板清空、源行不再灰显,
// 之后在别处再按 ⌘V 不会把它移走。VSCode fileActions.ts pasteFileHandler 的 finally:pasteShouldMove → setToCopy([], false)
//(「Cut is done. Make sure to clear cut state.」),粘贴回原处同样清除。现状:no-op 项不调 onMoved,剪贴板一直留着 cut + 源路径。(边界审计第 236 轮)
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
}));

const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({
        ok: true,
        data: (h.dirs.get(p) ?? []).map(
          (name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) }),
        ),
      })),
      copy: vi.fn(async () => ({ ok: true, data: undefined })),
      move: vi.fn(async (src: string, dest: string) => {
        h.dirs.set(parentOf(src), (h.dirs.get(parentOf(src)) ?? []).filter((n) => n !== nameOf(src)));
        h.dirs.set(parentOf(dest), [...(h.dirs.get(parentOf(dest)) ?? []), nameOf(dest)]);
        return { ok: true, data: undefined };
      }),
      trash: vi.fn(async () => ({ ok: true, data: undefined })),
      readFile: vi.fn(async () => ({ ok: true, data: '' })),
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
  useEditorFile: () => ({ openFileByPath: vi.fn(async () => ({ ok: true })) }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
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
  act(() => {
    fireEvent.keyDown(row(container, p)!, { key: 'v', code: 'KeyV', metaKey: true });
  });
  return container;
}

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a.txt', 'b.txt', 'sub']],
    ['/work/sub', ['k.txt']],
  ]);
  h.folders = new Set(['/work/sub']);
  vi.mocked(coApi.fs.move).mockClear();
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set(['/work/sub']) });
});
afterEach(() => {
  cleanup();
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
});

describe('剪切后粘贴回原目录', () => {
  it('整批 no-op:不移动,剪切状态清除、源行不再灰显', async () => {
    useExplorerClipboardStore.setState({ kind: 'cut', paths: ['/work/a.txt'] });
    const container = await pasteOn('/work/b.txt');
    await waitFor(() => expect(useExplorerClipboardStore.getState().kind).toBeNull());
    expect(useExplorerClipboardStore.getState().paths).toEqual([]);
    expect(row(container, '/work/a.txt')!.className).not.toMatch(/opacity-50/);
    expect(coApi.fs.move).not.toHaveBeenCalled();
  });

  it('一部分 no-op、其余移走:剪切状态整体清除,留在原处的那项不再灰显', async () => {
    useExplorerClipboardStore.setState({ kind: 'cut', paths: ['/work/a.txt', '/work/sub/k.txt'] });
    const container = await pasteOn('/work/b.txt');
    await waitFor(() => expect(row(container, '/work/k.txt')).not.toBeNull());
    await waitFor(() => expect(useExplorerClipboardStore.getState().kind).toBeNull());
    expect(row(container, '/work/a.txt')!.className).not.toMatch(/opacity-50/);
  });
});
