// @vitest-environment jsdom
// BDD: explorer-git-decorations / 刷新:挂载取一次、换根后 main 未登记新根(stale)重试、根内 fs 变化 / 保存 / 获焦防抖刷新、根外忽略、单飞补跑、隐藏期间记脏、关闭不查询、换根丢旧
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { GIT_STATUS_FAILED, GIT_STATUS_STALE, type GitStatusSnapshot } from '../../../electron/shared/git-status';

const h = vi.hoisted(() => ({
  status: vi.fn(),
  dirListeners: new Set<(path: string, files?: unknown, changeOnly?: boolean) => void>(),
  repoListeners: new Set<() => void>(),
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    git: {
      status: h.status,
      onRepoChanged: (cb: () => void) => {
        h.repoListeners.add(cb);
        return () => h.repoListeners.delete(cb);
      },
    },
    fs: {
      onDirChanged: (cb: (path: string, files?: unknown, changeOnly?: boolean) => void) => {
        h.dirListeners.add(cb);
        return () => h.dirListeners.delete(cb);
      },
    },
  },
}));

import {
  GIT_REFRESH_DEBOUNCE_MS,
  GIT_REFRESH_MAX_WAIT_MS,
  GIT_STALE_RETRY_MAX,
  GIT_STALE_RETRY_MS,
  useGitHead,
  useGitStatus,
} from '../../panels/Explorer/hooks/useGitStatus';
import { gitDecorationOf } from '../../panels/Explorer/git-decorations';
import { useEditorStore } from '../../stores/editor.store';
import { openPopoutWindow } from '../_helpers/popout-window';

const snap = (root: string, entries: GitStatusSnapshot['entries']) => ({ ok: true as const, data: { root, entries } });
const dirChanged = (p: string, changeOnly = false) => {
  for (const cb of h.dirListeners) cb(p, undefined, changeOnly);
};
const repoChanged = () => {
  for (const cb of h.repoListeners) cb();
};
const flush = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

beforeEach(() => {
  vi.useFakeTimers();
  h.status.mockReset();
  h.status.mockResolvedValue(snap('/w', [['a.ts', 'modified', 'M']]));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  h.dirListeners.clear();
  h.repoListeners.clear();
});

describe('取快照', () => {
  it('挂载时取一次,返回可查询的索引', async () => {
    const { result } = renderHook(() => useGitStatus('/w', true, true));
    await flush();
    expect(h.status).toHaveBeenCalledTimes(1);
    expect(gitDecorationOf(result.current!, 'a.ts', false)).toEqual({ kind: 'modified', letter: 'M' });
  });

  it('非仓库(data=null)→ null', async () => {
    h.status.mockResolvedValue({ ok: true, data: null });
    const { result } = renderHook(() => useGitStatus('/w', true, true));
    await flush();
    expect(result.current).toBeNull();
  });

  // 第 171 轮 B 组:此前 status 失败与非仓库同为 null,一次失败即清空全部装饰与状态栏分支
  it('是仓库但本轮失败(GIT_STATUS_FAILED)→ 保留上一份装饰与 HEAD;之后成功照常更新;非仓库(null)仍清空', async () => {
    h.status.mockResolvedValue({ ok: true, data: { root: '/w', entries: [['a.ts', 'modified', 'M']], head: { name: 'main', detached: false } } });
    const { result } = renderHook(() => ({ index: useGitStatus('/w', true, true), head: useGitHead('/w', true) }));
    await flush();
    const head = result.current.head;
    expect(head).toEqual({ name: 'main', detached: false });
    h.status.mockResolvedValue({ ok: true, data: GIT_STATUS_FAILED });
    repoChanged();
    await act(async () => {
      vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS);
    });
    await flush();
    expect(h.status).toHaveBeenCalledTimes(2);
    expect(gitDecorationOf(result.current.index!, 'a.ts', false)).toEqual({ kind: 'modified', letter: 'M' });
    expect(result.current.head).toBe(head);
    h.status.mockResolvedValue({ ok: true, data: null });
    repoChanged();
    await act(async () => {
      vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS);
    });
    await flush();
    expect(result.current.index).toBeNull();
    expect(result.current.head).toBeNull();
  });

  // 第 320 轮 B 组:status 每次超时的慢仓库,首查即失败 → 分支项永远不出现;main 单独读到 HEAD 随 failed 带上
  it('本轮失败但带 head(status 超时、HEAD 单独读到)→ 分支项更新,装饰保留上一份;首查即失败也显示分支', async () => {
    h.status.mockResolvedValue({ ok: true, data: { failed: true, head: { name: 'slow', detached: false } } });
    const { result } = renderHook(() => ({ index: useGitStatus('/w', true, true), head: useGitHead('/w', true) }));
    await flush();
    expect(result.current.head).toEqual({ name: 'slow', detached: false });
    expect(result.current.index).toBeNull();
    h.status.mockResolvedValue({ ok: true, data: { root: '/w', entries: [['a.ts', 'modified', 'M']], head: { name: 'slow', detached: false } } });
    repoChanged();
    await act(async () => {
      vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS);
    });
    await flush();
    h.status.mockResolvedValue({ ok: true, data: { failed: true, head: { name: 'other', detached: false } } });
    repoChanged();
    await act(async () => {
      vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS);
    });
    await flush();
    expect(result.current.head).toEqual({ name: 'other', detached: false });
    expect(gitDecorationOf(result.current.index!, 'a.ts', false)).toEqual({ kind: 'modified', letter: 'M' });
  });

  it('IPC 抛错 → 静默 null', async () => {
    h.status.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useGitStatus('/w', true, true));
    await flush();
    expect(result.current).toBeNull();
  });

  it('装饰全关(enabled=false)→ 不查询', async () => {
    const { result } = renderHook(() => useGitStatus('/w', false, true));
    await flush();
    expect(h.status).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it('换根:旧快照立即不用;结果的根与当前根不符 → 丢弃', async () => {
    const { result, rerender } = renderHook(({ root }) => useGitStatus(root, true, true), {
      initialProps: { root: '/w' },
    });
    await flush();
    expect(result.current).not.toBeNull();
    h.status.mockResolvedValue(snap('/w', [['a.ts', 'modified', 'M']]));
    rerender({ root: '/other' });
    expect(result.current).toBeNull();
    await flush();
    expect(result.current).toBeNull();
  });
});

