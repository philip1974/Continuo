// @vitest-environment jsdom
// BDD: workspace-search / 6a 已打开文件编辑后结果随内容更新(VSCode FileMatch.bindModel:model 内容变化 → RunOnceScheduler 250ms 后
// 按结果所属查询重算该文件匹配;变成 0 个匹配从列表移除但仍绑定,改回有匹配时回到原位置;model 关闭前用最后的内容再算一次、
// 不回读磁盘;用户移除的匹配不复活)。第八十四轮审计 B:此前编辑后结果停在旧行列,点击跳错行。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchFileResult } from '../../../electron/shared/workspace-search';

const h = vi.hoisted(() => ({
  listener: null as ((e: unknown) => void) | null,
  openFile: vi.fn(async (..._args: unknown[]) => ({ ok: true })),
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
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: h.openFile } }, openFileInEditor: h.openFile }));

import { useWorkspaceStore } from '@/stores/workspace.store';
import { matchSearchText } from '../../../electron/shared/workspace-search';
import { createTab, useEditorStore } from '@/stores/editor.store';
import {
  __resetSearchForTest,
  dismissSearchResult,
  matchRowKey,
  openSearchMatch,
  SEARCH_LIVE_UPDATE_MS,
  useSearchStore,
} from '@/panels/Search/search-store';

const m = (line: number, column = 1) => ({ line, column, length: 3, preview: 'foo', previewStart: 0, previewLength: 3 });
const disk = (rel: string, ...lines: number[]): SearchFileResult => ({ path: `/w/${rel}`, relPath: rel, matches: lines.map((l) => m(l)) });

function searchWith(files: SearchFileResult[]): void {
  useSearchStore.getState().setPattern('foo');
  useSearchStore.getState().searchNow();
  h.listener!({ searchId: 'search-1', kind: 'files', files });
  h.listener!({ searchId: 'search-1', kind: 'done', limitHit: false, filesLimitHit: false });
}
const open = (rel: string, content: string) =>
  useEditorStore.setState((s) => ({ tabs: [...s.tabs, createTab(`/w/${rel}`, content)] }));
const edit = (rel: string, content: string) => useEditorStore.getState().updateContent(`/w/${rel}`, content);
const lines = (rel: string) =>
  useSearchStore.getState().files.find((f) => f.relPath === rel)?.matches.map((x) => [x.line, x.column]) ?? null;
const rels = () => useSearchStore.getState().files.map((f) => f.relPath);

beforeEach(() => {
  vi.useFakeTimers();
  useWorkspaceStore.setState({ root: '/w' });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});
afterEach(() => {
  __resetSearchForTest();
  vi.useRealTimers();
  vi.clearAllMocks();
  useWorkspaceStore.setState({ root: null });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});

