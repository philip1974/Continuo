// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const coApiMocks = vi.hoisted(() => ({
  pluginFsRaw: {
    _registerPlugin: vi.fn().mockResolvedValue({
      token: 'test-token',
      generation: 1,
    }),
    _unregisterPlugin: vi.fn().mockResolvedValue(undefined),
    readFile: vi.fn().mockResolvedValue('mock content'),
    writeFile: vi.fn().mockResolvedValue(undefined),
    listDir: vi.fn().mockResolvedValue([]),
    stat: vi.fn().mockResolvedValue({
      size: 0,
      mtimeMs: 0,
      isFile: true,
      isDirectory: false,
      isSymlink: false,
    }),
    lstat: vi.fn().mockResolvedValue({
      size: 0,
      mtimeMs: 0,
      isFile: true,
      isDirectory: false,
      isSymlink: false,
    }),
    realpath: vi.fn(async (p: string) => p),
    mkdir: vi.fn().mockResolvedValue(undefined),
    rename: vi.fn().mockResolvedValue(undefined),
    rm: vi.fn().mockResolvedValue(undefined),
    cp: vi.fn().mockResolvedValue(undefined),
    readGitBlob: vi.fn().mockResolvedValue(new Uint8Array()),
    atomicReplaceWithinScope: vi.fn().mockResolvedValue(undefined),
    requestScope: vi.fn().mockResolvedValue('grant'),
    _scopeDecision: vi.fn().mockResolvedValue(undefined),
    onScopeRequestCancelled: vi.fn(() => () => {}),
    onScopeRequest: vi.fn(() => () => {}),
  },
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    pluginFsRaw: coApiMocks.pluginFsRaw,
  },
}));

import { Plugin } from '../../plugins/Plugin';
import {
  selectPluginDirs,
  PluginManager,
  type ManagerHost,
  type PluginDirInfo,
} from '../../plugins/PluginManager';
import { createTestCoApp } from '../../plugins/test-utils';
import { InMemoryPermissionStore } from '../../plugins/testing/in-memory-stores';

const fakeApp = createTestCoApp('1.0.0');

// ── 测试夹具:可控的 ManagerHost mock ──────────────────

interface MockHostState {
  dirs: PluginDirInfo[];
  enabled: Set<string>;
  modules: Map<string, unknown>;
  enabledWritten: Set<string>;
  /** v4.6 卸载:记下被请求删的 id;调用方决定要不要从 dirs 同步删. */
  removed?: string[];
}

function makeHost(state: MockHostState): ManagerHost {
  return {
    listPluginDirs: () => state.dirs,
    readEnabledIds: () => state.enabled,
    // 数据安全:enable/disable 走 main 端 delta 写(mutateEnabledId),mock 在内存里做
    // 同样的 read-modify-write(对 state.enabled 加/删 id),复现主进程 setEnabledId 行为。
    mutateEnabledId: (id, enabled) => {
      const next = new Set(state.enabled);
      if (enabled) next.add(id);
      else next.delete(id);
      state.enabled = next;
      state.enabledWritten = next;
    },
    importModule: async (url) => {
      const mod = state.modules.get(url);
      if (!mod) throw new Error(`module ${url} not registered`);
      return mod;
    },
    removePluginDir: async (id) => {
      (state.removed ??= []).push(id);
      state.dirs = state.dirs.filter((d) => d.id !== id);
    },
  };
}

function manifestText(
  id: string,
  extra: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    id,
    name: id,
    version: '0.1.0',
    ...extra,
  });
}

class GoodPlugin extends Plugin {
  static instances: GoodPlugin[] = [];
  static loaded: string[] = [];
  static unloaded: string[] = [];
  onload() {
    GoodPlugin.instances.push(this);
    GoodPlugin.loaded.push(this.manifest.id);
  }
  onunload() {
    GoodPlugin.unloaded.push(this.manifest.id);
  }
}

class FailingOnloadPlugin extends Plugin {
  onload() {
    throw new Error('boom in onload');
  }
}

beforeEach(() => {
  GoodPlugin.instances = [];
  GoodPlugin.loaded = [];
  GoodPlugin.unloaded = [];
  vi.clearAllMocks();
  coApiMocks.pluginFsRaw._registerPlugin.mockResolvedValue({
    token: 'test-token',
    generation: 1,
  });
  coApiMocks.pluginFsRaw._unregisterPlugin.mockResolvedValue(undefined);
});

// ── init:扫描 + 激活 ──────────────────────────────────

