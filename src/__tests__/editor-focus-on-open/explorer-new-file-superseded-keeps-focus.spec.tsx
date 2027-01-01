// @vitest-environment jsdom
// BDD: editor-focus-on-open / 资源管理器新建 new.ts,新文件读盘期间用户单击了 beta.ts(更晚的用户选择;单击预览焦点留在树里)→ new.ts 只在后台加入,
// 焦点也不该被抢进 beta.ts 的编辑器(VSCode 被更晚的打开取代的 operation 不再聚焦;同第 231 轮 Enter / Quick Open 的修复)。
// 此前 submitCreate 不传 onSuperseded,打开成功后无条件 focusIntent.focus(),聚焦的是此刻的活动 tab(beta.ts)。(边界审计第 232 轮)
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '@/lib/fs/types';
import { useExplorerStore } from '@/stores/explorer.store';

const m = vi.hoisted(() => ({
  reads: [] as { path: string; release: () => void }[],
  tree: new Map<string, FileEntry[]>(),
}));
vi.mock('@/panels/Editor/editor-file-deps', () => ({
  editorFileDeps: {
    fs: {
      readFile: (p: string) =>
        new Promise((r) => {
          m.reads.push({ path: p, release: () => r({ ok: true, data: '' }) });
        }),
    },
  },
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: m.tree.get(p) ?? [] })),
      createFile: vi.fn(async (dir: string, name: string) => {
        const path = `${dir}/${name}`;
        m.tree.set(dir, [...(m.tree.get(dir) ?? []), { path, name, isDirectory: false }]);
        return { ok: true, data: { path, created: path } };
      }),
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

const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`) as HTMLElement | null;
const st = () => useEditorStore.getState();

beforeEach(() => {
  m.reads.length = 0;
  m.tree.clear();
  m.tree.set('/work', [
    { path: '/work/alpha', name: 'alpha', isDirectory: true },
    { path: '/work/beta.ts', name: 'beta.ts', isDirectory: false },
  ]);
  m.tree.set('/work/alpha', []);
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

describe('资源管理器新建文件读盘期间被更晚的单击预览超越', () => {
  it('new.ts 后台加入;不聚焦 beta.ts 的编辑器', async () => {
    const focusBeta = vi.fn();
    const off = registerEditorFocus('/work/beta.ts', focusBeta, 'editor');
    try {
      const r = render(<FolderTree root="/work" />);
      await waitFor(() => expect(row(r.container, '/work/beta.ts')).not.toBeNull());
      act(() => {
        fireEvent.contextMenu(row(r.container, '/work/alpha')!);
      });
      const item = await r.findByText(/^(新建文件|New File)…$/);
      act(() => {
        fireEvent.click(item);
      });
      const input = await waitFor(() => {
        const el = document.querySelector<HTMLInputElement>('input[placeholder]');
        expect(el).not.toBeNull();
        return el!;
      });
      act(() => {
        fireEvent.change(input, { target: { value: 'new.ts' } });
      });
      act(() => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      });
      await waitFor(() => expect(m.reads.map((x) => x.path)).toEqual(['/work/alpha/new.ts']));
      // 用户单击 beta.ts(预览方式;焦点留在树里)
      act(() => {
        fireEvent.click(row(r.container, '/work/beta.ts')!, { detail: 1 });
      });
      await waitFor(() => expect(m.reads).toHaveLength(2));
      await act(async () => m.reads[1]!.release());
      await waitFor(() => expect(st().activeTabId).toBe('/work/beta.ts'));
      await act(async () => m.reads[0]!.release());
      await waitFor(() => expect(st().tabs.map((t) => t.id)).toContain('/work/alpha/new.ts'));
      await act(async () => {
        await new Promise((x) => setTimeout(x, 100));
      });
      expect(st().activeTabId).toBe('/work/beta.ts');
      expect(focusBeta).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });
});