describe('编辑已打开的结果文件 → 结果随内容更新', () => {
  it('结果后打开的文件:编辑后防抖重算(行列、计数),点击跳到新位置', async () => {
    searchWith([disk('a.ts', 2), disk('b.ts', 1)]);
    open('a.ts', 'x\nfoo\n');
    expect(lines('a.ts')).toEqual([[2, 1]]); // 打开本身不重算(VSCode bindModel)
    edit('a.ts', 'new line\nx\n  foo foo\n');
    expect(lines('a.ts')).toEqual([[2, 1]]); // 防抖中
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(lines('a.ts')).toEqual([
      [3, 3],
      [3, 7],
    ]);
    expect(useSearchStore.getState().resultCount).toBe(3);
    const file = useSearchStore.getState().files[0]!;
    await openSearchMatch(file, 1);
    expect(h.openFile).toHaveBeenCalledWith('/w/a.ts', { line: 3, column: 7, length: 3 }, { preview: false }, { clampToDocument: true });
  });

  it('搜索时已打开(内存结果)的文件同样随编辑更新;未出现在结果里的文件编辑后不加入', () => {
    open('a.ts', 'foo\n');
    open('c.ts', 'nothing\n');
    searchWith([disk('b.ts', 1)]);
    expect(rels()).toEqual(['a.ts', 'b.ts']);
    edit('a.ts', '\n\nfoo\n');
    edit('c.ts', 'foo now\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(lines('a.ts')).toEqual([[3, 1]]);
    expect(rels()).toEqual(['a.ts', 'b.ts']);
  });

  it('编辑到 0 个匹配 → 从列表移除(计数、活动行修正);改回有匹配 → 回到原来的位置', () => {
    searchWith([disk('a.ts', 1), disk('b.ts', 1), disk('c.ts', 1)]);
    open('b.ts', 'foo\n');
    useSearchStore.setState({ activeKey: matchRowKey('/w/b.ts', 0) });
    edit('b.ts', 'bar\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(rels()).toEqual(['a.ts', 'c.ts']);
    expect(useSearchStore.getState().resultCount).toBe(2);
    expect(useSearchStore.getState().activeKey).toBeNull();
    edit('b.ts', 'foo again\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(rels()).toEqual(['a.ts', 'b.ts', 'c.ts']);
    expect(lines('b.ts')).toEqual([[1, 1]]);
  });

  // 第 347 轮 B:活动行曾按序号保留,前面多 / 少一个匹配就指向别的匹配(Enter / F4 从错位置继续)。VSCode 结果树按 Match.id
  //(资源 + range + 命中文本)保留焦点 / 选择。
  it('活动匹配前面新增匹配 → 活动行仍是原来那个匹配(序号随之后移)', () => {
    searchWith([disk('a.ts', 2, 4)]);
    open('a.ts', 'x\nfoo\nx\nfoo\n');
    useSearchStore.setState({ activeKey: matchRowKey('/w/a.ts', 1) });
    edit('a.ts', 'foo x\nfoo\nx\nfoo\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(lines('a.ts')).toEqual([
      [1, 1],
      [2, 1],
      [4, 1],
    ]);
    expect(useSearchStore.getState().activeKey).toBe(matchRowKey('/w/a.ts', 2));
  });

  it('活动匹配前面的匹配被删 → 活动行仍是原来那个匹配(序号随之前移)', () => {
    searchWith([disk('a.ts', 2, 4, 6)]);
    open('a.ts', 'x\nfoo\nx\nfoo\nx\nfoo\n');
    useSearchStore.setState({ activeKey: matchRowKey('/w/a.ts', 1) });
    edit('a.ts', 'x\nbar\nx\nfoo\nx\nfoo\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(useSearchStore.getState().activeKey).toBe(matchRowKey('/w/a.ts', 0));
  });

  it('活动匹配本身被删或位置变了 → 没有活动行(VSCode 按 id 找不到即失去选择,不改指向别的匹配);文件行活动不受影响', () => {
    searchWith([disk('a.ts', 1, 2, 3), disk('b.ts', 1)]);
    open('a.ts', 'foo\nfoo\nfoo\n');
    open('b.ts', 'foo\n');
    useSearchStore.setState({ activeKey: matchRowKey('/w/a.ts', 2) });
    edit('a.ts', 'foo\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(useSearchStore.getState().activeKey).toBeNull();
    // 上方插入一行:同一处文本的行号变了(range 不同)→ 同样失去
    useSearchStore.setState({ activeKey: matchRowKey('/w/b.ts', 0) });
    edit('b.ts', '\nfoo\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(useSearchStore.getState().activeKey).toBeNull();
    useSearchStore.setState({ activeKey: '/w/a.ts' });
    edit('a.ts', 'x\nfoo\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(useSearchStore.getState().activeKey).toBe('/w/a.ts');
  });

  it('防抖期间关闭 tab:按关闭前的最后内容重算,不回读磁盘(VSCode onModelWillDispose)', () => {
    searchWith([disk('a.ts', 1)]);
    open('a.ts', 'foo\n');
    edit('a.ts', 'x\nfoo\n');
    useEditorStore.setState({ tabs: [] });
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(lines('a.ts')).toEqual([[2, 1]]);
    // 关闭后不再绑定 model:重新打开前的磁盘变化不影响结果
    open('a.ts', 'foo\n');
    expect(lines('a.ts')).toEqual([[2, 1]]);
  });

  it('用户「移除」的匹配编辑后不复活;移除整个文件后不再随编辑加回', () => {
    searchWith([disk('a.ts', 1, 2), disk('b.ts', 1)]);
    open('a.ts', 'foo\nfoo\n');
    open('b.ts', 'foo\n');
    dismissSearchResult(matchRowKey('/w/a.ts', 1));
    dismissSearchResult('/w/b.ts');
    edit('a.ts', 'foo\nfoo\nfoo\n');
    edit('b.ts', 'foo foo\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(lines('a.ts')).toEqual([
      [1, 1],
      [3, 1],
    ]);
    expect(rels()).toEqual(['a.ts']);
  });

  // 第 91 轮:VSCode getElementToFocusAfterRemoved —— 消除匹配后活动行是下一个匹配(不是下一个文件行),折叠的文件展开
  it('消除匹配后的活动行:同文件下一个匹配 → 后面文件的第一个匹配(折叠的展开)→ 没有则最后一个匹配', () => {
    searchWith([disk('a.ts', 1, 2), disk('b.ts', 1, 2), disk('c.ts', 1)]);
    const active = () => useSearchStore.getState().activeKey;
    dismissSearchResult(matchRowKey('/w/a.ts', 0));
    expect(active()).toBe(matchRowKey('/w/a.ts', 0));
    useSearchStore.setState({ collapsed: new Set(['/w/b.ts']) });
    dismissSearchResult(matchRowKey('/w/a.ts', 0));
    expect(active()).toBe(matchRowKey('/w/b.ts', 0));
    expect(useSearchStore.getState().collapsed.has('/w/b.ts')).toBe(false);
    dismissSearchResult(matchRowKey('/w/b.ts', 1));
    expect(active()).toBe(matchRowKey('/w/c.ts', 0));
    dismissSearchResult(matchRowKey('/w/c.ts', 0));
    expect(active()).toBe(matchRowKey('/w/b.ts', 0));
  });

  it('消除文件后的活动行:下一个文件行,没有则最后一个文件行', () => {
    searchWith([disk('a.ts', 1), disk('b.ts', 1), disk('c.ts', 1)]);
    const active = () => useSearchStore.getState().activeKey;
    const reveal = useSearchStore.getState().revealRequest;
    dismissSearchResult('/w/b.ts');
    expect(active()).toBe('/w/c.ts');
    // 新活动行滚入视图(VSCode RemoveAction.run 先 viewer.reveal)
    expect(useSearchStore.getState().revealRequest).toBe(reveal + 1);
    dismissSearchResult('/w/c.ts');
    expect(active()).toBe('/w/a.ts');
    dismissSearchResult('/w/a.ts');
    expect(active()).toBeNull();
  });

  // VSCode Match.id() 含命中文本:同一位置编辑成别的文本是另一个匹配,照常显示(此前按行列长认,`FOO` 被当成已移除的 `foo` 吞掉)
  it('移除的匹配所在位置编辑成别的命中文本 → 新匹配照常显示', () => {
    searchWith([disk('a.ts', 1, 2)]);
    open('a.ts', 'foo\nfoo\n');
    dismissSearchResult(matchRowKey('/w/a.ts', 0));
    expect(lines('a.ts')).toEqual([[2, 1]]);
    edit('a.ts', 'FOO\nfoo\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(lines('a.ts')).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  // 长命中在预览里截到「封顶 − 前文长度」,前文长度随前面的词边界变:此前前文等长改动后身份变了,移除的匹配又出现
  it('移除的长命中:同一行前文等长改动后不复活', () => {
    useSearchStore.getState().toggleOption('isRegex');
    useSearchStore.getState().setPattern('X+');
    useSearchStore.getState().searchNow();
    const line = 'a'.repeat(100) + ' ' + 'X'.repeat(200);
    const found = matchSearchText(line, new RegExp('X+', 'gu'), 10).matches;
    h.listener!({ searchId: 'search-1', kind: 'files', files: [{ path: '/w/a.ts', relPath: 'a.ts', matches: found }] });
    h.listener!({ searchId: 'search-1', kind: 'done', limitHit: false, filesLimitHit: false });
    open('a.ts', line);
    dismissSearchResult(matchRowKey('/w/a.ts', 0));
    edit('a.ts', 'a'.repeat(49) + '.' + 'a'.repeat(50) + ' ' + 'X'.repeat(200));
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(lines('a.ts')).toBeNull();
  });

  it('移除的长命中:封顶处是代理对时前文等长改动后同样不复活', () => {
    useSearchStore.getState().toggleOption('isRegex');
    useSearchStore.getState().setPattern('a{124}😀b+');
    useSearchStore.getState().searchNow();
    const tail = 'a'.repeat(124) + '😀' + 'b'.repeat(10);
    const line = 'x ' + '中'.repeat(124) + tail;
    const found = matchSearchText(line, new RegExp('a{124}😀b+', 'gu'), 10).matches;
    h.listener!({ searchId: 'search-1', kind: 'files', files: [{ path: '/w/a.ts', relPath: 'a.ts', matches: found }] });
    h.listener!({ searchId: 'search-1', kind: 'done', limitHit: false, filesLimitHit: false });
    open('a.ts', line);
    dismissSearchResult(matchRowKey('/w/a.ts', 0));
    edit('a.ts', '  ' + '中'.repeat(124) + tail);
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(lines('a.ts')).toBeNull();
  });

  it('按结果所属的查询重算(查询框改了但还没搜不影响);新搜索后旧绑定失效', () => {
    searchWith([disk('a.ts', 1)]);
    open('a.ts', 'foo\n');
    useSearchStore.getState().setPattern('bar'); // 去抖中,尚未发起
    edit('a.ts', 'bar\nfoo\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(lines('a.ts')).toEqual([[2, 1]]);
  });
});