describe('init 扫描与激活', () => {
  it('enabled 插件被激活,disabled 被发现但不激活', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
        { id: 'b', manifestText: manifestText('b'), moduleUrl: 'mod://b' },
      ],
      enabled: new Set(['a']),
      modules: new Map([
        ['mod://a', { default: GoodPlugin }],
        ['mod://b', { default: GoodPlugin }],
      ]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual(['a']);
    const list = mgr.listAll();
    expect(list.find((x) => x.id === 'a')?.status).toBe('enabled');
    expect(list.find((x) => x.id === 'b')?.status).toBe('disabled');
  });

  it('listAll 构造快照时不通过 Array.from(values).map 生成中间数组', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
        { id: 'b', manifestText: manifestText('b'), moduleUrl: 'mod://b' },
      ],
      enabled: new Set(['a']),
      modules: new Map([
        ['mod://a', { default: GoodPlugin }],
        ['mod://b', { default: GoodPlugin }],
      ]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();

    const arrayFromSpy = vi.spyOn(Array, 'from');
    let list: ReturnType<PluginManager['listAll']>;
    try {
      list = mgr.listAll();
      expect(arrayFromSpy).not.toHaveBeenCalled();
    } finally {
      arrayFromSpy.mockRestore();
    }
    expect(PluginManager.prototype.listAll.toString()).not.toContain(
      'list.push(',
    );
    expect(list!.map((x) => x.id)).toEqual(['a', 'b']);
    expect(list!.find((x) => x.id === 'a')?.status).toBe('enabled');
    expect(list!.find((x) => x.id === 'b')?.status).toBe('disabled');
  });

  it('无权限声明 fallback 复用稳定空 permissions 数组', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/plugins/PluginManager.ts'),
      'utf-8',
    );

    expect(src).toContain('EMPTY_PLUGIN_PERMISSIONS');
    expect(src).not.toContain('entry.manifest.permissions ?? []');
  });

  it('listAll 非空状态复用快照,插件状态变化后失效重建', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();

    const first = mgr.listAll();
    expect(first).toBe(mgr.listAll());
    expect(first[0]?.status).toBe('enabled');

    await mgr.disable('a');
    const disabled = mgr.listAll();
    expect(disabled).not.toBe(first);
    expect(disabled).toBe(mgr.listAll());
    expect(disabled[0]?.status).toBe('disabled');

    await mgr.enable('a');
    const enabledAgain = mgr.listAll();
    expect(enabledAgain).not.toBe(disabled);
    expect(enabledAgain[0]?.status).toBe('enabled');
  });

  // 设置页覆盖更新文案据此判断热重载后是否重新激活:失败但仍有启用意图 → 有;禁用 → 无。
  // 订阅回调在激活过程中读 listAll 后,启用意图随后置位也要让快照失效(否则读到陈旧的「无意图」)。
  it('listAll 暴露启用意图:启用中 / 失败但有意图 → enabledIntent;禁用 → 无;变化即失效快照', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
        { id: 'b', manifestText: manifestText('b'), moduleUrl: 'mod://b' },
      ],
      enabled: new Set(['a', 'b']),
      modules: new Map<string, unknown>([
        ['mod://a', { default: GoodPlugin }],
        ['mod://b', { default: FailingOnloadPlugin }],
      ]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    mgr.subscribe(() => void mgr.listAll());
    await mgr.init();
    const item = (id: string) => mgr.listAll().find((x) => x.id === id);
    expect(item('a')).toMatchObject({ status: 'enabled', enabledIntent: true });
    expect(item('b')).toMatchObject({ status: 'failed', enabledIntent: true });

    await mgr.disable('a');
    expect(item('a')?.status).toBe('disabled');
    expect(item('a')?.enabledIntent).toBeUndefined();

    await mgr.enable('a');
    expect(item('a')).toMatchObject({ status: 'enabled', enabledIntent: true });
  });

  // UI(设置页插件列表 / Marketplace 已装集合)订阅列表变化,不再每秒轮询 listAll。
  it('subscribe:列表每次变化都通知,通知时 listAll 已是新快照;取消订阅后不再通知', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    const seen: Array<string | undefined> = [];
    const unsubscribe = mgr.subscribe(() => {
      seen.push(mgr.listAll()[0]?.status);
    });

    await mgr.init();
    expect(seen.at(-1)).toBe('enabled'); // init 异步完成后的迟到入表也会通知

    await mgr.disable('a');
    expect(seen.at(-1)).toBe('disabled');

    const count = seen.length;
    unsubscribe();
    await mgr.enable('a');
    expect(seen.length).toBe(count);
  });

  it('listAll 空插件状态复用稳定空列表', () => {
    const stateA: MockHostState = {
      dirs: [],
      enabled: new Set(),
      modules: new Map(),
      enabledWritten: new Set(),
    };
    const stateB: MockHostState = {
      dirs: [],
      enabled: new Set(),
      modules: new Map(),
      enabledWritten: new Set(),
    };
    const a = new PluginManager(fakeApp, makeHost(stateA));
    const b = new PluginManager(fakeApp, makeHost(stateB));

    const empty = a.listAll();

    expect(empty).toEqual([]);
    expect(a.listAll()).toBe(empty);
    expect(b.listAll()).toBe(empty);
  });

  it('manifest 解析失败 → 跳过 + warn,不影响其它', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const state: MockHostState = {
      dirs: [
        { id: 'bad', manifestText: 'not json {', moduleUrl: 'mod://bad' },
        { id: 'good', manifestText: manifestText('good'), moduleUrl: 'mod://good' },
      ],
      enabled: new Set(['bad', 'good']),
      modules: new Map([['mod://good', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual(['good']);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('插件 onload 抛错 → 计入 failures,其它继续', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const state: MockHostState = {
      dirs: [
        { id: 'fails', manifestText: manifestText('fails'), moduleUrl: 'mod://fails' },
        { id: 'ok', manifestText: manifestText('ok'), moduleUrl: 'mod://ok' },
      ],
      enabled: new Set(['fails', 'ok']),
      modules: new Map([
        ['mod://fails', { default: FailingOnloadPlugin }],
        ['mod://ok', { default: GoodPlugin }],
      ]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual(['ok']);
    const list = mgr.listAll();
    expect(list.find((x) => x.id === 'fails')?.status).toBe('failed');
    expect(list.find((x) => x.id === 'ok')?.status).toBe('enabled');
    warn.mockRestore();
  });

  it('minLMVersion 不兼容 → 跳过激活', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const state: MockHostState = {
      dirs: [
        {
          id: 'newer',
          manifestText: manifestText('newer', { minLMVersion: '99.0.0' }),
          moduleUrl: 'mod://newer',
        },
      ],
      enabled: new Set(['newer']),
      modules: new Map([['mod://newer', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual([]);
    warn.mockRestore();
  });

  it('激活顺序按 dirs 顺序稳定', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'z', manifestText: manifestText('z'), moduleUrl: 'mod://z' },
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
        { id: 'm', manifestText: manifestText('m'), moduleUrl: 'mod://m' },
      ],
      enabled: new Set(['z', 'a', 'm']),
      modules: new Map([
        ['mod://z', { default: GoodPlugin }],
        ['mod://a', { default: GoodPlugin }],
        ['mod://m', { default: GoodPlugin }],
      ]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual(['z', 'a', 'm']);
  });
});

// ── enable / disable ─────────────────────────────────

describe('enable / disable 动态', () => {
  it('disable 已激活插件 → 调 _deactivate + 写 enabled.json', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    await mgr.disable('a');
    expect(GoodPlugin.unloaded).toEqual(['a']);
    expect([...state.enabledWritten]).toEqual([]);
    expect(mgr.listAll().find((x) => x.id === 'a')?.status).toBe('disabled');
  });

  it('enable disabled 插件 → load + activate + 写 enabled.json', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
      ],
      enabled: new Set(),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual([]);
    await mgr.enable('a');
    expect(GoodPlugin.loaded).toEqual(['a']);
    expect([...state.enabledWritten]).toEqual(['a']);
  });

  // race(R101):生命周期串行链(withLifecycleLock→runSerialPerKey)排空后必须删除 lifecycleLocks
  // 条目,否则 Map 随操作过的不同插件 id 单调增长 = 内存泄漏。
  it('生命周期链排空后回收 lifecycleLocks 条目(不随 id 单调增长)', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
        { id: 'b', manifestText: manifestText('b'), moduleUrl: 'mod://b' },
      ],
      enabled: new Set(),
      modules: new Map([
        ['mod://a', { default: GoodPlugin }],
        ['mod://b', { default: GoodPlugin }],
      ]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    const locks = (mgr as unknown as { lifecycleLocks: Map<string, unknown> })
      .lifecycleLocks;
    await mgr.enable('a');
    await mgr.enable('b');
    await Promise.resolve(); // cleanup 微任务
    expect(locks.size).toBe(0); // 两 id 链排空后全回收
  });

  // 数据安全(复查 P1):_enabled.json 读失败(IO 错误)时 host.readEnabledIds 现传播
  // 异常。init 须降级(不崩、不激活、不写),避免启动因一次读错误崩溃。
  it('host.readEnabledIds 读失败 → init 降级不崩(不激活、不写)', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
      ],
      enabled: new Set(),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const failingHost: ManagerHost = {
      ...makeHost(state),
      readEnabledIds: async () => {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    };
    const mgr = new PluginManager(fakeApp, failingHost);

    // init 读失败 → 降级,不抛、不激活任何插件
    await expect(mgr.init()).resolves.toBeUndefined();
    expect(GoodPlugin.loaded).toEqual([]);
  });

  // 数据安全(复查 P1/P2):enable/disable 走 main 端 delta 写(host.mutateEnabledId)。
  // 主进程 setEnabledId 在串行链内 RMW;读/写失败时 mutateEnabledId reject → enable 须 reject
  // (失败可见),不再静默 resolve 让用户以为已切换但盘未写。跨窗口无 lost update 的串行性由
  // 主进程 setEnabledId 测试覆盖(见 electron/main/__tests__/plugins-enabled-mutate.test.ts)。
  it('host.mutateEnabledId 持久化失败 → enable 抛(不静默报成功)', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
      ],
      enabled: new Set(),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const failingHost: ManagerHost = {
      ...makeHost(state),
      mutateEnabledId: async () => {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    };
    const mgr = new PluginManager(fakeApp, failingHost);
    await mgr.init();
    await expect(mgr.enable('a')).rejects.toThrow();
  });

  it('并发 enable 不同插件 → 都经 delta 写落盘启用(renderer 转发两个 delta)', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
        { id: 'b', manifestText: manifestText('b'), moduleUrl: 'mod://b' },
      ],
      enabled: new Set(),
      modules: new Map([
        ['mod://a', { default: GoodPlugin }],
        ['mod://b', { default: GoodPlugin }],
      ]),
      enabledWritten: new Set(),
    };
    // renderer 不再整表 RMW,只对每个 id 发 mutateEnabledId(id, true) delta;两个 delta
    // 各自应用,无相互覆盖。跨窗口竞态(两个 PluginManager 各自 RMW)的真正修复在主进程
    // setEnabledId 串行链,由 plugins-enabled-mutate.test.ts 覆盖。
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();

    await Promise.all([mgr.enable('a'), mgr.enable('b')]);

    expect([...state.enabled].sort()).toEqual(['a', 'b']);
  });

  it('enable 不存在的 id → 抛错', async () => {
    const state: MockHostState = {
      dirs: [],
      enabled: new Set(),
      modules: new Map(),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    await expect(mgr.enable('nope')).rejects.toThrow(/not found/i);
  });

  it('重复 enable 已激活 → 幂等', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual(['a']);
    await mgr.enable('a');
    expect(GoodPlugin.loaded).toEqual(['a']); // 不重复 load
  });
});

