import { describe, it, expect, beforeEach, vi, afterEach, type Mock } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MarketplaceEntry } from '../../marketplace/types';
import type { RemoteManifestSnapshot } from '../../marketplace/fetcher';

vi.mock('../../marketplace/fetcher', () => ({
  fetchMarketplaceIndex: vi.fn(),
  fetchPluginManifest: vi.fn(),
}));

vi.mock('../../plugins/PluginManager', () => ({
  getUserPluginManager: vi.fn(),
}));

import {
  computeAvailableUpdates,
  useUpdateStore,
  MAX_MANIFEST_FETCH_CONCURRENCY,
} from '../../marketplace/update-store';
import {
  fetchMarketplaceIndex,
  fetchPluginManifest,
} from '../../marketplace/fetcher';
import { getUserPluginManager } from '../../plugins/PluginManager';

const fetchIndex = fetchMarketplaceIndex as unknown as ReturnType<typeof vi.fn>;
const fetchManifest = fetchPluginManifest as unknown as ReturnType<
  typeof vi.fn
>;
const getMgr = getUserPluginManager as unknown as Mock<() => unknown>;

function entry(id: string, name = id, repo = `me/${id}`): MarketplaceEntry {
  return {
    id,
    name,
    description: '',
    author: 'me',
    repo,
    branch: 'main',
    tags: [],
    verified: true,
  };
}

function manifest(id: string, version: string): RemoteManifestSnapshot {
  return { id, name: id, version };
}

// 与真 PluginManager 一致:两次变化之间 listAll 返回同一引用(manifest 引用也稳定)。
function fakeMgr(installed: { id: string; version: string }[]) {
  const list = installed.map((i) => ({
    id: i.id,
    manifest: { id: i.id, name: i.id, version: i.version },
    status: 'enabled',
  }));
  return { listAll: () => list };
}

/** 当前派生出的可用更新(= 角标 / 卡片读到的值):用此刻 mgr 的已安装列表现算。 */
function available() {
  const s = useUpdateStore.getState();
  const mgr = getMgr() as ReturnType<typeof fakeMgr> | null | undefined;
  return computeAvailableUpdates((mgr?.listAll() ?? []) as never, s.remoteVersions, s.dismissed);
}

