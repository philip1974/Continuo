import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  pickArgvFolders,
  pickArgvPathCandidates,
  isWithinStartupPathLimit,
  MAX_STARTUP_DIRS,
  MAX_STARTUP_DIR_CHECKS,
  MAX_STARTUP_DIR_PATH_LEN,
} from '../../../electron/main/services/cli-args.service';

// 平台原生的绝对路径:Windows 上 `/proj` 只是根相对(不带盘符),不是启动目录候选(见下方 Windows 专用用例)
const abs = (p: string): string => (process.platform === 'win32' ? `C:${p.replaceAll('/', '\\')}` : p);

describe('pickArgvFolders', () => {
  it('packaged mode returns existing absolute folder argv entries', () => {
    const isDir = vi.fn((p: string) => p === abs('/Users/foo/proj'));

    expect(
      pickArgvFolders(
        [abs('/Applications/Continuo.app/Contents/MacOS/Continuo'), abs('/Users/foo/proj')],
        isDir,
        { skipFirstArg: false },
      ),
    ).toEqual([abs('/Users/foo/proj')]);
  });

  it('dev mode skips argv[1] and keeps the dragged folder', () => {
    const isDir = vi.fn((p: string) => p === abs('/Users/foo/proj'));

    expect(
      pickArgvFolders(['electron', '.', abs('/Users/foo/proj')], isDir, {
        skipFirstArg: true,
      }),
    ).toEqual([abs('/Users/foo/proj')]);
    expect(isDir).not.toHaveBeenCalledWith('.');
  });

  // Windows 的 `\proj`(根相对)/ `C:proj`(盘相对)落在主进程当前盘 / 目录:此前 `\proj` 原样当工作区根(可能打开别的盘的同名目录)
  it('Windows: only fully qualified paths (C:\\… / UNC) are candidates', () => {
    const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      const isDir = vi.fn((_p: string) => true);
      expect(
        pickArgvFolders(['C:\\Continuo.exe', '\\proj', 'C:proj', 'D:\\work', '\\\\srv\\share'], isDir, { skipFirstArg: false }),
      ).toEqual(['D:\\work', '\\\\srv\\share']);
      expect(pickArgvPathCandidates(['C:\\Continuo.exe', '\\proj', 'D:/work'], { skipFirstArg: false })).toEqual(['D:/work']);
    } finally {
      Object.defineProperty(process, 'platform', original);
    }
  });

  it('drops non-existing paths', () => {
    const isDir = vi.fn((_p: string) => false);

    expect(
      pickArgvFolders(['Continuo', abs('/Users/foo/nope')], isDir, {
        skipFirstArg: false,
      }),
    ).toEqual([]);
  });

  it('dedupes duplicate folders preserving first-seen order', () => {
    const isDir = vi.fn((_p: string) => true);

    expect(
      pickArgvFolders(
        ['Continuo', abs('/Users/foo/proj'), abs('/Users/foo/proj')],
        isDir,
        { skipFirstArg: false },
      ),
    ).toEqual([abs('/Users/foo/proj')]);
  });

  it.skipIf(process.platform === 'win32')('绝对路径归一化:尾斜杠 / `..` 段与原路径是同一个候选(边界审计第 105 轮)', () => {
    const argv = ['Continuo', abs('/Users/foo/proj/'), abs('/Users/foo/proj'), abs('/Users/foo/x/../proj'), abs('/')];
    expect(pickArgvFolders(argv, () => true, { skipFirstArg: false })).toEqual([abs('/Users/foo/proj'), abs('/')]);
    expect(pickArgvPathCandidates(argv, { skipFirstArg: false })).toEqual([abs('/Users/foo/proj'), abs('/')]);
  });

  it('skipAll returns empty even when argv has a folder', () => {
    const isDir = vi.fn((_p: string) => true);

    expect(
      pickArgvFolders(['Continuo', abs('/Users/foo/proj')], isDir, {
        skipFirstArg: false,
        skipAll: true,
      }),
    ).toEqual([]);
    expect(isDir).not.toHaveBeenCalled();
  });

  // `continuo .` / `continuo proj/`(VSCode 同):相对路径按调用方当前目录解析。此前一律丢弃 → 冷启动打开的是上次会话、运行中什么也不开
  it.skipIf(process.platform === 'win32')('cwd 给定:相对路径按它解析;选项(-psn_ / --flag)与空串不算', () => {
    const isDir = vi.fn((_p: string) => true);
    expect(
      pickArgvFolders(['Continuo', '.', 'proj/', '../x', '-psn_0_123', '--inspect', ''], isDir, { skipFirstArg: false, cwd: abs('/w/a') }),
    ).toEqual([abs('/w/a'), abs('/w/a/proj'), abs('/w/x')]);
    expect(pickArgvPathCandidates(['Continuo', '.', '--no-sandbox'], { skipFirstArg: false, cwd: abs('/w/a') })).toEqual([abs('/w/a')]);
    // 当前目录本身不是绝对路径(畸形)→ 不解析
    expect(pickArgvFolders(['Continuo', '.'], isDir, { skipFirstArg: false, cwd: 'rel' })).toEqual([]);
  });

  it('Windows:cwd 给定时普通相对路径按它解析;根相对 \\proj / 盘相对 C:proj 仍拒', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      const got = pickArgvPathCandidates(['Continuo', 'proj', '\\proj', 'C:proj'], { skipFirstArg: false, cwd: 'C:\\w' });
      expect(got).toHaveLength(1);
      expect(got[0]).toMatch(/proj$/);
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  it('drops relative paths before checking isExistingDir (no cwd given)', () => {
    const isDir = vi.fn((_p: string) => true);

    expect(
      pickArgvFolders(['Continuo', 'relative/path'], isDir, {
        skipFirstArg: false,
      }),
    ).toEqual([]);
    expect(isDir).not.toHaveBeenCalled();
  });

  it('keeps mixed absolute folders, drops relative paths, and dedupes', () => {
    const isDir = vi.fn((p: string) => p === abs('/abs/a') || p === abs('/abs/b'));

    expect(
      pickArgvFolders(
        ['Continuo', abs('/abs/a'), 'relative', abs('/abs/b'), abs('/abs/a')],
        isDir,
        { skipFirstArg: false },
      ),
    ).toEqual([abs('/abs/a'), abs('/abs/b')]);
  });

  // 边界(E58,E55 外部输入族):启动目录数封顶 + 超长路径先跳过(不 stat),挡畸形命令行/file-open
  // 大量/超长路径冷启动同步 I/O + 批量开窗。
  describe('E58 · 数量/路径长度上限', () => {
    it('目录数超上限 → 封顶到 MAX_STARTUP_DIRS', () => {
      const isDir = vi.fn(() => true);
      const many = Array.from(
        { length: MAX_STARTUP_DIRS + 20 },
        (_, i) => abs(`/abs/d${i}`),
      );
      const r = pickArgvFolders(['Continuo', ...many], isDir, {
        skipFirstArg: false,
      });
      expect(r).toHaveLength(MAX_STARTUP_DIRS);
      // 封顶后停止收集 → 不再对超出部分 isExistingDir(同步 stat)
      expect(isDir.mock.calls.length).toBeLessThanOrEqual(MAX_STARTUP_DIRS);
    });

    it('超长路径 → 跳过且不调 isExistingDir(不 stat)', () => {
      const isDir = vi.fn(() => true);
      const longPath = abs('/') + 'x'.repeat(MAX_STARTUP_DIR_PATH_LEN);
      const r = pickArgvFolders(['Continuo', longPath, abs('/abs/ok')], isDir, {
        skipFirstArg: false,
      });
      expect(r).toEqual([abs('/abs/ok')]);
      expect(isDir).not.toHaveBeenCalledWith(longPath); // 超长不 stat
    });
  });

  // 边界(E192,E176/E189 有界迭代族):pickArgvFolders 索引遍历原 argv,不 argv.slice(start)——
  // slice 在循环截断前就把尾部全量复制,畸形超长 process.argv 冷启动产生不必要内存峰值。
  describe('E192 · 不全量复制 argv 尾部(索引遍历)', () => {
    it('实现不调用 argv.slice(凑满即 break,不物化新数组)', () => {
      const isDir = vi.fn(() => true);
      const real = ['Continuo', abs('/abs/a'), abs('/abs/b')];
      // Proxy:访问 .slice 即抛 —— 若实现仍 argv.slice(start) 立即失败。
      const guarded = new Proxy(real, {
        get(target, prop, recv) {
          if (prop === 'slice') {
            throw new Error('E192 regression: pickArgvFolders 不应 slice argv');
          }
          return Reflect.get(target, prop, recv);
        },
      }) as unknown as readonly string[];
      expect(
        pickArgvFolders(guarded, isDir, { skipFirstArg: false }),
      ).toEqual([abs('/abs/a'), abs('/abs/b')]);
    });

    it('索引遍历仍尊重 start 偏移(skipFirstArg 跳过 argv[0..1])', () => {
      const isDir = vi.fn(() => true);
      // dev 模式 start=2:argv[0]=electron / argv[1]=. 都跳过,只收 argv[2..]
      expect(
        pickArgvFolders(['electron', abs('/abs/skipped-by-start'), abs('/abs/keep')], isDir, {
          skipFirstArg: true,
        }),
      ).toEqual([abs('/abs/keep')]);
      expect(isDir).not.toHaveBeenCalledWith(abs('/abs/skipped-by-start'));
    });
  });

  describe('冷启动目录收集分配', () => {
    it('实现使用固定上限数组收集目录,不通过 dirs.push 扩容', () => {
      expect(pickArgvFolders.toString()).not.toContain('dirs.push(');
    });
  });

  // 边界(E59):isWithinStartupPathLimit 是 argv / open-file 缓冲 / 运行期 open-file 三处共用的
  // string + 长度守卫(运行期 openPathInNewWindow 复用它,statSync 前过滤超长路径)。
  describe('E59 · isWithinStartupPathLimit', () => {
    it('正常路径 → true', () => {
      expect(isWithinStartupPathLimit(abs('/Users/foo/proj'))).toBe(true);
    });
    it('空串 / 非字符串 → false', () => {
      expect(isWithinStartupPathLimit('')).toBe(false);
      expect(isWithinStartupPathLimit(123 as never)).toBe(false);
      expect(isWithinStartupPathLimit(null as never)).toBe(false);
    });
    it('超长(>上限)→ false;恰好上限 → true', () => {
      expect(isWithinStartupPathLimit('x'.repeat(MAX_STARTUP_DIR_PATH_LEN))).toBe(
        true,
      );
      expect(
        isWithinStartupPathLimit('x'.repeat(MAX_STARTUP_DIR_PATH_LEN + 1)),
      ).toBe(false);
    });
  });
});