// ── v4.3 reload ────────────────────────────────────────

describe('reload(id)', () => {
  // 重复 manifest.id 时启动与热重载选同一目录:同一准入(manifest schema + minLMVersion)与同一偏好规则。
  it('selectPluginDirs:先准入再选目录 —— 同名目录不合格时选其它合格目录;坏 manifest / 版本不兼容不参选', () => {
    const dirs: PluginDirInfo[] = [
      { id: 'bad', manifestText: 'not json', moduleUrl: 'mod://bad' },
      { id: 'r', manifestText: manifestText('r', { minLMVersion: '99.0.0' }), moduleUrl: 'mod://r' },
      { id: 'r-old', manifestText: manifestText('r'), moduleUrl: 'mod://r-old' },
    ];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const chosen = selectPluginDirs(dirs, '1.0.0');
    warn.mockRestore();
    expect(chosen.get('r')?.dir).toBe(dirs[2]);
    expect([...chosen.keys()]).toEqual(['r']);
  });

  it('启用中插件 reload → _deactivate + 重 activate(用最新 mainText)', async () => {
    let mainText = 'old';
    class TrackPlugin extends Plugin {
      static loaded: string[] = [];
      static unloaded: string[] = [];
      onload() {
        TrackPlugin.loaded.push(`${this.manifest.id}:${mainText}`);
      }
      onunload() {
        TrackPlugin.unloaded.push(this.manifest.id);
      }
    }
    TrackPlugin.loaded = [];
    TrackPlugin.unloaded = [];

    const state: MockHostState = {
      dirs: [
        {
          id: 'r',
          manifestText: manifestText('r'),
          moduleUrl: 'mod://r',
        },
      ],
      enabled: new Set(['r']),
      modules: new Map([['mod://r', { default: TrackPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(TrackPlugin.loaded).toEqual(['r:old']);

    // 模拟磁盘上的代码改了:更新 main text + 让 import 拿到新版本
    mainText = 'new';
    await mgr.reload('r');
    expect(TrackPlugin.unloaded).toEqual(['r']);
    expect(TrackPlugin.loaded).toEqual(['r:old', 'r:new']);
  });

  // race(R77):reload 据「用户启用意图」而非瞬时 status 判重激活。连续热重载中先读到坏
  // manifest 把已启用插件置 'failed',文件修好再 reload 时不能因 status 非 'enabled' 就停用。
  it('R77 reload 遇瞬时坏 manifest 置 failed,修好后再 reload 仍按启用意图重激活', async () => {
    const state: MockHostState = {
      dirs: [{ id: 'r', manifestText: manifestText('r'), moduleUrl: 'mod://r' }],
      enabled: new Set(['r']),
      modules: new Map([['mod://r', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(mgr.listAll().find((x) => x.id === 'r')?.status).toBe('enabled');

    // 1) 热重载读到半写入 manifest:JSON 合法、id 对(故 reload 能 find 到),但缺 name/version
    // → parseManifest 失败 → 已启用插件被置 'failed'(先 deactivate)。
    state.dirs[0] = { ...state.dirs[0]!, manifestText: JSON.stringify({ id: 'r' }) };
    await mgr.reload('r');
    expect(mgr.listAll().find((x) => x.id === 'r')?.status).toBe('failed');

    // 2) 文件修好再次 reload → 按用户启用意图重激活,而非因瞬时坏快照推断成 disabled。
    state.dirs[0] = { ...state.dirs[0]!, manifestText: manifestText('r') };
    await mgr.reload('r');
    expect(mgr.listAll().find((x) => x.id === 'r')?.status).toBe('enabled');
  });

  it('并发 reload 同 id → 串行,不泄漏 fs token、不留僵尸实例(topic49 第九轮 P1-Y)', async () => {
    // 根因:enable/disable/reload 无 per-id 锁。reload 由 mtime watcher 每 2s
    // fire-and-forget + 用户操作易并发同 id。旧实现两次 reload 交错时,先发的
    // activateEntry resume 后用旧 token 覆盖 entry.pluginFsToken → 新 token 永不
    // _unregisterPlugin(泄漏)+ 留双激活僵尸实例。加 withLifecycleLock 串行化后,
    // register/unregister 与 onload/onunload 必须配平(只余最后一个活实例)。
    const state: MockHostState = {
      dirs: [{ id: 'c', manifestText: manifestText('c'), moduleUrl: 'mod://c' }],
      enabled: new Set(['c']),
      modules: new Map([['mod://c', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual(['c']); // init 激活一次

    // 同时打两发 reload(模拟 watcher + 用户操作并发命中同 id)
    await Promise.all([mgr.reload('c'), mgr.reload('c')]);

    const regs = coApiMocks.pluginFsRaw._registerPlugin.mock.calls.length;
    const unregs = coApiMocks.pluginFsRaw._unregisterPlugin.mock.calls.length;
    // 恰好一个活实例:每次 (de)activate 配平,无 token 泄漏
    expect(regs - unregs).toBe(1);
    // 实例配平:无僵尸(每个 onload 都有对应 onunload,除最后一个活实例)
    expect(GoodPlugin.loaded.length - GoodPlugin.unloaded.length).toBe(1);
    // 最终仍 enabled 且只剩一个活实例
    expect(mgr.listAll().find((x) => x.id === 'c')?.status).toBe('enabled');
  });

  // 激活路径上 try 之外的步骤(注册 plugin-fs token、权限门)抛错,此前直接冒出 activateEntry:
  // init 整体 reject(后面的插件不进列表),当前插件停在 status='enabled' 但没有实例的半激活态
  //(既关不掉也开不了)。
  it('某插件激活时 _registerPlugin 抛错 → 该插件落 failed 并带错误;其余插件照常加载', async () => {
    coApiMocks.pluginFsRaw._registerPlugin
      .mockRejectedValueOnce(new Error('main IPC unavailable'))
      .mockResolvedValue({ token: 'test-token' });
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
        { id: 'b', manifestText: manifestText('b'), moduleUrl: 'mod://b' },
      ],
      enabled: new Set(['a', 'b']),
      modules: new Map([
        ['mod://a', { default: GoodPlugin }],
        ['mod://b', { default: GoodPlugin }],
      ]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(mgr.init()).resolves.toBeUndefined();
    } finally {
      warn.mockRestore();
    }

    const a = mgr.listAll().find((x) => x.id === 'a');
    expect(a?.status).toBe('failed');
    expect(a?.error?.message).toContain('main IPC unavailable');
    expect(mgr.listAll().find((x) => x.id === 'b')?.status).toBe('enabled');
    expect(GoodPlugin.loaded).toEqual(['b']);
  });

  it('init 激活挂起期间并发 reload 同 id → 串行不泄漏 token(第十一轮:init 也走锁)', async () => {
    // 根因:init() 的激活循环旧实现直接调 activateEntry **不走** withLifecycleLock,
    // 而 activateEntry 在 ensureAuthorized/importModule 处 await(权限弹窗可挂数秒)。
    // main-app 紧接 void init() 就接线 mtime watcher 的 onChanged→reload(走锁)。
    // 激活挂起期间被改动文件触发的 reload 拿到空锁并发执行 → 与 reload P1-Y 同源的
    // token 泄漏/双激活。把 init 的 activateEntry 也包进锁后,两者串行、配平。
    let releaseImport!: () => void;
    const gate = new Promise<void>((res) => {
      releaseImport = res;
    });
    let firstImport = true;
    const state: MockHostState = {
      dirs: [{ id: 'c', manifestText: manifestText('c'), moduleUrl: 'mod://c' }],
      enabled: new Set(['c']),
      modules: new Map([['mod://c', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const host = makeHost(state);
    const baseImport = host.importModule;
    host.importModule = async (url: string) => {
      if (firstImport) {
        firstImport = false;
        await gate; // 暂停 init 的 activateEntry,模拟权限弹窗挂起
      }
      return baseImport(url);
    };
    const mgr = new PluginManager(fakeApp, host);

    const initP = mgr.init();
    // 等 init 进入 activateEntry 的 importModule await(firstImport 翻 false)
    await vi.waitFor(() => expect(firstImport).toBe(false));
    // 此刻 init 激活挂起 → mtime watcher 触发同 id reload
    const reloadP = mgr.reload('c');
    releaseImport();
    await Promise.all([initP, reloadP]);

    const regs = coApiMocks.pluginFsRaw._registerPlugin.mock.calls.length;
    const unregs = coApiMocks.pluginFsRaw._unregisterPlugin.mock.calls.length;
    expect(regs - unregs).toBe(1); // 无 token 泄漏
    expect(GoodPlugin.loaded.length - GoodPlugin.unloaded.length).toBe(1); // 无僵尸
    expect(mgr.listAll().find((x) => x.id === 'c')?.status).toBe('enabled');
  });

  it('disabled 插件 reload → 仍 disabled,只换 dirInfo 不激活', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'd', manifestText: manifestText('d'), moduleUrl: 'mod://d' },
      ],
      enabled: new Set(),
      modules: new Map([['mod://d', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual([]);
    await mgr.reload('d');
    expect(GoodPlugin.loaded).toEqual([]); // 仍未激活
    expect(mgr.listAll().find((x) => x.id === 'd')?.status).toBe('disabled');
  });

  it('插件已从 plugins 目录移除 → 抛 PLUGIN_DIR_MISSING(界面按 code 本地化,不显示英文原文)', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'g', manifestText: manifestText('g'), moduleUrl: 'mod://g' },
      ],
      enabled: new Set(['g']),
      modules: new Map([['mod://g', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    state.dirs = []; // 模拟磁盘删了
    await expect(mgr.reload('g')).rejects.toThrow(/no longer exists/i);
    await expect(mgr.reload('g')).rejects.toMatchObject({ code: 'PLUGIN_DIR_MISSING' });
  });

  it('不存在的 id → 抛错', async () => {
    const state: MockHostState = {
      dirs: [],
      enabled: new Set(),
      modules: new Map(),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    await expect(mgr.reload('nope')).rejects.toThrow(/not found/i);
  });

  it('reload 不变更 enabled.json', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'k', manifestText: manifestText('k'), moduleUrl: 'mod://k' },
      ],
      enabled: new Set(['k']),
      modules: new Map([['mod://k', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    state.enabledWritten = new Set();
    await mgr.reload('k');
    expect(state.enabledWritten.size).toBe(0);
  });

  // 热重载与启动走同一准入:新版本要求更高的 app 版本 → 热重载不激活(启动同样跳过),条目标为失败。
  it('reload 读到 minLMVersion 不兼容的 manifest → 不激活,条目 failed(与启动同一准入)', async () => {
    const state: MockHostState = {
      dirs: [{ id: 'k', manifestText: manifestText('k'), moduleUrl: 'mod://k' }],
      enabled: new Set(['k']),
      modules: new Map([
        ['mod://k', { default: GoodPlugin }],
        ['mod://k2', { default: GoodPlugin }],
      ]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual(['k']);
    state.dirs = [
      { id: 'k', manifestText: manifestText('k', { minLMVersion: '99.0.0' }), moduleUrl: 'mod://k2' },
    ];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await mgr.reload('k');
    warn.mockRestore();
    const item = mgr.listAll().find((p) => p.id === 'k');
    expect(item?.status).toBe('failed');
    expect(item?.error?.code).toBe('INCOMPATIBLE_VERSION');
    expect(GoodPlugin.loaded).toEqual(['k']); // 新版本没有被激活
    expect(GoodPlugin.unloaded).toEqual(['k']); // 旧实例已拆
  });

  it('reload 与 init 对重复 id 选同一目录:同名目录不兼容时两者都选另一个合格目录', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'k', manifestText: manifestText('k', { minLMVersion: '99.0.0' }), moduleUrl: 'mod://k' },
        { id: 'k-old', manifestText: manifestText('k'), moduleUrl: 'mod://k-old' },
      ],
      enabled: new Set(['k']),
      modules: new Map([
        ['mod://k', { default: GoodPlugin }],
        ['mod://k-old', { default: GoodPlugin }],
      ]),
      enabledWritten: new Set(),
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const imported: string[] = [];
    const base = makeHost(state);
    const mgr = new PluginManager(fakeApp, {
      ...base,
      importModule: async (url: string) => {
        imported.push(url);
        return base.importModule(url);
      },
    });
    await mgr.init();
    await mgr.reload('k');
    warn.mockRestore();
    expect(mgr.listAll().find((p) => p.id === 'k')?.status).toBe('enabled');
    expect(mgr.listAll()).toHaveLength(1);
    expect(imported).toEqual(['mod://k-old', 'mod://k-old']); // init 与 reload 都激活 k-old
  });
});

// ── v4.6 uninstall ─────────────────────────────────────

describe('uninstall(id)', () => {
  it('启用中插件 uninstall → 先 _deactivate 再删目录,从 listAll 消失', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'u', manifestText: manifestText('u'), moduleUrl: 'mod://u' },
      ],
      enabled: new Set(['u']),
      modules: new Map([['mod://u', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual(['u']);

    await mgr.uninstall('u');

    expect(GoodPlugin.unloaded).toEqual(['u']);
    expect(state.removed).toEqual(['u']);
    expect(mgr.listAll().find((x) => x.id === 'u')).toBeUndefined();
    expect([...state.enabledWritten]).toEqual([]); // disable 已写空
  });

  it('disabled 插件 uninstall → 直接删,不调 _deactivate', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'd', manifestText: manifestText('d'), moduleUrl: 'mod://d' },
      ],
      enabled: new Set(),
      modules: new Map([['mod://d', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    await mgr.uninstall('d');
    expect(GoodPlugin.unloaded).toEqual([]);
    expect(state.removed).toEqual(['d']);
    expect(mgr.listAll()).toEqual([]);
  });

  it('不存在的 id → 抛错,不调 removePluginDir', async () => {
    const state: MockHostState = {
      dirs: [],
      enabled: new Set(),
      modules: new Map(),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    await expect(mgr.uninstall('nope')).rejects.toThrow(/not found/i);
    // 带 code:界面按 errors.PLUGIN_NOT_FOUND 本地化(同一插件被并发卸载 / 启用时不显示英文原文)。
    for (const op of [() => mgr.uninstall('nope'), () => mgr.enable('nope'), () => mgr.disable('nope'), () => mgr.reload('nope')]) {
      await expect(op()).rejects.toMatchObject({ code: 'PLUGIN_NOT_FOUND' });
    }
    expect(state.removed).toBeUndefined();
  });

  it('host 未实现 removePluginDir → 抛 NOT_SUPPORTED', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'x', manifestText: manifestText('x'), moduleUrl: 'mod://x' },
      ],
      enabled: new Set(),
      modules: new Map([['mod://x', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const baseHost = makeHost(state);
    const host: ManagerHost = {
      listPluginDirs: baseHost.listPluginDirs,
      readEnabledIds: baseHost.readEnabledIds,
      mutateEnabledId: baseHost.mutateEnabledId,
      importModule: baseHost.importModule,
      // intentionally omit removePluginDir
    };
    const mgr = new PluginManager(fakeApp, host);
    await mgr.init();
    await expect(mgr.uninstall('x')).rejects.toMatchObject({
      code: 'NOT_SUPPORTED',
    });
  });

  it('uninstall 后再 enable 同 id → 抛 not found(entries 已删)', async () => {
    const state: MockHostState = {
      dirs: [
        { id: 'g', manifestText: manifestText('g'), moduleUrl: 'mod://g' },
      ],
      enabled: new Set(),
      modules: new Map([['mod://g', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    await mgr.uninstall('g');
    await expect(mgr.enable('g')).rejects.toThrow(/not found/i);
  });
});

// ── v3.4 权限门 ────────────────────────────────────────

describe('权限门 ensureAuthorized 集成', () => {
  it('manifest 无 permissions → 不调 promptFn,直接激活', async () => {
    const promptFn = vi.fn();
    const state: MockHostState = {
      dirs: [
        { id: 'a', manifestText: manifestText('a'), moduleUrl: 'mod://a' },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const host: ManagerHost = {
      ...makeHost(state),
      permissionStore: new InMemoryPermissionStore(),
      promptFn,
    };
    const mgr = new PluginManager(fakeApp, host);
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual(['a']);
    expect(promptFn).not.toHaveBeenCalled();
  });

  it('manifest 含 permissions + 用户全授 → 激活', async () => {
    const state: MockHostState = {
      dirs: [
        {
          id: 'a',
          manifestText: manifestText('a', { permissions: ['fs', 'network'] }),
          moduleUrl: 'mod://a',
        },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const host: ManagerHost = {
      ...makeHost(state),
      permissionStore: new InMemoryPermissionStore(),
      promptFn: async (_pid, perms) => [...perms],
    };
    const mgr = new PluginManager(fakeApp, host);
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual(['a']);
  });

  it('manifest 含 permissions + 用户全拒 → 标 failed,不激活', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const state: MockHostState = {
      dirs: [
        {
          id: 'a',
          manifestText: manifestText('a', { permissions: ['fs', 'shell'] }),
          moduleUrl: 'mod://a',
        },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const host: ManagerHost = {
      ...makeHost(state),
      permissionStore: new InMemoryPermissionStore(),
      promptFn: async () => [], // 全拒
    };
    const mgr = new PluginManager(fakeApp, host);
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual([]);
    const list = mgr.listAll();
    const entry = list.find((x) => x.id === 'a');
    expect(entry?.status).toBe('failed');
    // i18n(I4):error 改结构化 {code, message}
    expect(entry?.error?.code).toBe('PERMISSION_DENIED');
    warn.mockRestore();
  });

  it('v5 partial grant:用户授部分 → status=enabled + entry.warning,plugin 仍激活', async () => {
    const state: MockHostState = {
      dirs: [
        {
          id: 'a',
          manifestText: manifestText('a', { permissions: ['fs', 'network'] }),
          moduleUrl: 'mod://a',
        },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const host: ManagerHost = {
      ...makeHost(state),
      permissionStore: new InMemoryPermissionStore(),
      promptFn: async () => ['fs'] as never, // 只授 fs
    };
    const mgr = new PluginManager(fakeApp, host);
    await mgr.init();
    expect(GoodPlugin.loaded).toEqual(['a']); // 仍激活
    const item = mgr.listAll()[0]!;
    expect(item.status).toBe('enabled');
    // i18n(I3):warning 改结构化 {code, params},manager 不再拼可见文本(renderer 经
    // catalog 渲染,避免中文泄漏到 en/ko 且随 locale 响应)。
    expect(item.warning?.code).toBe('plugins_tab.warning.partial_grant');
    expect(item.warning?.params?.granted).toBe('fs'); // 只授 fs
    expect(item.warning?.params?.denied).toBe('network'); // 未授 network
    expect(item.error).toBeUndefined();
  });

  it.each([
    ['拒绝', [] as string[], 'failed'],
    ['授予', ['fs'], 'enabled'],
  ] as const)('授权弹窗未答复期间列表项带 grantPending(不能据 enabled 显示「已启用」);%s后清除并通知', async (_l, answer, final) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let answerPrompt!: (granted: readonly string[]) => void;
    const state: MockHostState = {
      dirs: [{ id: 'a', manifestText: manifestText('a', { permissions: ['fs'] }), moduleUrl: 'mod://a' }],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const host: ManagerHost = {
      ...makeHost(state),
      permissionStore: new InMemoryPermissionStore(),
      promptFn: (() => new Promise((resolve) => (answerPrompt = resolve))) as never,
    };
    const mgr = new PluginManager(fakeApp, host);
    const seen: Array<{ status: string; grantPending?: true }> = [];
    mgr.subscribe(() => {
      const item = mgr.listAll()[0];
      if (item) seen.push({ status: item.status, ...(item.grantPending ? { grantPending: true as const } : {}) });
    });
    const init = mgr.init();
    await vi.waitFor(() => expect(answerPrompt).toBeDefined());
    expect(mgr.listAll()[0]).toMatchObject({ status: 'enabled', grantPending: true });
    answerPrompt(answer);
    await init;
    expect(mgr.listAll()[0]!.status).toBe(final);
    expect(mgr.listAll()[0]!.grantPending).toBeUndefined();
    // 结算后的通知里不出现「enabled 且无 grantPending」的中间态(拒绝时直接 failed)。
    const afterPending = seen.slice(seen.findIndex((s) => s.grantPending) + 1);
    expect(afterPending.length).toBeGreaterThan(0);
    if (final === 'failed') expect(afterPending.every((s) => s.status === 'failed')).toBe(true);
    warn.mockRestore();
  });

  it.each([
    ['模块加载失败', new Map<string, { default: typeof Plugin }>()],
    ['onload 抛错', new Map([['mod://a', { default: FailingOnloadPlugin }]])],
  ])('partial grant 后激活失败(%s)→ status=failed,不残留「部分授权」warning', async (_label, modules) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const state: MockHostState = {
      dirs: [
        {
          id: 'a',
          manifestText: manifestText('a', { permissions: ['fs', 'network'] }),
          moduleUrl: 'mod://a',
        },
      ],
      enabled: new Set(['a']),
      modules,
      enabledWritten: new Set(),
    };
    const host: ManagerHost = {
      ...makeHost(state),
      permissionStore: new InMemoryPermissionStore(),
      promptFn: async () => ['fs'] as never, // 只授 fs → 先设 partial-grant warning
    };
    const mgr = new PluginManager(fakeApp, host);
    await mgr.init();
    const item = mgr.listAll()[0]!;
    expect(item.status).toBe('failed');
    expect(item.error).toBeDefined();
    expect(item.warning).toBeUndefined();
    warn.mockRestore();
  });

  it('v5 partial grant 后用户改主意全授 → reload 时 warning 清空', async () => {
    const state: MockHostState = {
      dirs: [
        {
          id: 'a',
          manifestText: manifestText('a', { permissions: ['fs', 'network'] }),
          moduleUrl: 'mod://a',
        },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const store = new InMemoryPermissionStore();
    let calls = 0;
    const host: ManagerHost = {
      ...makeHost(state),
      permissionStore: store,
      // 第一次只授 fs(partial),后续 store 已有完整决策不会再 prompt
      promptFn: async () => {
        calls += 1;
        return calls === 1 ? (['fs'] as never) : ([] as never);
      },
    };
    const mgr = new PluginManager(fakeApp, host);
    await mgr.init();
    expect(mgr.listAll()[0]?.warning?.code).toBe(
      'plugins_tab.warning.partial_grant',
    );

    // 模拟用户在 PermissionEditorModal 改:授 network(已有 fs grant 不动,deny 翻 grant)
    await store.grant('a', ['network']);

    // reload 让权限重检
    await mgr.reload('a');
    expect(mgr.listAll()[0]?.warning).toBeUndefined();
    expect(mgr.listAll()[0]?.status).toBe('enabled');
  });

  // 权限编辑器保存 → main 广播 permissions-changed → handlePermissionsChanged:运行中插件的授权警告按当前授权重算
  // (撤销即时生效、插件不重启),否则行上「部分授权:已授 X」与实际授权不符。
  describe('授权变更(handlePermissionsChanged)重算警告', () => {
    async function partialSetup(): Promise<{ mgr: PluginManager; store: InMemoryPermissionStore; notified: () => number }> {
      const state: MockHostState = {
        dirs: [{ id: 'a', manifestText: manifestText('a', { permissions: ['clipboard', 'network'] }), moduleUrl: 'mod://a' }],
        enabled: new Set(['a']),
        modules: new Map([['mod://a', { default: GoodPlugin }]]),
        enabledWritten: new Set(),
      };
      const store = new InMemoryPermissionStore();
      const host: ManagerHost = { ...makeHost(state), permissionStore: store, promptFn: async () => ['clipboard'] as never };
      const mgr = new PluginManager(fakeApp, host);
      await mgr.init();
      expect(mgr.listAll()[0]?.warning?.params).toEqual({ granted: 'clipboard', denied: 'network' });
      let n = 0;
      mgr.subscribe(() => (n += 1));
      return { mgr, store, notified: () => n };
    }

    it('补授全部 → 警告清除并通知列表', async () => {
      const { mgr, store, notified } = await partialSetup();
      await store.grant('a', ['network']);
      await mgr.handlePermissionsChanged('a');
      expect(mgr.listAll()[0]?.warning).toBeUndefined();
      expect(mgr.listAll()[0]?.status).toBe('enabled');
      expect(notified()).toBeGreaterThan(0);
    });

    it('改成另一组部分授权 → 警告列出当前的已授 / 未授', async () => {
      const { mgr, store } = await partialSetup();
      await store.deny('a', ['clipboard']);
      await store.grant('a', ['network']);
      await mgr.handlePermissionsChanged('a');
      expect(mgr.listAll()[0]?.warning).toEqual({
        code: 'plugins_tab.warning.partial_grant',
        params: { granted: 'network', denied: 'clipboard' },
      });
    });

    it('全部撤销 → 不再说「已授」,改为所需权限已被拒绝(插件仍在运行)', async () => {
      const { mgr, store } = await partialSetup();
      await store.deny('a', ['clipboard', 'network']);
      await mgr.handlePermissionsChanged('a');
      const item = mgr.listAll()[0]!;
      expect(item.status).toBe('enabled');
      expect(item.warning).toEqual({ code: 'plugins_tab.error.permission_denied', params: { perms: 'clipboard, network' } });
    });

    it('因权限被拒而失败的插件:补授部分 → 原因只列仍未授予的;补授全部 → 提示点「启用」加载', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const state: MockHostState = {
        dirs: [{ id: 'a', manifestText: manifestText('a', { permissions: ['clipboard', 'network'] }), moduleUrl: 'mod://a' }],
        enabled: new Set(['a']),
        modules: new Map([['mod://a', { default: GoodPlugin }]]),
        enabledWritten: new Set(),
      };
      const store = new InMemoryPermissionStore();
      const host: ManagerHost = { ...makeHost(state), permissionStore: store, promptFn: async () => [] as never };
      const mgr = new PluginManager(fakeApp, host);
      await mgr.init();
      expect(mgr.listAll()[0]?.error?.params).toEqual({ perms: 'clipboard, network' });

      await store.grant('a', ['clipboard']);
      await mgr.handlePermissionsChanged('a');
      expect(mgr.listAll()[0]).toMatchObject({ status: 'failed', error: { code: 'PERMISSION_DENIED', params: { perms: 'network' } } });

      await store.grant('a', ['network']);
      await mgr.handlePermissionsChanged('a');
      expect(mgr.listAll()[0]).toMatchObject({ status: 'failed', error: { code: 'PERMISSION_DENIED', params: { perms: '' } } });
      expect(GoodPlugin.loaded).toEqual([]); // 补授不自动启动,仍由用户点「启用」
      await mgr.enable('a');
      expect(mgr.listAll()[0]?.status).toBe('enabled');
      warn.mockRestore();
    });
  });

  it('FAILED 重试 enable 成功 → entry.error 清空(不再渲染遗留红字)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const state: MockHostState = {
      dirs: [
        {
          id: 'a',
          manifestText: manifestText('a', { permissions: ['fs'] }),
          moduleUrl: 'mod://a',
        },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    let promptCalls = 0;
    const promptFn = vi.fn(async (_pid: string, perms: readonly string[]) => {
      promptCalls += 1;
      return promptCalls === 1 ? [] : [...perms];
    });
    const host: ManagerHost = {
      ...makeHost(state),
      permissionStore: new InMemoryPermissionStore(),
      promptFn: promptFn as never,
    };
    const mgr = new PluginManager(fakeApp, host);
    await mgr.init();
    // i18n(I4):error 改结构化 {code, message}
    expect(mgr.listAll()[0]?.error?.code).toBe('PERMISSION_DENIED');

    await mgr.enable('a');
    expect(mgr.listAll()[0]?.status).toBe('enabled');
    expect(mgr.listAll()[0]?.error).toBeUndefined();
    warn.mockRestore();
  });

  it('FAILED 重试 enable → 清掉旧 deny 重新 prompt(用户改主意)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const state: MockHostState = {
      dirs: [
        {
          id: 'a',
          manifestText: manifestText('a', { permissions: ['fs'] }),
          moduleUrl: 'mod://a',
        },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    let promptCalls = 0;
    const promptFn = vi.fn(async (_pid: string, perms: readonly string[]) => {
      promptCalls += 1;
      // 第一次拒,第二次授
      return promptCalls === 1 ? [] : [...perms];
    });
    const host: ManagerHost = {
      ...makeHost(state),
      permissionStore: new InMemoryPermissionStore(),
      promptFn: promptFn as never,
    };
    const mgr = new PluginManager(fakeApp, host);
    await mgr.init();
    expect(mgr.listAll()[0]?.status).toBe('failed');

    await mgr.enable('a');
    expect(promptCalls).toBe(2); // 重试时再 prompt 一次
    expect(GoodPlugin.loaded).toEqual(['a']);
    expect(mgr.listAll()[0]?.status).toBe('enabled');
    warn.mockRestore();
  });

  // 对齐 VSCode:非权限原因失败(onload 抛错 / 渲染出错)重试时,不再弹用户已明确拒绝的权限。
  it.each([
    ['onload 抛错', 'onload'],
    ['渲染出错', 'render'],
  ] as const)('部分授权后%s失败 → 重试 enable 不清拒绝记录、不再 prompt', async (_label, kind) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const state: MockHostState = {
      dirs: [
        {
          id: 'a',
          manifestText: manifestText('a', { permissions: ['fs', 'shell'] }),
          moduleUrl: 'mod://a',
        },
      ],
      enabled: new Set(['a']),
      modules: new Map([
        ['mod://a', { default: kind === 'onload' ? FailingOnloadPlugin : GoodPlugin }],
      ]),
      enabledWritten: new Set(),
    };
    const promptFn = vi.fn(async () => ['fs'] as const); // 授 fs、拒 shell
    const store = new InMemoryPermissionStore();
    const host: ManagerHost = {
      ...makeHost(state),
      permissionStore: store,
      promptFn: promptFn as never,
    };
    const mgr = new PluginManager(fakeApp, host);
    await mgr.init();
    if (kind === 'render') mgr.markRenderFailed('a', new Error('boom in render'));
    expect(mgr.listAll()[0]?.status).toBe('failed');
    expect(mgr.listAll()[0]?.error?.code).not.toBe('PERMISSION_DENIED');

    await mgr.enable('a');
    expect(promptFn).toHaveBeenCalledTimes(1); // 仅安装 / 首次启用那次
    expect(await store.get('a')).toEqual(
      expect.arrayContaining([expect.objectContaining({ permission: 'shell', granted: false })]),
    );
    warn.mockRestore();
    error.mockRestore();
  });

  it('host 不配 permissionStore → 跳过权限门(向后兼容)', async () => {
    const state: MockHostState = {
      dirs: [
        {
          id: 'a',
          manifestText: manifestText('a', { permissions: ['fs'] }),
          moduleUrl: 'mod://a',
        },
      ],
      enabled: new Set(['a']),
      modules: new Map([['mod://a', { default: GoodPlugin }]]),
      enabledWritten: new Set(),
    };
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    // 没 permissionStore,直接激活,即便 manifest 声明了权限
    expect(GoodPlugin.loaded).toEqual(['a']);
  });
});

// ── 重复 manifest id ──────────────────────────────────

describe('init · 重复 manifest id 只激活一个(确定性)', () => {
  // 两个目录声明同一 manifest.id 时,旧实现两个都激活,第二个 entries.set 覆盖第一个却不停用
  // 它 → 孤儿实例(disable/uninstall/shutdown 都够不着)。修:只保留一个 —— 目录名 == id 的
  // 优先,否则按目录名字典序取第一个;其余跳过并 warn。
  function dupState(dirIds: string[]): MockHostState {
    return {
      dirs: dirIds.map((d) => ({
        id: d,
        manifestText: manifestText('dup'),
        moduleUrl: `mod://${d}`,
      })),
      enabled: new Set(['dup']),
      modules: new Map(dirIds.map((d) => [`mod://${d}`, { default: GoodPlugin }])),
      enabledWritten: new Set(),
    };
  }

  it('目录名 == id 的优先(无论扫描顺序),只激活一次;disable 后无残留实例', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const state = dupState(['dup-copy', 'dup']);
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();

    expect(GoodPlugin.instances).toHaveLength(1);
    expect(mgr.listAll()).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('dup-copy'));

    await mgr.disable('dup');
    expect(GoodPlugin.unloaded).toEqual(['dup']);
    expect(coApiMocks.pluginFsRaw._registerPlugin).toHaveBeenCalledTimes(1);
    expect(selectPluginDirs(state.dirs, '1.0.0').get('dup')?.dir.id).toBe('dup');
    warn.mockRestore();
  });

  it('都不等于 id → 按目录名字典序取第一个(扫描顺序无关)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const state = dupState(['zz', 'aa']);
    const mgr = new PluginManager(fakeApp, makeHost(state));
    await mgr.init();
    expect(GoodPlugin.instances).toHaveLength(1);
    // reload 选目录与 init 同一规则
    expect(selectPluginDirs(state.dirs, '1.0.0').get('dup')?.dir.id).toBe('aa');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('zz'));
    warn.mockRestore();
  });
});
