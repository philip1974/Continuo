// @vitest-environment jsdom
// BDD: workspace-search / 资源管理器一次移动(粘贴剪切 / 拖动)几千个选中项时,搜索结果里有几千个文件 → 每个移动项逐个发路径移动通知,
// 搜索结果的清理不能每次都把全部结果文件和移走的路径比一遍(4000 项 × 4000 个结果约 3.6 秒,界面冻结);期望近线性完成,
// 不在被移走路径下的结果照留。VSCode SearchView.onFilesChanged 用 FileChangesEvent.contains(按路径前缀树查,O(深度))逐个结果
// 文件判断,不两两比较。(同批量删除:search-results-many-deleted-paths-stay-fast.spec.ts)(边界审计第 350 轮)
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { SearchFileResult } from '../../../electron/shared/workspace-search';
import { cpuMs } from '../_helpers/cpu-time';

const h = vi.hoisted(() => ({
  listener: null as ((e: unknown) => void) | null,
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    search: {
      start: vi.fn(async () => ({ ok: true })),
      cancel: vi.fn(async () => ({ ok: true })),
      onEvent: (cb: (e: unknown) => void) => {
        h.listener = cb;
        return () => {
          h.listener = null;
        };
      },
    },
  },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: vi.fn() } } }));

import { useWorkspaceStore } from '@/stores/workspace.store';
import { useEditorStore } from '@/stores/editor.store';
import { __resetSearchForTest, useSearchStore } from '@/panels/Search/search-store';

const m = { line: 1, column: 1, length: 3, preview: 'foo', previewStart: 0, previewLength: 3 };
const result = (rel: string): SearchFileResult => ({ path: `/w/${rel}`, relPath: rel, matches: [m] });

function searchWith(files: SearchFileResult[]): void {
  useSearchStore.getState().setPattern('foo');
  useSearchStore.getState().searchNow();
  const id = 'search-1'; // __resetSearchForTest 后的首个查询
  h.listener!({ searchId: id, kind: 'files', files });
  h.listener!({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false });
}

beforeEach(() => {
  useWorkspaceStore.setState({ root: '/w' });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});
afterEach(() => {
  __resetSearchForTest();
  useWorkspaceStore.setState({ root: null });
});

describe('一次移动大量路径后的搜索结果', () => {
  it('4000 个结果文件、逐项移动 4000 个路径(其中一半是有结果的文件)→ 结果正确且不卡', () => {
    const n = 4000;
    searchWith(Array.from({ length: n }, (_, i) => result(`src/f${i}.ts`)));
    expect(useSearchStore.getState().files).toHaveLength(n);
    // 一半移的是有结果的文件,另一半是别的目录下没有结果的文件;资源管理器批量移动对每一项调一次 renamePath
    const moved = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? `/w/src/f${i}.ts` : `/w/other/g${i}.ts`));
    const ms = cpuMs(() => {
      for (const p of moved) useEditorStore.getState().renamePath(p, p.replace('/w/', '/w/dest/'));
    });
    const left = useSearchStore.getState().files.map((f) => f.path);
    expect(left).toHaveLength(n / 2);
    expect(left.every((p) => Number(/f(\d+)\.ts$/.exec(p)![1]) % 2 === 1)).toBe(true);
    expect(useSearchStore.getState().resultCount).toBe(n / 2);
    expect(ms).toBeLessThan(800);
  });
});
