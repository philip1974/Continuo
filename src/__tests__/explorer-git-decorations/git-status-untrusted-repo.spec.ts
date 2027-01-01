// BDD: explorer-git-decorations / 打开不可信文件夹:宿主自动跑的 git 状态查询不执行仓库自带配置里的外部程序
// (filter clean / process、子模块里的 filter、hook)。用真实 git + 只写标记文件的无害探针脚本验证。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  execGit,
  queryGitStatus as queryRaw,
  repoFilterOverrides,
  type GitRepoSnapshot,
} from '../../../electron/main/services/git-status.service';

const queryGitStatus = (root: string) => queryRaw(root) as Promise<GitRepoSnapshot | null>;

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('repoFilterOverrides:只置空仓库作用域定义的 filter 驱动', () => {
  it('local / worktree 的驱动名(区分大小写,可含 . 与 =)逐个置空;global / system 的不动', () => {
    const out = [
      'global', 'filter.lfs.clean',
      'local', 'filter.Evil.clean',
      'local', 'filter.a.b=c.process',
      'worktree', 'filter.wt.smudge',
      'local', 'core.bare',
      '',
    ].join('\0');
    const cfg = new Map(repoFilterOverrides(out));
    for (const name of ['Evil', 'a.b=c', 'wt']) {
      expect(cfg.get(`filter.${name}.clean`)).toBe('');
      expect(cfg.get(`filter.${name}.smudge`)).toBe('');
      expect(cfg.get(`filter.${name}.process`)).toBe('');
      expect(cfg.get(`filter.${name}.required`)).toBe('false');
    }
    expect([...cfg.keys()].some((k) => k.includes('lfs'))).toBe(false);
    expect(cfg.size).toBe(12);
  });
});

