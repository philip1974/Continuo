// @vitest-environment jsdom
// BDD: explorer-double-click-open / 资源管理器双击 a.ts(第一下预览打开读盘慢,第二下等第一下的结果再常驻打开),等待期间用户单击了 b.ts(更晚的用户选择,
// 单击预览焦点留在树里)→ 最终活动编辑器是 b.ts,焦点不被拉进 a.ts 的编辑器(VSCode 最后一次选择胜出)。此前第一下读完被超越
//(预览放弃)仍算「打开成功」,第二下随后才开始常驻打开、占下更新的用户激活代际 → a.ts 抢回激活并聚焦,b.ts 的预览也被放弃。(边界审计第 232 轮)
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '@/lib/fs/types';
import { useExplorerStore } from '@/stores/explorer.store';

const m = vi.hoisted(() => ({ reads: [] as { path: string; release: () => void }[] }));
vi.mock('@/panels/Editor/editor-file-deps', () => ({
  editorFileDeps: {
    fs: {
      readFile: (p: string) =>
        new Promise((r) => {
          m.reads.push({ path: p, release: () => r({ ok: true, data: `const x = '${p}';\n` }) });
        }),
    },
  },
}));
const entries: FileEntry[] = [
  { path: '/work/a.ts', name: 'a.ts', isDirectory: false },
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
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('@/__tests__/_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('@/panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { FolderTree } from '@/panels/Explorer/FolderTree';
import { useEditorStore } from '@/stores/editor.store';
import { registerEditorFocus } from '@/panels/Editor/editor-focus-registry';

const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`) as HTMLElement;
const st = () => useEditorStore.getState();

beforeEach(() => {
  m.reads.length = 0;
  useExplorerStore.setState({ expandedPaths: new Set() });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});
afterEach(() => cleanup());

describe('资源管理器 · 双击的第二下等待期间用户单击了别的文件', () => {
  it('最终活动 = 后单击的 b.ts;a.ts 不抢激活、不聚焦', async () => {
    const r = render(<FolderTree root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/a.ts')).not.toBeNull());
    const focusA = vi.fn();
    const offA = registerEditorFocus('/work/a.ts', focusA, 'editor');
    try {
      act(() => {
        fireEvent.click(row(r.container, '/work/a.ts'), { detail: 1 });
        fireEvent.click(row(r.container, '/work/a.ts'), { detail: 2 });
      });
      await waitFor(() => expect(m.reads.map((x) => x.path)).toEqual(['/work/a.ts']));
      act(() => {
        fireEvent.click(row(r.container, '/work/b.ts'), { detail: 1 });
      });
      await waitFor(() => expect(m.reads).toHaveLength(2));
      await act(async () => m.reads[1]!.release());
      await waitFor(() => expect(st().activeTabId).toBe('/work/b.ts'));
      await act(async () => m.reads[0]!.release());
      // 第一下读完后若又发起读盘(第二下常驻打开),同样让它完成
      await act(async () => {
        await new Promise((x) => setTimeout(x, 20));
      });
      for (const rd of m.reads.slice(2)) await act(async () => rd.release());
      await act(async () => {
        await new Promise((x) => setTimeout(x, 100));
      });
      expect(st().activeTabId).toBe('/work/b.ts');
      expect(focusA).not.toHaveBeenCalled();
    } finally {
      offA();
    }
  });
});
