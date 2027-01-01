// @vitest-environment jsdom
// BDD: workspace-search / 编辑结果文件 a.txt 后,另一个同在结果里的已打开 tab 持续变化 —— 如外部程序每 100ms 追加写入、tab 随之重载、
// 本身也含命中的日志文件,或用户在另一个结果文件里连续输入 —— 不应把 a.txt 的重算一直往后推:a.txt 编辑后 SEARCH_LIVE_UPDATE_MS
// 内按新内容重算,点击跳到新行。VSCode 依据:FileMatch 每个文件各有自己的 RunOnceScheduler(_updateScheduler),只被自己 model 的
// onDidChangeContent 重排,别的结果文件的 model 变化不推迟它。(边界审计第 281 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const linesOf = (relPath: string) =>
  useSearchStore
    .getState()
    .files.find((f) => f.relPath === relPath)
    ?.matches.map((m) => m.line);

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

describe('编辑结果文件后另一个结果文件持续变化', () => {
  it.each([
    ['外部写入后重载', 'reload'],
    ['用户连续输入', 'type'],
  ] as const)('同在结果里的另一个 tab %s → 先编辑的结果文件仍在防抖时间内按新内容重算', (_label, mode) => {
    const a = createTab('/w/a.txt', 'x\nfoo');
    const log = createTab('/w/app.log', 'foo started');
    useEditorStore.setState((s) => ({ tabs: [...s.tabs, a, log] }));
    useSearchStore.getState().setPattern('foo');
    useSearchStore.getState().searchNow();
    h.listener!({ searchId: 'search-1', kind: 'done', limitHit: false, filesLimitHit: false });
    expect(useSearchStore.getState().files.map((f) => f.relPath)).toEqual(['a.txt', 'app.log']);
    expect(linesOf('a.txt')).toEqual([2]);

    // 在 a.txt 最前面插入两行;此后 app.log(也在结果里)每 100ms 变化一次
    useEditorStore.getState().updateContent(a.id, 'new\nnew\nx\nfoo');
    let text = 'foo started';
    const steps = Math.ceil((SEARCH_LIVE_UPDATE_MS * 4) / 100);
    for (let i = 0; i < steps; i += 1) {
      vi.advanceTimersByTime(100);
      text += `\ntick ${i}`;
      if (mode === 'reload') useEditorStore.getState().reloadFromDisk(log.id, text);
      else useEditorStore.getState().updateContent(log.id, text);
    }

    // 编辑后已过四个防抖周期:a.txt 的匹配应在第 4 行(此前停在第 2 行,点击跳到「new」那一行)
    expect(linesOf('a.txt')).toEqual([4]);
  });
});
