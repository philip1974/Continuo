// topic 49 · 审计 #5 + #2: installFromGit 原子 swap + overwrite + 失败回滚。
// 用 mock 的 git clone 把内容写进真实 tmp clone 目录,其余 cp/rename/rm 走真 fs,
// 验证: 覆盖安装替换旧版本 / overwrite=false 仍 EEXIST / clone 失败保留旧版本且无残留。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// mutable 控制 mock clone 行为(在测试里改)。
const ctl = vi.hoisted(() => ({
  fail: false,
  unreadableFile: false, // clone 里放一个不可读文件 → cp 复制中途失败
  oversize: false, // E27:写 >1MiB 的 manifest.json 模拟畸形/超大 clone
  stderrChunk: '' as string, // E62:fail 时 git 子进程 stderr 输出(模拟超大错误输出)
  manifest: { id: 'p', name: 'P', version: '1.0.0' } as Record<string, string>,
  mainAsDir: false, // main 入口是目录而非文件
  withGitDir: false, // clone 里带 .git/HEAD(真实 git clone 都有)
  shipDataJson: null as string | null, // 仓库自带 data.json 的内容(null = 不带)
  lastArgs: [] as readonly string[], // 最近一次 git 调用的 argv
  lastEnv: {} as NodeJS.ProcessEnv, // 最近一次 git 调用的 env
}));