describe('useUpdateStore.refresh', () => {
  beforeEach(() => {
    useUpdateStore.setState({
      remoteVersions: new Map(),
      dismissed: new Map(),
    });
    fetchIndex.mockReset();
    fetchManifest.mockReset();
    getMgr.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // 边界(E7):远端 manifest.version 为畸形/超长数字段(不安全整数)→ 跳过该插件更新,不因
  // Infinity/字符串比较误判「有更新」显示角标/按钮。
  it('E7 远端 version 畸形(超长数字段)→ 不收录更新', async () => {
    fetchIndex.mockResolvedValue([entry('a')]);
    fetchManifest.mockImplementation(async () =>
      manifest('a', '99999999999999999999.0.0'),
    );
    getMgr.mockReturnValue(fakeMgr([{ id: 'a', version: '0.1.0' }]));

    await useUpdateStore.getState().refresh();
    expect(available()).toHaveLength(0); // 畸形远端版本不误判有更新
  });

  // 远端新版要求更高应用版本(minLMVersion > 当前应用版本):装上也会被准入拒载(main 安装也拒),
  // 不能算「可用更新」,否则角标/按钮引导用户去点一个必然失败的更新。
  it('远端 minLMVersion 高于应用版本 → 不收录更新;不高于 → 照常收录', async () => {
    fetchIndex.mockResolvedValue([entry('a'), entry('b')]);
    fetchManifest.mockImplementation(async (e: MarketplaceEntry) =>
      e.id === 'a'
        ? { ...manifest('a', '9.0.0'), minLMVersion: '99999.0.0' }
        : { ...manifest('b', '9.0.0'), minLMVersion: '0.0.1' },
    );
    getMgr.mockReturnValue(
      fakeMgr([
        { id: 'a', version: '0.1.0' },
        { id: 'b', version: '0.1.0' },
      ]),
    );

    await useUpdateStore.getState().refresh();
    expect(available()).toEqual([{ id: 'b', to: '9.0.0' }]);
  });

  // 远端 manifest.id ≠ index entry.id:entry 指向另一身份的仓库,其版本不能算作 entry.id(或
  // manifest.id)的更新 —— 否则更新检查错配(甚至触发对别的插件的覆盖安装)。跳过该项。
  it('远端 manifest.id 与 entry.id 不一致 → 跳过,不收录任何一方的更新', async () => {
    fetchIndex.mockResolvedValue([entry('b'), entry('a')]); // 错配项在后:旧实现会用它覆盖 b 的远端版本
    fetchManifest.mockImplementation(async (e: MarketplaceEntry) => {
      if (e.id === 'a') return manifest('b', '9.0.0'); // a 的仓库自称 b
      return manifest('b', '0.1.0');
    });
    getMgr.mockReturnValue(
      fakeMgr([
        { id: 'a', version: '0.1.0' },
        { id: 'b', version: '0.1.0' },
      ]),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await useUpdateStore.getState().refresh();
    expect(available()).toHaveLength(0);
  });

  it('正路径:remote > local → available 收录;remote = local → 不收', async () => {
    fetchIndex.mockResolvedValue([entry('a'), entry('b')]);
    fetchManifest.mockImplementation(async (e: MarketplaceEntry) => {
      if (e.id === 'a') return manifest('a', '0.2.0');
      return manifest('b', '0.1.0');
    });
    getMgr.mockReturnValue(
      fakeMgr([
        { id: 'a', version: '0.1.0' },
        { id: 'b', version: '0.1.0' },
      ]),
    );

    await useUpdateStore.getState().refresh();
    expect(available()).toEqual([{ id: 'a', to: '0.2.0' }]);
  });

  it('并发 refresh:慢的旧 refresh 后 resolve 不覆盖新 refresh 结果(topic49 第八轮 P2-X)', async () => {
    // refresh1(慢)会算出 a 有更新到 0.2.0;refresh2(快)算出 a 无更新。
    // refresh2 先完成写入 available=[];随后 refresh1 才 resolve —— gen 已过期,
    // 不应把 [a@0.2.0] 覆盖回去。
    let resolveSlowIndex!: (v: MarketplaceEntry[]) => void;
    const slowIndex = new Promise<MarketplaceEntry[]>((res) => {
      resolveSlowIndex = res;
    });
    fetchIndex.mockReturnValueOnce(slowIndex); // refresh1:慢
    fetchIndex.mockResolvedValueOnce([entry('a')]); // refresh2:快
    // fetchManifest 调用顺序:refresh2 先(快 index),refresh1 后(慢 index resolve 后)
    fetchManifest
      .mockResolvedValueOnce(manifest('a', '0.1.0')) // refresh2 → remote=local → 无更新
      .mockResolvedValueOnce(manifest('a', '0.2.0')); // refresh1 → remote>local → 有更新
    getMgr.mockReturnValue(fakeMgr([{ id: 'a', version: '0.1.0' }]));

    const p1 = useUpdateStore.getState().refresh(); // 慢,挂起
    const p2 = useUpdateStore.getState().refresh(); // 快,先完成
    await p2;
    expect(available()).toHaveLength(0); // refresh2:无更新

    resolveSlowIndex([entry('a')]); // 现在放行慢的 refresh1
    await p1;
    // 关键:过期的 refresh1 即使算出 [a@0.2.0] 也被 gen 守卫丢弃,不覆盖最新结果
    expect(available()).toHaveLength(0);
  });

  // race(R7,派生后天然成立):可用更新由「当前」已安装列表现算 —— refresh 网络期间 / 之后插件被卸载
  // (本窗口或别的窗口),不会再计入,refresh 无需在提交前重读 live installed。
  it('R7 refresh 之后插件被卸载 → 可用更新随当前列表不再计入', async () => {
    fetchIndex.mockResolvedValue([entry('a')]);
    fetchManifest.mockResolvedValue(manifest('a', '0.2.0'));
    getMgr.mockReturnValue(fakeMgr([{ id: 'a', version: '0.1.0' }]));

    await useUpdateStore.getState().refresh();
    expect(available().map((u) => u.id)).toEqual(['a']);

    getMgr.mockReturnValue(fakeMgr([])); // a 被卸载
    expect(available()).toEqual([]);
  });

  it('某 manifest 失败 → 跳过它,其它正常处理', async () => {
    fetchIndex.mockResolvedValue([entry('a'), entry('b')]);
    fetchManifest.mockImplementation(async (e: MarketplaceEntry) => {
      if (e.id === 'a') throw new Error('HTTP 404');
      return manifest('b', '0.5.0');
    });
    getMgr.mockReturnValue(
      fakeMgr([
        { id: 'a', version: '0.1.0' },
        { id: 'b', version: '0.1.0' },
      ]),
    );

    await useUpdateStore.getState().refresh();
    expect(available().map((u) => u.id)).toEqual(['b']);
  });

  // 离线 / 临时失败:index 回退缓存不抛,manifest 全失败。拉取失败的插件沿用上次已知远端版本 —— 否则每次打开市场页
  //(挂载即 refresh)都会在断网时抹掉已显示的更新按钮与角标。
  it('manifest 拉取失败 → 沿用上次已知远端版本,不清掉已知更新', async () => {
    getMgr.mockReturnValue(fakeMgr([{ id: 'a', version: '0.1.0' }, { id: 'b', version: '0.1.0' }]));
    fetchIndex.mockResolvedValue([entry('a'), entry('b')]);
    fetchManifest.mockImplementation(async (e: MarketplaceEntry) => manifest(e.id, '0.5.0'));
    await useUpdateStore.getState().refresh();
    expect(available().map((u) => u.id)).toEqual(['a', 'b']);

    fetchManifest.mockImplementation(async (e: MarketplaceEntry) => {
      if (e.id === 'a') throw new Error('offline');
      return manifest('b', '0.6.0');
    });
    await useUpdateStore.getState().refresh();
    expect(useUpdateStore.getState().remoteVersions.get('a')).toBe('0.5.0');
    expect(useUpdateStore.getState().remoteVersions.get('b')).toBe('0.6.0');

    fetchManifest.mockRejectedValue(new Error('offline'));
    await useUpdateStore.getState().refresh();
    expect(available().map((u) => u.id)).toEqual(['a', 'b']);
  });

  // 结果契约(手动「检查更新」据此三态显示):检查完整才 ok;索引失败 / 回落缓存、任一 manifest 失败 → 不完整。
  describe('refresh 返回 { ok, failed, error }', () => {
    beforeEach(() => {
      getMgr.mockReturnValue(fakeMgr([{ id: 'a', version: '0.1.0' }, { id: 'b', version: '0.1.0' }]));
      fetchIndex.mockResolvedValue([entry('a'), entry('b')]);
    });

    it('全部拉到 → ok,failed 0', async () => {
      fetchManifest.mockImplementation(async (e: MarketplaceEntry) => manifest(e.id, '0.1.0'));
      await expect(useUpdateStore.getState().refresh()).resolves.toEqual({ ok: true, failed: 0 });
    });

    it('一个 manifest 失败 → 不完整,failed 1,error 为该失败原因', async () => {
      const err = new Error('MARKETPLACE_NETWORK');
      fetchManifest.mockImplementation(async (e: MarketplaceEntry) => {
        if (e.id === 'a') throw err;
        return manifest('b', '0.5.0');
      });
      // total / failedNames:界面据此区分「全部失败」与「部分失败」并列出插件名(第七十三轮审计 A5)
      await expect(useUpdateStore.getState().refresh()).resolves.toEqual({
        ok: false,
        failed: 1,
        error: err,
        total: 2,
        failedNames: [entry('a').name],
      });
    });

    it('全部 manifest 失败 → failed = 已装命中数', async () => {
      fetchManifest.mockRejectedValue(new Error('offline'));
      const r = await useUpdateStore.getState().refresh();
      expect(r.ok).toBe(false);
      expect(r.failed).toBe(2);
    });

    it('索引抛 → 不完整(不抛)', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const err = new Error('MARKETPLACE_NETWORK');
      fetchIndex.mockRejectedValue(err);
      await expect(useUpdateStore.getState().refresh()).resolves.toEqual({ ok: false, failed: 0, error: err });
    });

    it('索引回落缓存(onStaleFallback)→ 不完整,即使 manifest 都拉到', async () => {
      const err = new Error('MARKETPLACE_NETWORK');
      fetchIndex.mockImplementation(async (_force: boolean, onStale?: (e: unknown) => void) => {
        onStale?.(err);
        return [entry('a'), entry('b')];
      });
      fetchManifest.mockImplementation(async (e: MarketplaceEntry) => manifest(e.id, '0.1.0'));
      await expect(useUpdateStore.getState().refresh()).resolves.toEqual({ ok: false, failed: 0, error: err, total: 2, failedNames: [] });
    });

    it('索引回落缓存且已装插件都不在缓存索引里 → 仍不完整(不当作已是最新)', async () => {
      fetchIndex.mockImplementation(async (_force: boolean, onStale?: (e: unknown) => void) => {
        onStale?.(new Error('offline'));
        return [entry('zzz')];
      });
      expect((await useUpdateStore.getState().refresh()).ok).toBe(false);
    });

    it('没装任何插件 → ok(无需检查)', async () => {
      getMgr.mockReturnValue(fakeMgr([]));
      await expect(useUpdateStore.getState().refresh()).resolves.toEqual({ ok: true, failed: 0 });
    });
  });

  it('本地未装 → 不入 available', async () => {
    fetchIndex.mockResolvedValue([entry('a')]);
    fetchManifest.mockResolvedValue(manifest('a', '9.9.9'));
    getMgr.mockReturnValue(fakeMgr([])); // 没装

    await useUpdateStore.getState().refresh();
    expect(available()).toEqual([]);
  });

  it('PluginManager 未初始化(null) → installed 视为空,不抛', async () => {
    fetchIndex.mockResolvedValue([entry('a')]);
    fetchManifest.mockResolvedValue(manifest('a', '0.2.0'));
    getMgr.mockReturnValue(null);

    await useUpdateStore.getState().refresh();
    expect(available()).toEqual([]);
  });

  it('index fetch 失败 → console.warn,不抛,available 不变', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchIndex.mockRejectedValue(new Error('offline'));
    // R54:需有已安装插件才会走网络路径(否则空 installed 直接跳过 index fetch)
    getMgr.mockReturnValue(fakeMgr([{ id: 'a', version: '0.1.0' }]));

    await useUpdateStore.getState().refresh();
    expect(available()).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('refresh failed'),
      expect.any(Error),
    );
  });

  it('R54:无已安装插件 → 跳过 index + manifest 网络请求', async () => {
    fetchIndex.mockResolvedValue([entry('a')]);
    fetchManifest.mockResolvedValue(manifest('a', '9.9.9'));
    getMgr.mockReturnValue(fakeMgr([])); // 没装任何插件

    await useUpdateStore.getState().refresh();
    expect(fetchIndex).not.toHaveBeenCalled();
    expect(fetchManifest).not.toHaveBeenCalled();
    expect(available()).toEqual([]);
  });

  it('PluginManager 缺失时复用稳定空 installed 快照', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/marketplace/update-store.ts'),
      'utf-8',
    );

    expect(src).toContain('EMPTY_INSTALLED_PLUGINS');
    expect(src).not.toContain('mgr ? mgr.listAll() : []');
  });

  it('R54:只拉已安装插件命中的 entries 的 manifest(M≤N)', async () => {
    fetchIndex.mockResolvedValue([entry('a'), entry('b'), entry('c')]);
    fetchManifest.mockImplementation(async (e: MarketplaceEntry) =>
      manifest(e.id, '0.1.0'),
    );
    getMgr.mockReturnValue(fakeMgr([{ id: 'b', version: '0.1.0' }])); // 只装了 b

    await useUpdateStore.getState().refresh();
    // 只为已安装的 b 拉 manifest,不拉 a/c
    expect(fetchManifest).toHaveBeenCalledTimes(1);
    expect((fetchManifest.mock.calls[0]![0] as MarketplaceEntry).id).toBe('b');
  });

  it('R54:已安装插件未命中 index → 跳过 manifest 拉取', async () => {
    fetchIndex.mockResolvedValue([entry('a'), entry('b')]);
    getMgr.mockReturnValue(fakeMgr([{ id: 'missing', version: '0.1.0' }]));

    await useUpdateStore.getState().refresh();

    expect(fetchManifest).not.toHaveBeenCalled();
    expect(available()).toEqual([]);

    const src = readFileSync(
      join(process.cwd(), 'src/marketplace/update-store.ts'),
      'utf-8',
    );
    expect(src).toContain('let relevant: MarketplaceEntry[] | null = null;');
    expect(src).not.toContain(
      'const relevant = new Array<MarketplaceEntry>(entries.length)',
    );
    expect(src).not.toContain('entriesById'); // 不再为无人读的 entry 字段建索引
  });

  it('构建 installedIds 不对 installed list 先 map 成中间数组', async () => {
    const installedSnapshot = [
      {
        id: 'a',
        manifest: { id: 'a', name: 'a', version: '0.1.0' },
        status: 'enabled',
      },
    ];
    const mgr = { listAll: vi.fn(() => installedSnapshot) };
    fetchIndex.mockResolvedValue([entry('a')]);
    fetchManifest.mockResolvedValue(manifest('a', '0.2.0'));
    getMgr.mockReturnValue(mgr);

    const mapSpy = vi.spyOn(Array.prototype, 'map');
    try {
      await useUpdateStore.getState().refresh();
      const mapCallsOnInstalled = mapSpy.mock.contexts.filter(
        (ctx) => ctx === installedSnapshot,
      ).length;
      expect(mapCallsOnInstalled).toBe(0);
    } finally {
      mapSpy.mockRestore();
    }
    expect(useUpdateStore.getState().refresh.toString()).not.toContain(
      'available.push(',
    );
    expect(available().map((u) => u.id)).toEqual(['a']);
  });

  it('扫描 marketplace entries 时不再 filter 二次遍历 index 快照', async () => {
    const entriesSnapshot = [entry('a'), entry('b'), entry('c')];
    fetchIndex.mockResolvedValue(entriesSnapshot);
    fetchManifest.mockResolvedValue(manifest('b', '0.2.0'));
    getMgr.mockReturnValue(fakeMgr([{ id: 'b', version: '0.1.0' }]));

    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    try {
      await useUpdateStore.getState().refresh();
      const filterCallsOnEntries = filterSpy.mock.contexts.filter(
        (ctx) => ctx === entriesSnapshot,
      ).length;
      expect(filterCallsOnEntries).toBe(0);
    } finally {
      filterSpy.mockRestore();
    }
    expect(useUpdateStore.getState().refresh.toString()).not.toContain(
      'relevant.push(',
    );
    expect(useUpdateStore.getState().refresh.toString()).not.toContain(
      'const available = new Array<AvailableUpdate>(liveInstalled.length)',
    );
    expect(available().map((u) => u.id)).toEqual(['b']);
  });

  // race(R78):更新成功的乐观 dismiss 之后、mgr.reload() 落地之前,在途 refresh 提交(mgr 仍报旧版本)
  // 不得复活该 update。派生后 refresh 只写远端版本表,dismissed 在派生时过滤「同一实例 + 同目标版本」。
  it('R78 dismiss 后在途 refresh 用旧快照不复活该 update', async () => {
    useUpdateStore.setState({
      remoteVersions: new Map([['a', '2.0.0']]),
      dismissed: new Map(),
    });
    // reload 尚未落地:mgr 仍报 a@1.0.0(< 远程 2.0.0)。
    getMgr.mockReturnValue(fakeMgr([{ id: 'a', version: '1.0.0' }]));
    fetchIndex.mockResolvedValue([entry('a')]);
    let resolveM: (m: RemoteManifestSnapshot) => void = () => {};
    fetchManifest.mockImplementation(
      () =>
        new Promise<RemoteManifestSnapshot>((res) => {
          resolveM = res;
        }),
    );

    const p = useUpdateStore.getState().refresh(); // 在途
    await vi.waitFor(() => {
      if (fetchManifest.mock.calls.length === 0) throw new Error('manifest 未请求');
    });

    // 更新成功的乐观 dismiss(此时 a 仍有可用更新,记录当前实例 + 目标版本 2.0.0)。
    useUpdateStore.getState().dismiss('a');
    expect(available().map((u) => u.id)).toEqual([]);

    // 在途 refresh 提交:mgr 仍 a@1.0.0 < 2.0.0,但 dismissed{a:同实例@2.0.0} 过滤掉 → 不复活。
    resolveM(manifest('a', '2.0.0'));
    await p;
    expect(available().map((u) => u.id)).toEqual([]);
  });

  // 边界(E234,E216 并发 fan-out 同族):manifest 拉取用有界并发池,最大同时在途 fetch 数
  // ≤ MAX_MANIFEST_FETCH_CONCURRENCY。旧 `Promise.allSettled(relevant.map(...))` 会同时发起全部(可达
  // index 4096 / 本地目录 1024),打爆网络/renderer。N 远大于上限时,峰值在途数应恰好钳到上限。
  it('E234 manifest 拉取有界并发(峰值在途 ≤ MAX_MANIFEST_FETCH_CONCURRENCY)', async () => {
    const N = 50; // 远大于上限(12),不限并发则会同时发起 50 个
    const ids = Array.from({ length: N }, (_, i) => `p${String(i).padStart(3, '0')}`);
    fetchIndex.mockResolvedValue(ids.map((id) => entry(id)));
    getMgr.mockReturnValue(fakeMgr(ids.map((id) => ({ id, version: '0.1.0' }))));

    let inFlight = 0;
    let maxInFlight = 0;
    const releasers: (() => void)[] = [];
    fetchManifest.mockImplementation((e: MarketplaceEntry) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<RemoteManifestSnapshot>((res) => {
        releasers.push(() => {
          inFlight -= 1;
          res(manifest(e.id, '0.1.0'));
        });
      });
    });

    const p = useUpdateStore.getState().refresh();
    // 逐个放行在途 fetch:每放行一个,池中空出的 worker 会启动下一个(push 新 releaser)。
    let released = 0;
    while (released < N) {
      await vi.waitFor(() => {
        if (releasers.length <= released) throw new Error('等待下一个 fetch 启动');
      });
      releasers[released]!();
      released += 1;
      await Promise.resolve(); // 让池调度下一个
    }
    await p;

    // 峰值在途恰好钳到上限(N > 上限,池一开始就填满 worker)。
    expect(maxInFlight).toBe(MAX_MANIFEST_FETCH_CONCURRENCY);
    // 全部 50 个最终都拉取过(单失败不影响其它的 allSettled 语义保留)。
    expect(fetchManifest).toHaveBeenCalledTimes(N);
  });

  it('refresh 结果与当前相同(仍无可用更新)→ 不通知订阅者', async () => {
    let release: () => void = () => {};
    fetchIndex.mockReturnValue(
      new Promise<MarketplaceEntry[]>((resolve) => {
        release = () => resolve([]);
      }),
    );
    getMgr.mockReturnValue(fakeMgr([{ id: 'a', version: '0.1.0' }]));
    const listener = vi.fn();
    const unsubscribe = useUpdateStore.subscribe(listener);

    try {
      const p = useUpdateStore.getState().refresh();

      expect(listener).not.toHaveBeenCalled();
      release();
      await p;
    } finally {
      unsubscribe();
    }
  });
});