// r5 审计(运行期 statSync):app ready 后的 macOS open-file 运行期入口若同步 stat,网络盘 / 休眠卷 /
// 失联挂载点会冻结整个 main(所有窗口 IPC、PTY 输出)。运行期入口须用异步 isDirectory;
// ready 前缓冲(pendingOpenPaths)与冷启动 pickStartupMode 仍是同步判定(启动期,不在本条范围)。
// 主进程入口依赖整套启动,按仓库惯例做源码钉。
describe('运行期 open-file 目录判定不阻塞 main', () => {
  const src = readFileSync(join(process.cwd(), 'electron/main/index.ts'), 'utf8');
  const start = src.indexOf('async function openPathInNewWindow(');
  const end = src.indexOf("app.on('open-file'", start);
  const body = src.slice(start, end);

  it('openPathInNewWindow 经 statDirGated 异步判定(probeOpenPath),不调 isDirectorySync / statSync', () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(body).toMatch(/await probeOpenPath\(statDirGated, absPath\)/);
    expect(body).not.toMatch(/isDirectorySync\(|statSync\(/);
  });

  it('second-instance 只按形态取 argv 候选,不同步 stat(目录判定交给 openPathInNewWindow)', () => {
    const siStart = src.indexOf("app.on('second-instance'");
    const siBody = src.slice(siStart, src.indexOf('target.focus()', siStart));
    expect(siStart).toBeGreaterThan(0);
    expect(siBody).toMatch(/pickArgvPathCandidates\(argv/);
    expect(siBody).not.toMatch(/isDirectorySync|statSync\(/);
    expect(siBody).toMatch(/openPathInNewWindow\(/);
    // 逐个判定、按实际打开数封顶(不并发占满 openInFlight)。
    expect(siBody).toMatch(/opened >= MAX_STARTUP_DIRS/);
    // 聚焦主窗走 pickMainWindowPreferNonPopout,不取 getAllWindows()[0](可能是 popout / 关窗中间态)。
    expect(siBody).toMatch(/pickMainWindowPreferNonPopout\(\)/);
  });

  it('并发开窗计数在异步判定之前占位(在途 stat 也计入上限)', () => {
    expect(body.indexOf('openInFlight += 1')).toBeGreaterThan(0);
    expect(body.indexOf('openInFlight += 1')).toBeLessThan(body.indexOf('await probeOpenPath('));
  });

  // 第 6 轮审计:失联挂载点上在途 stat ≥4 即占满 libuv 默认线程池 → 异步目录判定须经全局并发闸
  //(lib/dir-stat-gate,与新窗口打开文件夹共用;闸本身的并发上限由 dir-stat-gate.test 行为测试覆盖)。
  it('isDirectory(open-file / 启动恢复共用)经 statDirGated 全局闸,不直接 fs.promises.stat', () => {
    const fnStart = src.indexOf('async function isDirectory(');
    const fnBody = src.slice(fnStart, src.indexOf('\n}\n', fnStart));
    expect(fnStart).toBeGreaterThan(0);
    expect(fnBody).toMatch(/await statDirGated\(p\)/);
    expect(fnBody).not.toMatch(/promises\.stat\(/);
  });
});

// 运行期(second-instance)不在 main 同步 stat(失联网络盘会冻结整个 main):只按形态取候选,目录判定交给
// openPathInNewWindow 的异步闸。
describe('pickArgvPathCandidates', () => {
  it('只按形态过滤:绝对路径、去重、跳过超长与首参数,不判断是否存在', () => {
    expect(
      pickArgvPathCandidates(['Continuo', abs('/a'), 'rel', abs('/a'), abs('/b'), abs('/') + 'x'.repeat(9000)], {
        skipFirstArg: false,
      }),
    ).toEqual([abs('/a'), abs('/b')]);
    expect(pickArgvPathCandidates(['electron', abs('/cwd'), abs('/a')], { skipFirstArg: true })).toEqual([abs('/a')]);
  });

  // 数量按检查预算(MAX_STARTUP_DIR_CHECKS)封顶,不是「命中」数:前面一批无效路径不挤掉后面的真目录
  //(实际打开数由调用方逐个判定后按 MAX_STARTUP_DIRS 封顶)。
  it('候选数按检查预算封顶:前 40 个无效路径之后的目录仍在候选里', () => {
    const argv = ['Continuo', ...Array.from({ length: 40 }, (_, i) => abs(`/nope${i}`)), abs('/real')];
    expect(pickArgvPathCandidates(argv, { skipFirstArg: false })).toContain(abs('/real'));
    const many = ['Continuo', ...Array.from({ length: MAX_STARTUP_DIR_CHECKS + 10 }, (_, i) => abs(`/p${i}`))];
    expect(pickArgvPathCandidates(many, { skipFirstArg: false })).toHaveLength(MAX_STARTUP_DIR_CHECKS);
  });
});