vi.mock('node:child_process', async () => {
  const { chmodSync, mkdirSync, writeFileSync } = await import('node:fs');
  const np = await import('node:path');
  return {
    spawn: (_cmd: string, args: readonly string[], opts: { env?: NodeJS.ProcessEnv }) => {
      ctl.lastArgs = args;
      ctl.lastEnv = opts.env ?? {};
      const cloneDir = args[args.length - 1] as string;
      const listeners: Record<string, ((arg?: unknown) => void)[]> = {};
      const stderrListeners: Record<string, ((arg?: unknown) => void)[]> = {};
      const child = {
        stderr: {
          on(ev: string, cb: (arg?: unknown) => void) {
            (stderrListeners[ev] ??= []).push(cb);
          },
        },
        on(ev: string, cb: (arg?: unknown) => void) {
          (listeners[ev] ??= []).push(cb);
          return child;
        },
        kill() {},
      };
      queueMicrotask(() => {
        if (ctl.fail) {
          if (ctl.stderrChunk) {
            stderrListeners['data']?.forEach((cb) => cb(ctl.stderrChunk));
          }
          listeners['exit']?.forEach((cb) => cb(1));
          return;
        }
        mkdirSync(cloneDir, { recursive: true });
        const manifestJson = ctl.oversize
          ? JSON.stringify({ ...ctl.manifest, pad: 'x'.repeat(1024 * 1024 + 1024) })
          : JSON.stringify(ctl.manifest);
        writeFileSync(np.join(cloneDir, 'manifest.json'), manifestJson);
        if (ctl.mainAsDir) mkdirSync(np.join(cloneDir, 'main.js'));
        else writeFileSync(np.join(cloneDir, 'main.js'), '// plugin');
        if (ctl.withGitDir) {
          mkdirSync(np.join(cloneDir, '.git'), { recursive: true });
          writeFileSync(np.join(cloneDir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
        }
        if (ctl.shipDataJson !== null) writeFileSync(np.join(cloneDir, 'data.json'), ctl.shipDataJson);
        if (ctl.unreadableFile) {
          writeFileSync(np.join(cloneDir, 'zz-secret.bin'), 'x');
          chmodSync(np.join(cloneDir, 'zz-secret.bin'), 0o000);
        }
        listeners['exit']?.forEach((cb) => cb(0));
      });
      return child;
    },
  };
});

import { installFromGit } from '../../../electron/main/services/plugins.service';

const URL = 'https://example.com/p.git';
let baseDir: string;

async function readVersion(id: string): Promise<string> {
  const text = await fs.readFile(path.join(baseDir, id, 'manifest.json'), 'utf-8');
  return (JSON.parse(text) as { version: string }).version;
}

describe('topic 49 · installFromGit 原子覆盖 + 回滚', () => {
  beforeEach(async () => {
    baseDir = await mkdtemp(path.join(tmpdir(), 'topic49-plugins-'));
    ctl.fail = false;
    ctl.oversize = false;
    ctl.stderrChunk = '';
    ctl.mainAsDir = false;
    ctl.withGitDir = false;
    ctl.shipDataJson = null;
    ctl.lastArgs = [];
    ctl.manifest = { id: 'p', name: 'P', version: '1.0.0' };
  });
  afterEach(async () => {
    await rm(baseDir, { recursive: true, force: true }).catch(() => {});
  });

  it('overwrite=true 原子替换旧版本', async () => {
    await installFromGit(URL, baseDir);
    expect(await readVersion('p')).toBe('1.0.0');

    ctl.manifest = { id: 'p', name: 'P', version: '2.0.0' };
    const r = await installFromGit(URL, baseDir, { overwrite: true });
    expect(r.version).toBe('2.0.0');
    expect(await readVersion('p')).toBe('2.0.0');
  });

  // 数据安全:插件数据 data.json 存在安装目录里,市场「更新」(overwrite swap)整目录替换会把它丢掉。
  describe('overwrite 更新保留插件数据 data.json', () => {
    const dataFile = (): string => path.join(baseDir, 'p', 'data.json');
    const USER_DATA = '{"value":{"todo":["用户数据"],"n":1}}';

    async function update(version = '2.0.0'): Promise<unknown> {
      ctl.manifest = { id: 'p', name: 'P', version };
      return installFromGit(URL, baseDir, { overwrite: true });
    }

    it('更新后 data.json 内容不变(0600)', async () => {
      await installFromGit(URL, baseDir);
      await fs.writeFile(dataFile(), USER_DATA);
      await update();
      expect(await readVersion('p')).toBe('2.0.0');
      expect(await fs.readFile(dataFile(), 'utf-8')).toBe(USER_DATA);
      if (process.platform !== 'win32') expect((await fs.stat(dataFile())).mode & 0o777).toBe(0o600);
      expect((await fs.readdir(baseDir)).filter((e) => e.startsWith('.'))).toEqual([]);
    });

    it('新版本仓库自带 data.json → 不取代用户数据', async () => {
      await installFromGit(URL, baseDir);
      await fs.writeFile(dataFile(), USER_DATA);
      ctl.shipDataJson = '{"value":"shipped-by-repo"}';
      await update();
      expect(await fs.readFile(dataFile(), 'utf-8')).toBe(USER_DATA);
    });

    it('旧目录没有 data.json → 照常更新;仓库自带的 data.json 保留(同全新安装)', async () => {
      await installFromGit(URL, baseDir);
      ctl.shipDataJson = '{"value":"shipped-by-repo"}';
      await update();
      expect(await readVersion('p')).toBe('2.0.0');
      expect(await fs.readFile(dataFile(), 'utf-8')).toBe('{"value":"shipped-by-repo"}');
    });

    it('旧 data.json 是符号链接 → 更新被拒(PLUGIN_DATA_PRESERVE_FAILED),原目录完好、无残留', async () => {
      await installFromGit(URL, baseDir);
      const outside = path.join(baseDir, '..', `outside-${path.basename(baseDir)}.json`);
      await fs.writeFile(outside, '{"value":"other-plugin-secret"}');
      try {
        await fs.symlink(outside, dataFile());
        await expect(update()).rejects.toMatchObject({ code: 'PLUGIN_DATA_PRESERVE_FAILED' });
        expect(await readVersion('p')).toBe('1.0.0');
        expect((await fs.lstat(dataFile())).isSymbolicLink()).toBe(true);
        expect((await fs.readdir(baseDir)).filter((e) => e.startsWith('.'))).toEqual([]);
      } finally {
        await rm(outside, { force: true });
      }
    });

    it('旧 data.json 超过大小上限 → 更新被拒,原目录完好', async () => {
      await installFromGit(URL, baseDir);
      await fs.writeFile(dataFile(), '{}');
      await fs.truncate(dataFile(), 16 * 1024 * 1024 + 1);
      await expect(update()).rejects.toMatchObject({ code: 'PLUGIN_DATA_PRESERVE_FAILED' });
      expect(await readVersion('p')).toBe('1.0.0');
      expect((await fs.stat(dataFile())).size).toBe(16 * 1024 * 1024 + 1);
    });
  });

  it('git URL scheme 校验走字符扫描,不调用 RegExp.test', async () => {
    const testSpy = vi.spyOn(RegExp.prototype, 'test');
    try {
      await expect(
        installFromGit('ftp://example.com/p.git', baseDir),
      ).rejects.toMatchObject({
        code: 'BAD_URL',
      });
      expect(testSpy).not.toHaveBeenCalled();
    } finally {
      testSpy.mockRestore();
    }
  });

  it('git URL scheme 大小写不敏感(HTTPS:// 仍允许)', async () => {
    const r = await installFromGit('HTTPS://example.com/p.git', baseDir);
    expect(r).toMatchObject({ id: 'p', name: 'P', version: '1.0.0' });
  });

  it('已安装且 overwrite!=true → 抛 EEXIST,旧版本不动', async () => {
    await installFromGit(URL, baseDir);
    ctl.manifest = { id: 'p', name: 'P', version: '9.9.9' };
    await expect(installFromGit(URL, baseDir)).rejects.toMatchObject({
      code: 'EEXIST',
      // 带回仓库 manifest 的身份与版本:插件页据此按插件名提示,并在已在列表时提供「覆盖并更新」。
      details: { id: 'p', name: 'P', version: '9.9.9' },
    });
    expect(await readVersion('p')).toBe('1.0.0');
  });

  it('overwrite 时 clone 失败 → 保留旧版本,baseDir 无 staging/backup 残留', async () => {
    await installFromGit(URL, baseDir);
    ctl.fail = true;
    await expect(
      installFromGit(URL, baseDir, { overwrite: true }),
    ).rejects.toBeTruthy();
    // 旧版本仍在
    expect(await readVersion('p')).toBe('1.0.0');
    // 无 .p.installing-* / .p.old-* 残留
    const entries = await fs.readdir(baseDir);
    expect(entries.filter((e) => e.startsWith('.'))).toEqual([]);
    expect(entries).toContain('p');
  });

  // 数据安全(复查 P1,「只认 ENOENT」族):targetDir 的 access 非 ENOENT 错误
  // (EACCES/EIO)= 状态未知,旧实现 catch-all 当「不存在」→ overwrite 守卫绕过 / backup=null
  // 直接 rename 覆盖可达目标(无备份不可回滚)。修后:非 ENOENT 在 cp/rename 前 fail-closed 抛。
  it('targetDir access EACCES(非 ENOENT)→ fail-closed 抛,不覆盖已安装、无残留', async () => {
    await installFromGit(URL, baseDir); // 先装 v1
    ctl.manifest = { id: 'p', name: 'P', version: '2.0.0' };

    const realAccess = fs.access.bind(fs);
    const target = path.join(baseDir, 'p');
    vi.spyOn(fs, 'access').mockImplementation((async (
      p: Parameters<typeof realAccess>[0],
      ...rest: unknown[]
    ) => {
      if (String(p) === target) {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      }
      return (realAccess as (...a: unknown[]) => Promise<void>)(p, ...rest);
    }) as unknown as typeof fs.access);

    await expect(
      installFromGit(URL, baseDir, { overwrite: true }),
    ).rejects.toMatchObject({ code: 'EACCES' });

    vi.restoreAllMocks();
    // 状态未知 → 不动 target:v1 仍在,无 .p.installing-* / .p.old-* 残留
    expect(await readVersion('p')).toBe('1.0.0');
    const entries = await fs.readdir(baseDir);
    expect(entries.filter((e) => e.startsWith('.'))).toEqual([]);
  });

  // 边界(E27,E24 兄弟):安装路径读 clone 的 manifest.json 走 readFileCapped(同
  // MANIFEST_MAX_BYTES=1MiB),与 listPluginDirs 启动扫描一致。超大 manifest 不整块读入,
  // 抛 BAD_MANIFEST,且在任何 cp/rename 复制替换之前 fail-fast → 目标目录不被创建/覆盖。
  it('E27 clone 的 manifest 超 1MiB → 抛 BAD_MANIFEST,不安装、无残留', async () => {
    ctl.oversize = true;
    await expect(installFromGit(URL, baseDir)).rejects.toMatchObject({
      code: 'BAD_MANIFEST',
    });
    const entries = await fs.readdir(baseDir);
    expect(entries).not.toContain('p'); // 未复制/替换任何插件目录
    expect(entries.filter((e) => e.startsWith('.'))).toEqual([]); // 无 staging/backup 残留
  });

  // 安全:plugins 目录里 `.` / `_` 前缀名是主进程元数据与临时目录的命名空间(_plugin-path-scopes.json /
  // _permissions.json / _enabled.json / .staging-* / .<id>.old-*),列举逻辑也跳过它们。远程仓库若能用
  // 这类 manifest.id 安装,会占住元数据文件位置(读写 EISDIR → 卸载卡死、scope 持久化静默失效,且 UI 不可见)
  // 或伪造启动恢复流程的备份目录。id 首字符必须是 [a-z0-9]。
  it.each(['_plugin-path-scopes.json', '_permissions.json', '.victim.old-123', '...'])(
    'manifest.id=%s(. / _ 前缀)→ 抛 BAD_MANIFEST,不占位元数据路径',
    async (id) => {
      ctl.manifest = { id, name: 'P', version: '1.0.0' };
      await expect(installFromGit(URL, baseDir)).rejects.toMatchObject({
        code: 'BAD_MANIFEST',
      });
      expect(await fs.readdir(baseDir)).toEqual([]);
    },
  );

  it('E27 超大 manifest 覆盖安装 → 抛 BAD_MANIFEST,旧版本原样保留', async () => {
    await installFromGit(URL, baseDir); // 先装 v1
    ctl.oversize = true;
    ctl.manifest = { id: 'p', name: 'P', version: '2.0.0' };
    await expect(
      installFromGit(URL, baseDir, { overwrite: true }),
    ).rejects.toMatchObject({ code: 'BAD_MANIFEST' });
    expect(await readVersion('p')).toBe('1.0.0'); // 旧版本不动
    const entries = await fs.readdir(baseDir);
    expect(entries.filter((e) => e.startsWith('.'))).toEqual([]);
  });

  // 边界(E62,E1/E61 累积缓冲族):runGit 的 git stderr 累积有 64KB 上限,失败 message 截断 +
  // 标记,不无界把超大错误串拼进 Error / 传到 renderer。
  it('E62 git stderr 超 64KB → 失败 message 截断到 ~64KB + 标记', async () => {
    ctl.fail = true;
    ctl.stderrChunk = 'E'.repeat(200 * 1024); // 200KB 超大 stderr
    const err = await installFromGit(URL, baseDir).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const msg = String((err as Error).message);
    // 截断到 ~64KB(含前缀 "git clone exit 1: "),远小于 200KB,且带截断标记。
    expect(msg.length).toBeLessThan(70 * 1024);
    expect(msg).toContain('stderr truncated');
  });

  it('E62 正常大小 stderr → 完整保留,无截断标记', async () => {
    ctl.fail = true;
    ctl.stderrChunk = 'fatal: repository not found';
    const err = await installFromGit(URL, baseDir).catch((e: unknown) => e);
    const msg = String((err as Error).message);
    expect(msg).toContain('fatal: repository not found');
    expect(msg).not.toContain('stderr truncated');
  });

  it('全新安装写入目标目录', async () => {
    const r = await installFromGit(URL, baseDir);
    expect(r).toMatchObject({ id: 'p', name: 'P', version: '1.0.0' });
    expect(await readVersion('p')).toBe('1.0.0');
    const entries = await fs.readdir(baseDir);
    expect(entries.filter((e) => e.startsWith('.'))).toEqual([]);
  });

  // 边界(E100):安装路径复用 parseManifest(ManifestSchema)—— 与启动扫描同契约。畸形 manifest
  // (非 semver / 超长 name / id 路径穿越)在安装前 fail-fast BAD_MANIFEST,不留半装目录。
  it('E100 version 非 semver → BAD_MANIFEST,不安装', async () => {
    ctl.manifest = { id: 'p', name: 'P', version: 'not-semver' };
    await expect(installFromGit(URL, baseDir)).rejects.toMatchObject({
      code: 'BAD_MANIFEST',
    });
    expect(await fs.readdir(baseDir)).not.toContain('p');
  });

  it('E100 name 超长(>256)→ BAD_MANIFEST', async () => {
    ctl.manifest = { id: 'p', name: 'x'.repeat(300), version: '1.0.0' };
    await expect(installFromGit(URL, baseDir)).rejects.toMatchObject({
      code: 'BAD_MANIFEST',
    });
  });

  it('E100 id 路径穿越(..)→ BAD_MANIFEST(ManifestSchema 正则放行但 isSafePluginId 拦)', async () => {
    ctl.manifest = { id: '..', name: 'P', version: '1.0.0' };
    await expect(installFromGit(URL, baseDir)).rejects.toMatchObject({
      code: 'BAD_MANIFEST',
    });
  });

  // cp 在回滚用的 try 之外:复制中途失败时半截的 .<id>.installing-<uuid> 会留在 plugins 目录,
  // 直到下次启动才被恢复流程清掉。
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'cp 复制中途失败 → 不留 staging 目录',
    async () => {
      ctl.unreadableFile = true;
      // 同卷时 clone→staging 走 rename(不逐文件读);强制 EXDEV 以覆盖跨卷回退的 cp 中途失败路径。
      const realRename = fs.rename.bind(fs);
      const spy = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
        if (String(to).includes('.installing-')) {
          throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
        }
        return realRename(from, to);
      });
      try {
        await expect(installFromGit(URL, baseDir)).rejects.toThrow();
      } finally {
        ctl.unreadableFile = false;
        spy.mockRestore();
      }
      const leftovers = (await fs.readdir(baseDir)).filter((n) => n.includes('.installing-'));
      expect(leftovers).toEqual([]);
    },
  );

  // 性能:clone 与 staging 同卷时直接 rename 整树(O(1)),不再 fs.cp 逐文件串行复制(3000 文件 ~850ms)。
  it('clone → staging 优先 rename(同卷 O(1));跨卷 EXDEV 回退 cp 仍安装成功', async () => {
    const realRename = fs.rename.bind(fs);
    const calls: string[] = [];
    const spy = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      calls.push(String(to));
      return realRename(from, to);
    });
    try {
      await installFromGit(URL, baseDir);
      expect(calls.some((t) => t.includes('.installing-'))).toBe(true);
      expect(await readVersion('p')).toBe('1.0.0');
    } finally {
      spy.mockRestore();
    }

    ctl.manifest = { id: 'p2', name: 'P2', version: '2.0.0' };
    const spy2 = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(to).includes('.installing-')) {
        throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
      }
      return realRename(from, to);
    });
    try {
      await installFromGit(URL, baseDir);
      expect(await readVersion('p2')).toBe('2.0.0');
    } finally {
      spy2.mockRestore();
      ctl.manifest = { id: 'p', name: 'P', version: '1.0.0' };
    }
  });

  // 跨卷回退 cp 与同卷 rename 对仓库内相对符号链接须一致:原样保留(cp 默认会改写成指向已删 clone 临时
  // 目录的绝对路径 → 安装后链接失效)。
  it.skipIf(process.platform === 'win32')('EXDEV 回退 cp 时相对符号链接原样保留', async () => {
    const realRename = fs.rename.bind(fs);
    ctl.manifest = { id: 'ln', name: 'L', version: '1.0.0' };
    const spy = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(to).includes('.installing-')) {
        // 在 clone 里补一条相对链接(clone 已完成、校验已过),再模拟跨卷
        await fs.symlink('main.js', path.join(String(from), 'alias.js')).catch(() => {});
        throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
      }
      return realRename(from, to);
    });
    try {
      await installFromGit(URL, baseDir);
      const link = path.join(baseDir, 'ln', 'alias.js');
      expect(await fs.readlink(link)).toBe('main.js');
      expect(await fs.readFile(link, 'utf-8')).toBe('// plugin');
    } finally {
      spy.mockRestore();
      ctl.manifest = { id: 'p', name: 'P', version: '1.0.0' };
    }
  });

  // main 入口是目录:fs.access 对目录也成功 → 旧实现报安装成功,但下次扫描读 main 失败静默跳过。
  it('main 入口是目录 → BAD_MAIN,不落地、无残留', async () => {
    ctl.mainAsDir = true;
    await expect(installFromGit(URL, baseDir)).rejects.toMatchObject({ code: 'BAD_MAIN' });
    const entries = await fs.readdir(baseDir).catch(() => [] as string[]);
    expect(entries).not.toContain('p');
    expect(entries.filter((e) => e.startsWith('.'))).toEqual([]);
  });

  // .git 在落地前被删:main 指向 .git 里的文件 → 校验时还在、装好后没了(报成功,下次扫描「入口不可用」;
  // overwrite 时旧的可用版本还被换掉)。须当场拒装,旧版本原样保留。
  it('main 指向 .git 里的文件 → BAD_MAIN;overwrite 时旧版本保留', async () => {
    await installFromGit(URL, baseDir);
    ctl.withGitDir = true;
    ctl.manifest = { id: 'p', name: 'P', version: '2.0.0', main: '.git/HEAD' };
    await expect(installFromGit(URL, baseDir, { overwrite: true })).rejects.toMatchObject({ code: 'BAD_MAIN' });
    expect(await readVersion('p')).toBe('1.0.0');
  });

  // marketplace entry 配了 branch:版本检查读的是该 branch 的 manifest,clone 也须用同一 branch,
  // 否则装到默认分支代码(可能降级)却报成功。
  it('传 branch → clone 显式 --branch=<b>,且位于 URL 之前', async () => {
    await installFromGit(URL, baseDir, { branch: 'release/v2' });
    expect(ctl.lastArgs).toContain('--branch=release/v2');
    expect(ctl.lastArgs.indexOf('--branch=release/v2')).toBeLessThan(ctl.lastArgs.indexOf(URL));
  });

  // 与插件子进程同一加固:clone 子进程 env 注入命令行作用域 core.fsmonitor=false,且保留禁交互凭据设置。
  it('clone 子进程 env 注入 core.fsmonitor=false 加固', async () => {
    await installFromGit(URL, baseDir);
    const env = ctl.lastEnv;
    const n = Number(env.GIT_CONFIG_COUNT);
    const pairs = Array.from({ length: n }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]);
    expect(pairs).toContainEqual(['core.fsmonitor', 'false']);
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
  });

  it('不传 branch → argv 不含 --branch(行为不变)', async () => {
    await installFromGit(URL, baseDir);
    expect(ctl.lastArgs.some((a) => a.startsWith('--branch'))).toBe(false);
  });

  it.each(['-upload-pack=evil', '--foo', 'a/../b', '', 'a b'])(
    '非法 branch %j → BAD_INPUT,不启动子进程',
    async (branch) => {
      await expect(installFromGit(URL, baseDir, { branch })).rejects.toMatchObject({
        code: 'BAD_INPUT',
      });
      expect(ctl.lastArgs).toEqual([]);
    },
  );

  // marketplace 安装:远端 manifest.id 须等于 index entry.id,否则以另一身份落地 + 更新检查错配。
  it('expectedId 与 manifest.id 不一致 → PLUGIN_ID_MISMATCH,不落地', async () => {
    await expect(
      installFromGit(URL, baseDir, { expectedId: 'other' }),
    ).rejects.toMatchObject({ code: 'PLUGIN_ID_MISMATCH' });
    expect(await fs.readdir(baseDir).catch(() => [] as string[])).not.toContain('p');
  });

  it('expectedId 一致 → 正常安装', async () => {
    const r = await installFromGit(URL, baseDir, { expectedId: 'p' });
    expect(r.id).toBe('p');
  });

  // 远端新版把 minLMVersion 提到高于当前应用版本:main 在覆盖前就拒(PLUGIN_INCOMPATIBLE),
  // 否则覆盖安装成功、reload 准入失败,旧版已没了且重启后扫描跳过它 → 插件页看不到也卸载不了。
  it('minLMVersion 高于应用版本 → 更新被拒(PLUGIN_INCOMPATIBLE),旧版保留、无残留、临时 clone 已清', async () => {
    await installFromGit(URL, baseDir);
    ctl.manifest = { id: 'p', name: 'P', version: '2.0.0', minLMVersion: '9.0.0' };
    await expect(
      installFromGit(URL, baseDir, { overwrite: true, appVersion: '1.0.0' }),
    ).rejects.toMatchObject({ code: 'PLUGIN_INCOMPATIBLE' });
    expect(await readVersion('p')).toBe('1.0.0');
    expect((await fs.readdir(baseDir)).filter((e) => e.startsWith('.'))).toEqual([]);
    const cloneDir = ctl.lastArgs[ctl.lastArgs.length - 1]!;
    await expect(fs.access(path.dirname(cloneDir))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('minLMVersion 不高于应用版本 → 正常安装', async () => {
    ctl.manifest = { id: 'p', name: 'P', version: '1.0.0', minLMVersion: '1.0.0' };
    await expect(installFromGit(URL, baseDir, { appVersion: '1.0.0' })).resolves.toMatchObject({ id: 'p' });
  });
});
