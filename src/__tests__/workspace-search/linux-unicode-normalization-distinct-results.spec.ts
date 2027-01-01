// @vitest-environment jsdom
// BDD: workspace-search / Linux 上只差 Unicode 规范化的两个文件(café.md 的 NFC 与 NFD 两种写法)是两个不同文件,搜索结果各自保留:
//   已打开其中一个(内存搜索结果)时,另一个文件的磁盘结果不应被当成「同一文件已在内存里搜过」丢掉;编辑已打开的那个时,
//   重算只更新它自己的结果,不覆盖另一个文件的结果。VSCode 按 URI 精确去重(getLocalResults 的 ResourceMap,非 macOS 不做
//   规范化);NFC 归一只为 macOS(磁盘 NFD)。兄弟修复:aa500f945(git 装饰的 NFC 归一只在 macOS)。(边界审计第 262 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchFileResult } from '../../../electron/shared/workspace-search';
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';

const h = vi.hoisted(() => ({ listener: null as ((e: unknown) => void) | null }));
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
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: vi.fn() } }, openFileInEditor: vi.fn() }));

import { useWorkspaceStore } from '@/stores/workspace.store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { __resetSearchForTest, SEARCH_LIVE_UPDATE_MS, useSearchStore } from '@/panels/Search/search-store';

const NFC = '/w/caf\u00e9.md';
const NFD = '/w/cafe\u0301.md';
const m = (line: number) => ({ line, column: 1, length: 3, preview: 'foo', previewStart: 0, previewLength: 3 });
// main 的 relPath:Linux 上与磁盘原样一致(text-search toRel 只在 macOS 归一 NFC),path 是磁盘原样
const disk = (path: string, line: number): SearchFileResult => ({
  path,
  relPath: path.slice(3),
  matches: [m(line)],
});
const linesOf = (path: string) =>
  useSearchStore
    .getState()
    .files.find((f) => f.path === path)
    ?.matches.map((x) => x.line) ?? null;

function search(files: SearchFileResult[]): void {
  useSearchStore.getState().setPattern('foo');
  useSearchStore.getState().searchNow();
  h.listener!({ searchId: 'search-1', kind: 'files', files });
  h.listener!({ searchId: 'search-1', kind: 'done', limitHit: false, filesLimitHit: false });
}

beforeEach(() => {
  vi.useFakeTimers();
  useWorkspaceStore.setState({ root: '/w' });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});
afterEach(() => {
  __resetSearchForTest();
  vi.useRealTimers();
  useWorkspaceStore.setState({ root: null });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});

describe('Linux:只差 Unicode 规范化的两个文件各自的搜索结果', () => {
  pinNavigatorPlatform('Linux x86_64');

  it('已打开 NFC 那个 → NFD 文件的磁盘结果仍在列表里', () => {
    useEditorStore.setState({ tabs: [createTab(NFC, 'foo\n')] });
    search([disk(NFD, 2)]);
    expect(linesOf(NFC)).toEqual([1]);
    expect(linesOf(NFD)).toEqual([2]);
  });

  it('两个都打开 → 两个都按内存内容出结果', () => {
    useEditorStore.setState({ tabs: [createTab(NFC, 'foo\n'), createTab(NFD, 'x\nfoo\n')] });
    search([]);
    expect(linesOf(NFC)).toEqual([1]);
    expect(linesOf(NFD)).toEqual([2]);
  });

  it('编辑已打开的 NFD 文件 → 只重算它自己,NFC 文件的结果不变', () => {
    search([disk(NFC, 1), disk(NFD, 2)]);
    useEditorStore.setState({ tabs: [createTab(NFD, 'x\nfoo\n')] });
    useEditorStore.getState().updateContent(NFD, 'x\nx\nx\nfoo\n');
    vi.advanceTimersByTime(SEARCH_LIVE_UPDATE_MS);
    expect(linesOf(NFC)).toEqual([1]);
    expect(linesOf(NFD)).toEqual([4]);
  });
});