describe('换根后 main 尚未登记新根(stale)', () => {
  it('查询带上期望的根;stale → 稍后重试,登记到达后装饰出现(不靠获焦 / 文件变化)', async () => {
    h.status.mockResolvedValueOnce(snap('/w', [['a.ts', 'modified', 'M']]));
    const { result, rerender } = renderHook(({ root }) => useGitStatus(root, true, true), {
      initialProps: { root: '/w' },
    });
    await flush();
    expect(h.status).toHaveBeenLastCalledWith('/w');
    h.status.mockResolvedValueOnce({ ok: true, data: GIT_STATUS_STALE });
    h.status.mockResolvedValueOnce({ ok: true, data: GIT_STATUS_STALE });
    h.status.mockResolvedValue(snap('/b', [['x.ts', 'untracked', 'U']]));
    rerender({ root: '/b' });
    await flush();
    expect(h.status).toHaveBeenLastCalledWith('/b');
    expect(result.current).toBeNull();
    await act(async () => vi.advanceTimersByTime(GIT_STALE_RETRY_MS));
    await flush();
    expect(result.current).toBeNull();
    await act(async () => vi.advanceTimersByTime(GIT_STALE_RETRY_MS));
    await flush();
    expect(h.status).toHaveBeenCalledTimes(4);
    expect(gitDecorationOf(result.current!, 'x.ts', false)).toEqual({ kind: 'untracked', letter: 'U' });
  });

  it('一直 stale(根始终未登记)→ 重试有上限', async () => {
    h.status.mockResolvedValue({ ok: true, data: GIT_STATUS_STALE });
    const { result } = renderHook(() => useGitStatus('/w', true, true));
    for (let i = 0; i < GIT_STALE_RETRY_MAX + 5; i++) {
      await act(async () => vi.advanceTimersByTime(GIT_STALE_RETRY_MS));
      await flush();
    }
    expect(h.status).toHaveBeenCalledTimes(GIT_STALE_RETRY_MAX + 1);
    expect(result.current).toBeNull();
  });

  it('卸载后不再重试', async () => {
    h.status.mockResolvedValue({ ok: true, data: GIT_STATUS_STALE });
    const { unmount } = renderHook(() => useGitStatus('/w', true, true));
    await flush();
    unmount();
    await act(async () => vi.advanceTimersByTime(GIT_STALE_RETRY_MS * 5));
    expect(h.status).toHaveBeenCalledTimes(1);
  });
});

