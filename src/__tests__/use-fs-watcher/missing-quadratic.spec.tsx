// @vitest-environment jsdom
// BDD: use-fs-watcher / 「已知不存在」的展开路径:批量新展开时的重试判断按父目录链查(边界审计第 173 轮)
// r173a:「已知不存在」的展开路径 M 个 × 一次新展开 A 个目录 → diff effect 做 M×A 次祖先判断(2000×2000 实测约 1.2 秒同步阻塞)
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
vi.mock('@/lib/co-api', () => ({
  coApi: { fs: { watchDir: vi.fn(async () => ({ ok: true })), unwatchDir: vi.fn(async () => ({ ok: true })), onDirChanged: vi.fn(() => vi.fn()), onWatchLost: vi.fn(() => vi.fn()) } },
}));
import { useFsWatcher } from '../../panels/Explorer/hooks/useFsWatcher';

afterEach(() => cleanup());

it('2000 个已知不存在的展开路径 + 一次新展开 2000 个目录:diff 不应阻塞界面线程(应 < 300ms)', async () => {
  const M = 2000, A = 2000;
  const api = {
    watch: async (p: string) => (p.startsWith('/w/gone') ? { ok: false, code: 'FS_NOT_FOUND' } : { ok: true }),
    unwatch: async () => ({ ok: true }),
  };
  const miss = Array.from({ length: M }, (_, i) => `/w/gone/d${i}/sub`);
  let e: ReadonlySet<string> = new Set(miss);
  const hk = renderHook(({ e }) => useFsWatcher(e, () => {}, undefined, api, () => false), { initialProps: { e } });
  await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
  e = new Set([...miss, ...Array.from({ length: A }, (_, i) => `/w/live/d${i}`)]);
  const t0 = performance.now();
  hk.rerender({ e });
  const ms = performance.now() - t0;
  hk.unmount();
  expect(ms).toBeLessThan(300);
}, 60000);

const tick = async (): Promise<void> => {
  await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
};

it('一次新展开很多目录,其中有已知不存在路径的祖先:只重试那一个', async () => {
  const calls: string[] = [];
  const api = {
    watch: async (p: string) => {
      calls.push(p);
      return p.includes('gone') ? { ok: false, code: 'FS_NOT_FOUND' } : { ok: true };
    },
    unwatch: async () => ({ ok: true }),
  };
  const miss = ['/w/b/gone1', '/w/c/x/gone2'];
  let e: ReadonlySet<string> = new Set(miss);
  const hk = renderHook(({ e }) => useFsWatcher(e, () => {}, undefined, api, () => false), { initialProps: { e } });
  await tick();
  calls.length = 0;
  e = new Set([...miss, '/w/c', ...Array.from({ length: 20 }, (_, i) => `/w/live/d${i}`)]);
  hk.rerender({ e });
  await tick();
  expect(calls.filter((p) => p.includes('gone'))).toEqual(['/w/c/x/gone2']);
  hk.unmount();
});

it('根自身首次找不到不记:之后的 diff 照旧重试(它没有祖先可触发)', async () => {
  let exists = false;
  const calls: string[] = [];
  const api = {
    watch: async (p: string) => {
      calls.push(p);
      return exists ? { ok: true } : { ok: false, code: 'FS_NOT_FOUND' };
    },
    unwatch: async () => ({ ok: true }),
  };
  let e: ReadonlySet<string> = new Set(['/w']);
  const hk = renderHook(({ e }) => useFsWatcher(e, () => {}, '/w', api, () => false), { initialProps: { e } });
  await tick();
  exists = true;
  calls.length = 0;
  e = new Set(['/w']);
  hk.rerender({ e });
  await tick();
  expect(calls).toEqual(['/w']);
  hk.unmount();
});