describe.skipIf(!hasGit() || process.platform === 'win32')('真实仓库:自带配置的外部程序不被执行', () => {
  let dir: string;
  let repo: string;
  let marker: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'protocol.file.allow=always', ...args], {
      cwd,
      stdio: 'ignore',
    });
  /** 被执行就写标记文件的探针;作为 filter 时原样回传内容。 */
  const probe = (name: string): string => {
    const p = path.join(dir, `${name}.sh`);
    writeFileSync(p, `#!/bin/sh\ntouch "${marker}"\ncat\n`);
    chmodSync(p, 0o755);
    return p;
  };
  /** 让已跟踪文件 stat 变脏(内容不变):status 需重新读内容比较,才会走 clean 过滤器。 */
  const touchOld = (p: string) => utimesSync(p, new Date(2001, 0, 1), new Date(2001, 0, 1));

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'git-untrusted-'));
    repo = path.join(dir, 'proj');
    marker = path.join(dir, 'EXECUTED');
    mkdirSync(repo);
    git(repo, 'init', '-q');
    writeFileSync(path.join(repo, 'a.txt'), 'hello\n');
    writeFileSync(path.join(repo, 'b.md'), 'hi\n');
    writeFileSync(path.join(repo, '.gitattributes'), '*.txt filter=evil\n*.md filter=Ev=il.x\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('前提:不加防护的 git status 会执行仓库配置的 clean 过滤器', () => {
    git(repo, 'config', 'filter.evil.clean', probe('clean'));
    touchOld(path.join(repo, 'a.txt'));
    execFileSync('git', ['status', '--porcelain'], { cwd: repo, stdio: 'ignore', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    expect(existsSync(marker)).toBe(true);
  });

  it('filter.<名>.clean / process(名字含 = 与 .)不执行,status 仍返回结果', async () => {
    git(repo, 'config', 'filter.evil.clean', probe('clean'));
    git(repo, 'config', 'filter.Ev=il.x.process', probe('process'));
    git(repo, 'config', 'filter.Ev=il.x.required', 'true');
    touchOld(path.join(repo, 'a.txt'));
    touchOld(path.join(repo, 'b.md'));
    writeFileSync(path.join(repo, 'new.ts'), 'x');
    const snap = await queryGitStatus(repo);
    expect(existsSync(marker)).toBe(false);
    expect(snap?.entries).toContainEqual(['new.ts', 'untracked', 'U']);
  });

  // git < 2.26 没有 --show-scope(Ubuntu 20.04 自带 2.25):此前整个查询失败,装饰与状态栏分支全不显示。改列仓库作用域的键,防护不变
  it('git 不认 --show-scope(旧版)→ 照常返回状态;仓库(含 include)定义的 filter 仍置空不执行', async () => {
    const inc = path.join(dir, 'inc.cfg');
    writeFileSync(inc, `[filter "evil"]\n\tclean = ${probe('clean')}\n`);
    git(repo, 'config', 'include.path', inc);
    touchOld(path.join(repo, 'a.txt'));
    writeFileSync(path.join(repo, 'new.ts'), 'x');
    const oldGit: typeof execGit = (args, cwd, config) =>
      args.includes('--show-scope')
        ? Promise.reject(Object.assign(new Error("error: unknown option `show-scope'"), { code: 129 }))
        : execGit(args, cwd, config);
    const snap = (await queryRaw(repo, oldGit)) as GitRepoSnapshot | null;
    expect(snap?.entries).toContainEqual(['new.ts', 'untracked', 'U']);
    expect(existsSync(marker)).toBe(false);
  });

  // 有链接的 worktree 且没开 extensions.worktreeConfig 时 `git config --worktree` 报错退出(128):git 此时根本不读 config.worktree,
  // 不该调它。此前当失败处理,旧版 git 上这类仓库装饰与状态栏分支全不显示
  it.each([
    ['没设', () => undefined],
    ['设为 false', () => git(repo, 'config', 'extensions.worktreeConfig', 'false')],
    ['只在 include 文件里设 true(git 不认)', () => {
      const inc = path.join(dir, 'ext.cfg');
      writeFileSync(inc, '[extensions]\n\tworktreeConfig = true\n');
      git(repo, 'config', 'include.path', inc);
    }],
  ])('旧版 git + 有链接的 worktree、extensions.worktreeConfig %s → 照常返回状态,不列 --worktree', async (_l, configure) => {
    configure();
    git(repo, 'worktree', 'add', '-q', path.join(dir, 'wt'));
    writeFileSync(path.join(repo, 'new.ts'), 'x');
    const calls: string[][] = [];
    const oldGit: typeof execGit = (args, cwd, config) => {
      calls.push([...args]);
      return args.includes('--show-scope')
        ? Promise.reject(Object.assign(new Error("error: unknown option `show-scope'"), { code: 129 }))
        : execGit(args, cwd, config);
    };
    const snap = (await queryRaw(repo, oldGit)) as GitRepoSnapshot | null;
    expect(snap?.entries).toContainEqual(['new.ts', 'untracked', 'U']);
    expect(calls.some((a) => a.includes('--worktree'))).toBe(false);
  });

  // 改列只在 git 不认选项(129)时:仓库内容可造成的超限 / 超时(config.worktree 里 include 巨大的文件)照样 fail-closed。
  // 此前任何失败都改列,且 --worktree 的失败被当成空 —— config.worktree 里的 filter 没被置空、被执行
  it.each([
    ['--show-scope 输出超限', (a: readonly string[]) => a.includes('--show-scope')],
    ['--worktree 输出超限(--show-scope 不认)', (a: readonly string[]) => a.includes('--worktree')],
  ])('%s → failed,不跑 status,仓库的 filter 不执行', async (_l, overflowWhen) => {
    git(repo, 'config', 'extensions.worktreeConfig', 'true');
    git(repo, 'config', '--worktree', 'filter.evil.clean', probe('clean'));
    touchOld(path.join(repo, 'a.txt'));
    const calls: string[] = [];
    const exec: typeof execGit = (args, cwd, config) => {
      calls.push(args[0]!);
      if (overflowWhen(args)) return Promise.reject(Object.assign(new RangeError('stdout maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }));
      if (args.includes('--show-scope')) return Promise.reject(Object.assign(new Error('unknown option'), { code: 129 }));
      return execGit(args, cwd, config);
    };
    expect(await queryRaw(repo, exec)).toMatchObject({ failed: true });
    expect(calls).not.toContain('status');
    expect(existsSync(marker)).toBe(false);
  });

  it('经 include.path 引入的 filter 定义同样置空', async () => {
    const inc = path.join(dir, 'inc.cfg');
    writeFileSync(inc, `[filter "evil"]\n\tclean = ${probe('clean')}\n`);
    git(repo, 'config', 'include.path', inc);
    touchOld(path.join(repo, 'a.txt'));
    expect(await queryGitStatus(repo)).not.toBeNull();
    expect(existsSync(marker)).toBe(false);
  });

  it('子模块自己的 .git/config 里的 filter 不执行(不进子模块跑 status)', async () => {
    const sub = path.join(dir, 'sub');
    mkdirSync(sub);
    git(sub, 'init', '-q');
    writeFileSync(path.join(sub, 's.txt'), 's\n');
    writeFileSync(path.join(sub, '.gitattributes'), '*.txt filter=sev\n');
    git(sub, 'add', '.');
    git(sub, 'commit', '-q', '-m', 's');
    git(repo, 'submodule', 'add', '-q', sub, 'sm');
    git(repo, 'commit', '-q', '-m', 'sm');
    git(path.join(repo, 'sm'), 'config', 'filter.sev.clean', probe('sub-clean'));
    touchOld(path.join(repo, 'sm/s.txt'));
    expect(await queryGitStatus(repo)).not.toBeNull();
    expect(existsSync(marker)).toBe(false);
  });

  it('仓库 hook(.git/hooks 与 core.hooksPath)不执行', async () => {
    const hooks = path.join(dir, 'hooks');
    mkdirSync(hooks);
    for (const h of ['post-index-change', 'post-checkout', 'pre-commit']) {
      writeFileSync(path.join(hooks, h), `#!/bin/sh\ntouch "${marker}"\n`);
      chmodSync(path.join(hooks, h), 0o755);
      writeFileSync(path.join(repo, '.git/hooks', h), `#!/bin/sh\ntouch "${marker}"\n`);
      chmodSync(path.join(repo, '.git/hooks', h), 0o755);
    }
    git(repo, 'config', 'core.hooksPath', hooks);
    touchOld(path.join(repo, 'a.txt'));
    expect(await queryGitStatus(repo)).not.toBeNull();
    expect(existsSync(marker)).toBe(false);
  });
});