describe('刷新时机', () => {
  it('根内 fs 变化(含仅内容变化)→ 防抖后刷新;根外忽略', async () => {
    renderHook(() => useGitStatus('/w', true, true));
    await flush();
    dirChanged('/elsewhere/x');
    await act(async () => vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10));
    expect(h.status).toHaveBeenCalledTimes(1);
    dirChanged('/w/src', true);
    dirChanged('/w/src', true);
    await act(async () => vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS - 10));
    expect(h.status).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTime(20));
    expect(h.status).toHaveBeenCalledTimes(2);
  });

  it('持续变化下至多每 maxWait 刷新一次', async () => {
    renderHook(() => useGitStatus('/w', true, true));
    await flush();
    for (let t = 0; t <= GIT_REFRESH_MAX_WAIT_MS; t += 100) {
      dirChanged('/w/log');
      await act(async () => vi.advanceTimersByTime(100));
    }
    expect(h.status).toHaveBeenCalledTimes(2);
  });

  it('git 目录变化(git:repo-changed;commit / checkout 只改 .git,工作区 fs 广播收不到)→ 防抖后刷新;卸载后退订', async () => {
    const { unmount } = renderHook(() => useGitStatus('/w', true, true));
    await flush();
    expect(h.repoListeners.size).toBe(1);
    repoChanged();
    await act(async () => vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10));
    expect(h.status).toHaveBeenCalledTimes(2);
    unmount();
    expect(h.repoListeners.size).toBe(0);
  });

  it('窗口获焦 → 刷新', async () => {
    renderHook(() => useGitStatus('/w', true, true));
    await flush();
    window.dispatchEvent(new Event('focus'));
    await act(async () => vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10));
    expect(h.status).toHaveBeenCalledTimes(2);
  });

  it('popout 子窗获焦(从别的应用直接切回子窗,主窗收不到 focus)→ 同样刷新;子窗关闭后不再监听', async () => {
    const popout = openPopoutWindow();
    try {
      renderHook(() => useGitStatus('/w', true, true));
      await flush();
      act(() => popout.focus());
      await act(async () => vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10));
      expect(h.status).toHaveBeenCalledTimes(2);
      popout.close();
      act(() => popout.focus());
      await act(async () => vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10));
      expect(h.status).toHaveBeenCalledTimes(2);
    } finally {
      popout.dispose();
    }
  });

  it('编辑器保存(已落盘内容变化)→ 刷新', async () => {
    const base = { id: '/w/a.ts', filePath: '/w/a.ts', content: 'x', originalContent: 'a', dirty: true };
    useEditorStore.setState({ tabs: [base] } as never);
    renderHook(() => useGitStatus('/w', true, true));
    await flush();
    useEditorStore.setState({ tabs: [{ ...base, content: 'xy' }] } as never); // 只是输入
    await act(async () => vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10));
    expect(h.status).toHaveBeenCalledTimes(1);
    useEditorStore.setState({ tabs: [{ ...base, content: 'xy', originalContent: 'xy', dirty: false }] } as never);
    await act(async () => vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10));
    expect(h.status).toHaveBeenCalledTimes(2);
    useEditorStore.setState({ tabs: [] } as never);
  });

  it('在途时再触发:不并发,完成后补跑一次', async () => {
    let release!: (v: unknown) => void;
    h.status.mockImplementationOnce(() => new Promise((r) => (release = r)));
    renderHook(() => useGitStatus('/w', true, true));
    await flush();
    window.dispatchEvent(new Event('focus'));
    await act(async () => vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10));
    dirChanged('/w/a');
    await act(async () => vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10));
    expect(h.status).toHaveBeenCalledTimes(1);
    release(snap('/w', []));
    await flush();
    expect(h.status).toHaveBeenCalledTimes(2);
  });

  it('侧栏隐藏期间不查询,只记脏;再次显示时补一次', async () => {
    const { rerender } = renderHook(({ visible }) => useGitStatus('/w', true, visible), {
      initialProps: { visible: true },
    });
    await flush();
    rerender({ visible: false });
    dirChanged('/w/a');
    await act(async () => vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS + 10));
    expect(h.status).toHaveBeenCalledTimes(1);
    rerender({ visible: true });
    await flush();
    expect(h.status).toHaveBeenCalledTimes(2);
  });
});
