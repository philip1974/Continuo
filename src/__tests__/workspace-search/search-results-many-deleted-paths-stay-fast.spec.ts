// @vitest-environment jsdom
// BDD: workspace-search / 资源管理器一次删除(或移到废纸篓)几千个选中项时,搜索结果里有几千个文件 → 移除已删除文件的结果不能按
// 「结果文件数 × 删除路径数」两两比较(此前 4000 × 4000 要 3 秒多,界面冻结);期望与删除路径数无关地近线性完成,该删的结果照删、
// 其它照留。VSCode SearchView.onFilesChanged 用 FileChangesEvent.contains(按路径前缀树查,O(深度))逐个结果文件判断,不两两比较。(边界审计第 349 轮)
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

describe('一次删除大量路径后的搜索结果', () => {
  it('4000 个结果文件、一次删除 4000 个路径(其中一半命中结果)→ 结果正确且不卡', () => {
    const n = 4000;
    searchWith(Array.from({ length: n }, (_, i) => result(`src/f${i}.ts`)));
    expect(useSearchStore.getState().files).toHaveLength(n);
    // 一半删的是有结果的文件,另一半是别的目录下没有结果的文件
    const deleted = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? `/w/src/f${i}.ts` : `/w/other/g${i}.ts`));
    const ms = cpuMs(() => useEditorStore.getState().removePaths(deleted));
    const left = useSearchStore.getState().files.map((f) => f.path);
    expect(left).toHaveLength(n / 2);
    expect(left.every((p) => Number(/f(\d+)\.ts$/.exec(p)![1]) % 2 === 1)).toBe(true);
    expect(useSearchStore.getState().resultCount).toBe(n / 2);
    expect(ms).toBeLessThan(800);
  });
});
