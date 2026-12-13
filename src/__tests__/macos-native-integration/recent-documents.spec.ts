// BDD: macos-native-integration 第 3 条 —— 「最近打开」文件夹同步到系统「最近使用」:节流后整体重写(至多 7 个仍存在的文件夹,
// 最旧 → 最新 add);清空 → 立即 clear;非 macOS 不写;e2e 只记录不写真实列表。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electronMock = vi.hoisted(() => ({ addRecentDocument: vi.fn(), clearRecentDocuments: vi.fn() }));
vi.mock('electron', () => ({ app: electronMock }));

import {
  createRecentDocumentsSync,
  MAX_DOCK_RECENT_FOLDERS,
  RECENT_DOCUMENTS_DELAY_MS,
  recentDocumentsApi,
  type RecentDocumentsE2eRecord,
} from '../../../electron/main/services/mac-recent-documents';

const calls: (readonly string[])[] = [];
const api = { add: (p: string) => calls.push(['add', p]), clear: () => calls.push(['clear']) };
const missing = new Set<string>();
const isDirectory = (p: string): Promise<boolean> => Promise.resolve(!missing.has(p));

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  missing.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('系统最近使用的同步', () => {
  it('节流窗口内的多次变化合并为一次;先 clear,再按最旧 → 最新 add', async () => {
    const sync = createRecentDocumentsSync({ api, isDirectory, platform: 'darwin' });
    sync.update(['/a']);
    sync.update(['/b', '/a']);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(RECENT_DOCUMENTS_DELAY_MS);
    expect(calls).toEqual([['clear'], ['add', '/a'], ['add', '/b']]);
  });

  it('只写至多 7 个仍存在的文件夹(已删除的跳过)', async () => {
    const roots = Array.from({ length: 10 }, (_, i) => `/r${i}`);
    missing.add('/r1');
    const sync = createRecentDocumentsSync({ api, isDirectory, platform: 'darwin' });
    sync.update(roots);
    await vi.advanceTimersByTimeAsync(RECENT_DOCUMENTS_DELAY_MS);
    const added = calls.filter((c) => c[0] === 'add').map((c) => c[1]);
    expect(added).toHaveLength(MAX_DOCK_RECENT_FOLDERS);
    expect(added).toEqual(['/r7', '/r6', '/r5', '/r4', '/r3', '/r2', '/r0']);
  });

  it('清空列表(清除最近打开)→ 立即 clear,丢弃节流中的旧写入', async () => {
    const sync = createRecentDocumentsSync({ api, isDirectory, platform: 'darwin' });
    sync.update(['/a']);
    sync.update([]);
    expect(calls).toEqual([['clear']]);
    await vi.advanceTimersByTimeAsync(RECENT_DOCUMENTS_DELAY_MS * 2);
    expect(calls).toEqual([['clear']]);
  });

  it('非 macOS 不写', async () => {
    const sync = createRecentDocumentsSync({ api, isDirectory, platform: 'linux' });
    sync.update(['/a']);
    sync.update([]);
    await vi.advanceTimersByTimeAsync(RECENT_DOCUMENTS_DELAY_MS);
    expect(calls).toEqual([]);
  });

  it('e2e 模式不调用真实 app.addRecentDocument / clearRecentDocuments,只记录', () => {
    vi.stubEnv('CONTINUO_E2E', '1');
    const g = (): { __continuoRecentDocuments?: RecentDocumentsE2eRecord } => globalThis as never;
    delete g().__continuoRecentDocuments;
    const e2e = recentDocumentsApi();
    e2e.clear();
    e2e.add('/x');
    expect(g().__continuoRecentDocuments?.calls).toEqual([['clear'], ['add', '/x']]);
    expect(electronMock.addRecentDocument).not.toHaveBeenCalled();
    expect(electronMock.clearRecentDocuments).not.toHaveBeenCalled();
    delete g().__continuoRecentDocuments;
  });

  it('非 e2e → 真实系统 API', () => {
    vi.stubEnv('CONTINUO_E2E', '');
    const real = recentDocumentsApi();
    real.add('/y');
    real.clear();
    expect(electronMock.addRecentDocument).toHaveBeenCalledWith('/y');
    expect(electronMock.clearRecentDocuments).toHaveBeenCalledTimes(1);
  });
});
