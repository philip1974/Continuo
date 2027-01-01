// @vitest-environment jsdom
// BDD: workspace-search / 编辑结果文件后,别的(不在结果里的)已打开 tab 持续变化 —— 如外部程序每 100ms 追加写入、tab 随之重载的日志文件,
// 或用户在别的文件里连续输入 —— 不应把该结果文件的重算一直往后推:编辑后 SEARCH_LIVE_UPDATE_MS 内按新内容重算,点击跳到新行。
// VSCode 依据:FileMatch 每个文件各有自己的 RunOnceScheduler(_updateScheduler),只被自己 model 的 onDidChangeContent 重排,
// 别的 model 变化不影响它。(同族:第 209 轮「磁盘批次到达不重置已排着的重算定时器」。)(边界审计第 280 轮)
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

describe('编辑结果文件后别的已打开 tab 持续变化', () => {
  it.each([
    ['外部写入后重载', 'reload'],
    ['用户连续输入', 'type'],
  ] as const)('不在结果里的 tab %s → 结果文件仍在防抖时间内按新内容重算', (_label, mode) => {
    const a = createTab('/w/a.txt', 'x\nfoo');
    const log = createTab('/w/app.log', 'started');
    useEditorStore.setState((s) => ({ tabs: [...s.tabs, a, log] }));
    useSearchStore.getState().setPattern('foo');
    useSearchStore.getState().searchNow();
    h.listener!({ searchId: 'search-1', kind: 'done', limitHit: false, filesLimitHit: false });
    expect(useSearchStore.getState().files.map((f) => f.relPath)).toEqual(['a.txt']);
    expect(linesOf('a.txt')).toEqual([2]);

    // 在 a.txt 最前面插入两行;此后 app.log 每 100ms 变化一次(不含 foo,不在结果里)
    useEditorStore.getState().updateContent(a.id, 'new\nnew\nx\nfoo');
    let text = 'started';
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
