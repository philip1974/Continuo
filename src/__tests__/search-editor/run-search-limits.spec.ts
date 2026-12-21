// @vitest-environment jsdom
// BDD: search-editor —— 搜索编辑器发起搜索的上限处理:单个文件超过每文件上限被截断时提示「结果被截断」;超长查询 / 包含 / 排除同搜索
// 视图截断后照常搜(不被 IPC 校验拒成「请求无效」)。见同目录 README.md。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SEARCH_GLOB_MAX, type SearchQuery } from '../../../electron/shared/workspace-search';
import { MAX_SEARCH_QUERY_LEN } from '@/lib/search-query';

const h = vi.hoisted(() => ({
  start: vi.fn(async (_id: string, _q: unknown) => ({ ok: true, data: undefined as unknown })),
  cancel: vi.fn(async (_id: string) => ({ ok: true })),
  listener: null as ((e: unknown) => void) | null,
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    search: {
      start: h.start,
      cancel: h.cancel,
      onEvent: (cb: (e: unknown) => void) => {
        h.listener = cb;
        return () => {
          h.listener = null;
        };
      },
    },
  },
}));

import { runSearchEditorSearch, searchEditorQuery } from '@/panels/SearchEditor/search-editor-search';
import { defaultSearchConfig } from '@/panels/SearchEditor/search-editor-serialization';

afterEach(() => vi.clearAllMocks());

describe('搜索编辑器的上限', () => {
  it('单个文件被每文件上限截断(truncated)→ limitHit,显示「结果被截断」', async () => {
    const run = runSearchEditorSearch({ ...defaultSearchConfig(), query: 'foo' }, '/w', 'slot');
    await Promise.resolve();
    const id = (h.start.mock.calls[0] as unknown as [string])[0];
    const match = (line: number) => ({ line, column: 1, length: 3, preview: 'foo', previewStart: 0, previewLength: 3 });
    h.listener!({
      searchId: id,
      kind: 'files',
      files: [{ path: '/w/a.txt', relPath: 'a.txt', truncated: true, matches: [match(1), match(2)] }],
    });
    h.listener!({ searchId: id, kind: 'done', limitHit: false });
    expect(await run.done).toMatchObject({ kind: 'done', limitHit: true });
  });

  it('超长查询 / 包含 / 排除截到 IPC 上限', () => {
    const q: SearchQuery = searchEditorQuery({
      ...defaultSearchConfig(),
      query: 'x'.repeat(MAX_SEARCH_QUERY_LEN + 10),
      filesToInclude: 'a'.repeat(SEARCH_GLOB_MAX + 10),
      filesToExclude: 'b'.repeat(SEARCH_GLOB_MAX + 10),
    });
    expect(q.pattern.length).toBe(MAX_SEARCH_QUERY_LEN);
    expect(q.include?.length).toBe(SEARCH_GLOB_MAX);
    expect(q.exclude?.length).toBe(SEARCH_GLOB_MAX);
  });
});
