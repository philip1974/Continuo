// BDD: explorer-git-decorations / main 侧 git 状态:XY → 装饰、porcelain -z 解析、真实仓库查询、静默失败、只读 env、并发与合并、根取自窗口
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, symlinkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  classifyXY,
  createGitStatusService,
  execGit,
  gitStatusEnv,
  ignoreFileDirsOf,
  makeGitStatusHandler,
  parsePorcelainZ,
  queryGitStatus as queryRaw,
  type GitExec,
  type GitRepoSnapshot,
} from '../../../electron/main/services/git-status.service';

/** 成功快照 / null 的用例按快照取字段(本轮失败的 failed 结果在「静默失败」里按值比较)。 */
const queryGitStatus = (root: string, exec?: GitExec) => queryRaw(root, exec) as Promise<GitRepoSnapshot | null>;
const entriesOf = async (p: Promise<unknown>) => ((await p) as GitRepoSnapshot | null)?.entries;
import { GIT_STATUS_STALE } from '../../../electron/shared/git-status';
import { buildGitDecorationIndex, gitDecorationOf } from '../../panels/Explorer/git-decorations';

// git 输出的是长路径(Windows `C:/Users/runneradmin/…`),tmpdir() 在 Windows runner 上是 8.3 短名(`RUNNER~1`):
// realpathSync.native 两边都展开成同一磁盘真实路径再比
const canonical = (p: string): string => realpathSync.native(p);

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('XY 状态码 → 装饰', () => {
  it.each([
    ['??', 'untracked', 'U'],
    ['!!', 'ignored', ''],
    [' M', 'modified', 'M'],
    ['M ', 'modified', 'M'],
    ['MM', 'modified', 'M'],
    [' T', 'modified', 'T'],
    ['A ', 'added', 'A'],
    ['AM', 'modified', 'M'],
    [' A', 'added', 'A'],
    ['D ', 'deleted', 'D'],
    [' D', 'deleted', 'D'],
    ['R ', 'renamed', 'R'],
    // 第 171 轮 B 组:复制单独成类(此前归 renamed,提示「已重命名」与字母 C 不符;VSCode「Index Copied」)
    ['C ', 'copied', 'C'],
    ['CM', 'modified', 'M'],
    ['UU', 'conflict', '!'],
    ['AA', 'conflict', '!'],
    ['DD', 'conflict', '!'],
    ['AU', 'conflict', '!'],
    ['UD', 'conflict', '!'],
    ['UA', 'conflict', '!'],
    ['DU', 'conflict', '!'],
  ])('%s → %s %s', (xy, kind, letter) => {
    expect(classifyXY(xy)).toMatchObject({ kind, letter });
  });

  it('无法识别 → null', () => {
    expect(classifyXY('  ')).toBeNull();
    expect(classifyXY('XY')).toBeNull();
  });
});

describe('porcelain v1 -z 解析', () => {
  it('去工作区前缀、丢弃根外条目;重命名只取新路径', () => {
    const out = [' M sub/a.ts', '?? sub/new.ts', 'R  sub/b2.ts', 'sub/b.ts', ' M other/x.ts', '!! sub/dist/', ''].join('\0');
    expect(parsePorcelainZ(out, 'sub/')).toEqual([
      ['a.ts', 'modified', 'M'],
      ['new.ts', 'untracked', 'U'],
      ['b2.ts', 'renamed', 'R'],
      ['dist/', 'ignored', ''],
    ]);
  });

  it('同一路径多条:按 index < untracked < working tree < merge 取后者', () => {
    expect(parsePorcelainZ(['D  f.txt', '?? f.txt', ''].join('\0'), '')).toEqual([['f.txt', 'untracked', 'U']]);
  });

  it('工作区根本身在未跟踪 / 忽略目录内 → 记为 \'\'', () => {
    expect(parsePorcelainZ('!! build/\0', 'build/out/')).toEqual([['', 'ignored', '']]);
  });

  it('macOS:路径与前缀统一成 NFC(关掉 core.precomposeunicode 的仓库输出磁盘原样 NFD)', () => {
    const nfd = '\u1112\u1161\u11ab';
    const nfc = nfd.normalize('NFC');
    // 前缀 NFD、路径 NFC(或反之)也能去掉前缀
    expect(parsePorcelainZ([` M ${nfc}/${nfd}.ts`, `?? ${nfd}/d/`, ''].join('\0'), `${nfd}/`, 'darwin')).toEqual([
      [`${nfc}.ts`, 'modified', 'M'],
      ['d/', 'untracked', 'U'],
    ]);
  });
});

describe.skipIf(!hasGit())('真实仓库', () => {
  let repo: string;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@e', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
      cwd: repo,
      stdio: 'ignore',
    });
  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'git-deco-'));
    git('init', '-q');
    mkdirSync(path.join(repo, 'src'));
    writeFileSync(path.join(repo, 'src/a.ts'), 'a\n');
    writeFileSync(path.join(repo, 'src/old.ts'), 'old\n');
    writeFileSync(path.join(repo, '.gitignore'), 'dist/\n*.log\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it('快照带仓库的 core.ignorecase(未设 = false)', async () => {
    git('config', 'core.ignorecase', 'true');
    expect(await queryGitStatus(repo)).toMatchObject({ ignoreCase: true });
    git('config', '--unset', 'core.ignorecase');
    expect(await queryGitStatus(repo)).toMatchObject({ ignoreCase: false });
    // 读不到(超时等,非「未设」的退出 1)→ 不带,renderer 按平台
    const failing: GitExec = async (args, cwd, config) => {
      if (args[0] === 'config' && args.includes('core.ignorecase')) throw Object.assign(new Error('timeout'), { killed: true });
      return execGit(args, cwd, config);
    };
    const r = await queryGitStatus(repo, failing);
    expect(r && 'entries' in r && 'ignoreCase' in r).toBe(false);
  });

  it('修改 / 未跟踪 / 新增 / 重命名 / 忽略文件 / 忽略目录 / 未跟踪目录(-uall 逐个列文件,空目录不出现)/ 嵌套仓库', async () => {
    writeFileSync(path.join(repo, 'src/a.ts'), 'a2\n');
    writeFileSync(path.join(repo, 'src/new.ts'), 'n\n');
    writeFileSync(path.join(repo, 'staged.ts'), 's\n');
    git('add', 'staged.ts');
    git('mv', 'src/old.ts', 'src/renamed.ts');
    writeFileSync(path.join(repo, 'debug.log'), 'x');
    mkdirSync(path.join(repo, 'dist'));
    writeFileSync(path.join(repo, 'dist/out.js'), 'x');
    mkdirSync(path.join(repo, 'fresh'));
    writeFileSync(path.join(repo, 'fresh/f.ts'), 'x');
    mkdirSync(path.join(repo, 'fresh/sub'));
    writeFileSync(path.join(repo, 'fresh/sub/g.ts'), 'x');
    mkdirSync(path.join(repo, 'fresh/empty'));
    // 未跟踪目录里的嵌套仓库(其文件已在嵌套仓库提交)
    const nested = path.join(repo, 'fresh/nested');
    mkdirSync(nested);
    writeFileSync(path.join(nested, 'committed.ts'), 'x');
    const nestedGit = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.email=t@e', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
        cwd: nested,
        stdio: 'ignore',
      });
    nestedGit('init', '-q');
    nestedGit('add', '.');
    nestedGit('commit', '-q', '-m', 'n');
    const snap = await queryGitStatus(repo);
    expect(snap?.root).toBe(repo);
    expect(new Map(snap!.entries.map(([p, k, l]) => [p, `${k}:${l}`]))).toEqual(
      new Map([
        ['src/a.ts', 'modified:M'],
        ['src/new.ts', 'untracked:U'],
        ['staged.ts', 'added:A'],
        ['src/renamed.ts', 'renamed:R'],
        ['debug.log', 'ignored:'],
        ['dist/', 'ignored:'],
        ['fresh/f.ts', 'untracked:U'],
        ['fresh/sub/g.ts', 'untracked:U'],
        ['fresh/nested/', 'untracked:U'],
      ]),
    );
    // 内部带上 git 目录(git-dir-watch 用)
    expect(canonical(snap!.gitDir)).toBe(canonical(path.join(repo, '.git')));
    // 装饰:嵌套仓库目录本身着色、其内已提交文件不标 U;空目录不着色
    const i = buildGitDecorationIndex(snap!.entries);
    expect(gitDecorationOf(i, 'fresh/nested', true)?.kind).toBe('untracked');
    expect(gitDecorationOf(i, 'fresh/nested/committed.ts', false)).toBeNull();
    expect(gitDecorationOf(i, 'fresh/empty', true)).toBeNull();
    expect(gitDecorationOf(i, 'fresh/sub', true)?.kind).toBe('untracked');
  });

  it('工作区是仓库子目录:git 目录仍是仓库根的 .git(在工作区根外)', async () => {
    const snap = await queryGitStatus(path.join(repo, 'src'));
    expect(canonical(snap!.gitDir)).toBe(canonical(path.join(repo, '.git')));
    // 仓库顶层(工作区根外)的 .gitignore 所在目录供监听
    expect(snap!.ignoreFileDirs?.map(canonical)).toEqual([canonical(repo)]);
  });

  // Windows 文件名不能含换行
  it.skipIf(process.platform === 'win32')('工作区目录名含换行:前缀 / git 目录 / 顶层不因 rev-parse 按行输出而错位', async () => {
    const ws = path.join(repo, 'a\nb');
    mkdirSync(ws);
    writeFileSync(path.join(ws, 'f.txt'), 'x');
    const snap = await queryGitStatus(ws);
    expect(snap?.entries).toEqual([['f.txt', 'untracked', 'U']]);
    expect(canonical(snap!.gitDir)).toBe(canonical(path.join(repo, '.git')));
    expect(snap!.ignoreFileDirs?.map(canonical)).toEqual([canonical(repo)]);
  });

  // 链接的 worktree 的 info/exclude 在公共 git 目录(git rev-parse --git-path info/exclude);快照带上它供 git 目录监听
  it('公共 git 目录:主工作树 / 子目录 / 链接的 worktree 都是仓库的 .git', async () => {
    const wt = path.join(mkdtempSync(path.join(tmpdir(), 'git-deco-wt-')), 'wt');
    try {
      git('worktree', 'add', '-q', wt);
      const common = canonical(path.join(repo, '.git'));
      expect(canonical((await queryGitStatus(repo))!.commonDir!)).toBe(common);
      expect(canonical((await queryGitStatus(path.join(repo, 'src')))!.commonDir!)).toBe(common);
      const snap = (await queryGitStatus(wt))!;
      expect(canonical(snap.commonDir!)).toBe(common);
      expect(canonical(snap.gitDir)).not.toBe(common);
      // 工作区是指向仓库子目录的符号链接:git 给出的 `../.git` 相对物理 cwd
      const link = path.join(path.dirname(wt), 'proj');
      symlinkSync(path.join(repo, 'src'), link);
      expect(canonical((await queryGitStatus(link))!.commonDir!)).toBe(common);
    } finally {
      git('worktree', 'remove', '--force', wt);
      rmSync(path.dirname(wt), { recursive: true, force: true });
    }
  });

  // status 带 pathspec `.` 把跨工作区边界的暂存区重命名拆成 A / D;VSCode 在仓库顶层跑 status:新路径 R,旧路径不装饰
  it('工作区是仓库子目录:跨边界的暂存区重命名 → 新路径 R、旧路径不装饰(不是 A / D)', async () => {
    writeFileSync(path.join(repo, 'outside.txt'), 'outside content here\n');
    git('add', 'outside.txt');
    git('commit', '-q', '-m', 'outside');
    git('mv', 'outside.txt', 'src/came-in.txt');
    git('mv', 'src/old.ts', 'went-out.ts');
    writeFileSync(path.join(repo, 'src/fresh.ts'), 'fresh\n');
    git('add', 'src/fresh.ts');
    const snap = await queryGitStatus(path.join(repo, 'src'));
    expect([...snap!.entries].sort()).toEqual([
      ['came-in.txt', 'renamed', 'R'],
      ['fresh.ts', 'added', 'A'],
    ]);
  });

  // 第 100 轮:diff.relative = true 时 diff 输出相对 cwd 的路径,拼不回去,退化成 A
  it('diff.relative = true:跨边界的 git mv 仍拼成重命名', async () => {
    writeFileSync(path.join(repo, 'outside.txt'), 'outside content here\n');
    git('add', 'outside.txt');
    git('commit', '-q', '-m', 'outside');
    git('config', 'diff.relative', 'true');
    git('mv', 'outside.txt', 'src/came-in.txt');
    const snap = await queryGitStatus(path.join(repo, 'src'));
    expect(snap!.entries).toEqual([['came-in.txt', 'renamed', 'R']]);
  });

  // `[status] renames`(只写键名,git 视为 true)优先于 diff.renames = false:仓库顶层 status 是 R
  it('status.renames 只写键名(= true)、diff.renames = false:跨边界的 git mv 仍拼成重命名', async () => {
    writeFileSync(path.join(repo, 'outside.txt'), 'outside content here\n');
    git('add', 'outside.txt');
    git('commit', '-q', '-m', 'outside');
    git('config', 'diff.renames', 'false');
    appendFileSync(path.join(repo, '.git', 'config'), '[status]\n\trenames\n');
    git('mv', 'outside.txt', 'src/came-in.txt');
    const snap = await queryGitStatus(path.join(repo, 'src'));
    expect(snap!.entries).toEqual([['came-in.txt', 'renamed', 'R']]);
  });

  // `renames =`(空值,git 布尔解析为 false):仓库顶层 status 是 A / D
  it('status.renames 写成空值(= false):跨边界的 git mv 不拼成重命名', async () => {
    writeFileSync(path.join(repo, 'outside.txt'), 'outside content here\n');
    git('add', 'outside.txt');
    git('commit', '-q', '-m', 'outside');
    appendFileSync(path.join(repo, '.git', 'config'), '[status]\n\trenames =\n');
    git('mv', 'outside.txt', 'src/came-in.txt');
    const snap = await queryGitStatus(path.join(repo, 'src'));
    expect(snap!.entries).toEqual([['came-in.txt', 'added', 'A']]);
  });

  // 关了重命名检测(status.renames / diff.renames = false):仓库顶层 status 本来就是 A / D,不拼回
  it.each([['status.renames'], ['diff.renames']])('%s = false:跨边界的 git mv 仍是新增', async (key) => {
    writeFileSync(path.join(repo, 'outside.txt'), 'outside content here\n');
    git('add', 'outside.txt');
    git('commit', '-q', '-m', 'outside');
    git('config', key, 'false');
    git('mv', 'outside.txt', 'src/came-in.txt');
    const snap = await queryGitStatus(path.join(repo, 'src'));
    expect(snap!.entries).toEqual([['came-in.txt', 'added', 'A']]);
  });

  it('工作区是仓库子目录:路径相对工作区根,根外变化不出现', async () => {
    writeFileSync(path.join(repo, 'src/a.ts'), 'a2\n');
    writeFileSync(path.join(repo, 'top.ts'), 'x');
    const snap = await queryGitStatus(path.join(repo, 'src'));
    expect(snap?.entries).toEqual([['a.ts', 'modified', 'M']]);
  });

  // 第 300 轮 A1:子模块按 .gitmodules 识别(VSCode Repository.getSubmodules 读 .gitmodules,collectSubmoduleDecorationData
  // 最后执行覆盖其 status 记录)→ submodule / S,有无新提交都一样;工作区是仓库子目录时路径相对工作区根
  it('子模块(有新提交 / 未修改)→ submodule / S;工作区是子目录时同样识别', async () => {
    const src = mkdtempSync(path.join(tmpdir(), 'git-deco-subsrc-'));
    try {
      const srcGit = (...args: string[]) =>
        execFileSync('git', ['-c', 'user.email=t@e', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
          cwd: src,
          stdio: 'ignore',
        });
      srcGit('init', '-q');
      writeFileSync(path.join(src, 's.ts'), 's\n');
      srcGit('add', '.');
      srcGit('commit', '-q', '-m', 's');
      git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', src, 'src/mod');
      git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', src, 'clean');
      git('commit', '-q', '-m', 'subs');
      // src/mod 内再提交 → 父仓库 ` M src/mod`
      execFileSync('git', ['-c', 'user.email=t@e', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'x'], {
        cwd: path.join(repo, 'src/mod'),
        stdio: 'ignore',
      });
      const snap = await queryGitStatus(repo);
      expect(new Map(snap!.entries.map(([p, k, l]) => [p, `${k}:${l}`]))).toEqual(
        new Map([
          ['src/mod', 'submodule:S'],
          ['clean', 'submodule:S'],
        ]),
      );
      const i = buildGitDecorationIndex(snap!.entries);
      expect(gitDecorationOf(i, 'src', true)).toBeNull();
      const sub = await queryGitStatus(path.join(repo, 'src'));
      expect(sub?.entries).toEqual([['mod', 'submodule', 'S']]);
    } finally {
      rmSync(src, { recursive: true, force: true });
    }
  });

  it('不写 index、不留 index.lock(GIT_OPTIONAL_LOCKS=0)', async () => {
    writeFileSync(path.join(repo, 'src/a.ts'), 'a2\n');
    const index = path.join(repo, '.git/index');
    const before = statSync(index).mtimeMs;
    await new Promise((r) => setTimeout(r, 20));
    await queryGitStatus(repo);
    expect(existsSync(path.join(repo, '.git/index.lock'))).toBe(false);
    expect(statSync(index).mtimeMs).toBe(before);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('index 读不了(chmod 000)→ failed 而非 null;恢复后照常', async () => {
    const index = path.join(repo, '.git/index');
    chmodSync(index, 0o000);
    try {
      expect(await queryGitStatus(repo)).toMatchObject({ failed: true, gitDir: realpathSync(path.join(repo, '.git')), ignoreFileDirs: [] });
    } finally {
      chmodSync(index, 0o644);
    }
    expect((await queryGitStatus(repo))?.head?.name).toBeTruthy();
  });

  it('不是仓库 → null', async () => {
    const plain = mkdtempSync(path.join(tmpdir(), 'git-deco-plain-'));
    try {
      expect(await queryGitStatus(plain)).toBeNull();
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });
});

describe('静默失败', () => {
  it('git 不存在 / rev-parse 失败 → null', async () => {
    const exec: GitExec = () => Promise.reject(Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }));
    expect(await queryGitStatus('/w', exec)).toBeNull();
  });

  it('不在工作树内(rev-parse 输出非 true)→ null,不再跑 status', async () => {
    const calls: string[] = [];
    const exec: GitExec = async (args) => {
      calls.push(args[0]!);
      return 'false\n';
    };
    expect(await queryGitStatus('/w', exec)).toBeNull();
    expect(calls).toEqual(['rev-parse']);
  });

  // 第 171 轮 B 组:此前与「不是仓库」同为 null,renderer 收到即清空全部装饰与状态栏分支
  it('是仓库但 status 失败(超时 / index 读不了)→ failed(带 gitDir),不是 null', async () => {
    const exec: GitExec = async (args) => {
      if (args[0] === 'rev-parse') return 'true\n\n/w/.git\n';
      if (args[0] === 'config') return '';
      throw Object.assign(new Error('killed'), { killed: true, signal: 'SIGKILL' });
    };
    expect(await queryGitStatus('/w', exec)).toEqual({ failed: true, gitDir: '/w/.git', ignoreFileDirs: [] });
  });

  // 第 320 轮 B 组:status 每次超过 10 秒被杀的仓库,此前只回 failed → 分支项永远不出现
  it('status 超时 → failed(装饰保留上一份),HEAD 经 symbolic-ref 单独读并带上', async () => {
    const exec: GitExec = async (args) => {
      if (args[0] === 'rev-parse') return 'true\n\n/w/.git\n/w\n';
      if (args[0] === 'config') return '';
      if (args[0] === 'symbolic-ref') return 'refs/heads/slow-branch\n';
      throw Object.assign(new Error('killed'), { killed: true, signal: 'SIGKILL' });
    };
    expect(await queryGitStatus('/w', exec)).toEqual({
      failed: true,
      gitDir: '/w/.git',
      ignoreFileDirs: [],
      head: { name: 'slow-branch', detached: false },
    });
  });

  it('工作区是仓库子目录:给出仓库顶层到工作区根之间(不含工作区根)的各级目录,供监听其中的 .gitignore', async () => {
    const calls: (readonly string[])[] = [];
    const exec: GitExec = async (args) => {
      calls.push(args);
      if (args[0] === 'rev-parse') return 'true\na/b/\n/w/.git\n/w\n';
      if (args[0] === 'config') return '';
      return '## main\0';
    };
    expect(await queryGitStatus('/w/a/b', exec)).toMatchObject({ ignoreFileDirs: [path.join('/w'), path.join('/w', 'a')] });
    expect(calls[0]).toContain('--show-toplevel');
    expect(ignoreFileDirsOf('/w', '')).toEqual([]);
    expect(ignoreFileDirsOf('', 'a/')).toEqual([]);
  });

  it('子模块:读工作区根所在仓库顶层的 .gitmodules(只认同时有 path 与 url 的节,同 VSCode parseGitmodules);读不到 → 照常', async () => {
    const files: string[] = [];
    const exec = (gitmodules: () => string): GitExec => async (args) => {
      if (args[0] === 'rev-parse') return 'true\na/b/\n/w/.git\n';
      if (args[0] === 'config' && args[1] === '--file') {
        files.push(args[2]!);
        return gitmodules();
      }
      if (args[0] === 'config') return '';
      return ' M a/b/m.x\0 M a/b/nourl\0 M a/b/f.ts\0';
    };
    const out = ['submodule.m.x.path\na/b/m.x', 'submodule.m.x.url\n../r', 'submodule.n.path\na/b/nourl', 'submodule.o.url\n../o', 'submodule.o.path\nother', ''].join('\0');
    expect(await entriesOf(queryGitStatus('/w/a/b', exec(() => out)))).toEqual([
      ['m.x', 'submodule', 'S'],
      ['nourl', 'modified', 'M'],
      ['f.ts', 'modified', 'M'],
    ]);
    expect(files).toEqual(['../../.gitmodules']);
    const failing = exec(() => {
      throw new Error('exit 1');
    });
    expect(await entriesOf(queryGitStatus('/w/a/b', failing))).toEqual([
      ['m.x', 'modified', 'M'],
      ['nourl', 'modified', 'M'],
      ['f.ts', 'modified', 'M'],
    ]);
  });

  it('读配置失败 → failed(fail-closed:不跑 status)', async () => {
    const calls: string[] = [];
    const exec: GitExec = async (args) => {
      calls.push(args[0]!);
      if (args[0] === 'rev-parse') return 'true\n\n/w/.git\n';
      throw new Error('config failed');
    };
    expect(await queryGitStatus('/w', exec)).toEqual({ failed: true, gitDir: '/w/.git', ignoreFileDirs: [] });
    // 不是「git 不认选项」(129)的失败不改列(旧版 git 才改列,见 git-status-untrusted-repo.spec)
    expect(calls).toEqual(['rev-parse', 'config']);
  });

  it('status 输出超限 → 本轮无装饰,HEAD 经 symbolic-ref 单独读(分支项照常)', async () => {
    const overflow = () => Object.assign(new RangeError('stdout maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
    const branch: GitExec = async (args) => {
      if (args[0] === 'rev-parse') return 'true\n\n/w/.git\n';
      if (args[0] === 'config') return '';
      if (args[0] === 'symbolic-ref') return 'refs/heads/feature/x\n';
      throw overflow();
    };
    expect(await queryGitStatus('/w', branch)).toEqual({
      root: '/w',
      entries: [],
      head: { name: 'feature/x', detached: false },
      gitDir: '/w/.git',
      ignoreFileDirs: [],
    });
    const detached: GitExec = async (args) => {
      if (args[0] === 'rev-parse' && args.includes('--show-prefix')) return 'true\n\n/w/.git\n';
      if (args[0] === 'rev-parse') return '0123456789abcdef0123456789abcdef01234567\n';
      if (args[0] === 'config') return '';
      if (args[0] === 'symbolic-ref') throw new Error('exit 1');
      throw overflow();
    };
    expect((await queryGitStatus('/w', detached))?.head).toEqual({ name: '01234567', detached: true });
  });
});

describe('只读、加固的 git 环境', () => {
  it('GIT_OPTIONAL_LOCKS=0、强制 core.fsmonitor=false、禁传输、剥离宿主机密与 GIT_DIR', () => {
    const saved = { ...process.env };
    process.env.CONTINUO_MCP_TOKEN = 'secret';
    process.env.GIT_DIR = '/elsewhere/.git';
    try {
      const env = gitStatusEnv();
      expect(env.GIT_OPTIONAL_LOCKS).toBe('0');
      expect(env.GIT_TERMINAL_PROMPT).toBe('0');
      expect(env.GIT_ALLOW_PROTOCOL).toBe('');
      expect(env.CONTINUO_MCP_TOKEN).toBeUndefined();
      expect(env.GIT_DIR).toBeUndefined();
      const n = Number(env.GIT_CONFIG_COUNT);
      const keys = Array.from({ length: n }, (_, i) => `${env[`GIT_CONFIG_KEY_${i}`]}=${env[`GIT_CONFIG_VALUE_${i}`]}`);
      expect(keys).toContain('core.fsmonitor=false');
    } finally {
      process.env = saved;
    }
  });

  it.skipIf(!hasGit() || process.platform === 'win32')('参数数组形式执行,不经 shell(参数里的 shell 元字符原样交给 git)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'git-deco-sh-'));
    const marker = path.join(dir, 'pwned');
    try {
      await execGit(['--version', `$(touch ${marker})`, `;touch ${marker}`], dir);
      expect(existsSync(marker)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('并发与合并', () => {
  function controlledExec() {
    const pending: { args: readonly string[]; cwd: string; resolve: (s: string) => void }[] = [];
    // 读配置那一步直接答空(不计入 pending):这里只关心 rev-parse / status 的排队
    const exec: GitExec = (args, cwd) =>
      args[0] === 'config' ? Promise.resolve('') : new Promise((resolve) => pending.push({ args, cwd, resolve }));
    const flush = () => new Promise((r) => setTimeout(r, 0));
    return { exec, pending, flush };
  }

  it('同一根:一次在跑 + 一次排队,排队期间的请求合并', async () => {
    const { exec, pending, flush } = controlledExec();
    const svc = createGitStatusService(exec, 2);
    const a = svc.status('/w');
    await flush();
    const b = svc.status('/w');
    const c = svc.status('/w');
    expect(b).toBe(c);
    expect(pending).toHaveLength(1); // 第二次在等第一次
    pending[0]!.resolve('true\n\n');
    await flush();
    pending[1]!.resolve(' M a\0');
    expect(await entriesOf(a)).toEqual([['a', 'modified', 'M']]);
    await flush();
    expect(pending).toHaveLength(3); // 排队那次开始
    pending[2]!.resolve('true\n\n');
    await flush();
    pending[3]!.resolve('?? b\0');
    expect(await entriesOf(b)).toEqual([['b', 'untracked', 'U']]);
  });

  it('全局并发上限:超出的根等待空位', async () => {
    const { exec, pending, flush } = controlledExec();
    const svc = createGitStatusService(exec, 1);
    const a = svc.status('/a');
    const b = svc.status('/b');
    await flush();
    expect(pending.map((p) => p.cwd)).toEqual(['/a']);
    pending[0]!.resolve('false\n');
    expect(await a).toBeNull();
    await flush();
    expect(pending.map((p) => p.cwd)).toEqual(['/a', '/b']);
    pending[1]!.resolve('false\n');
    expect(await b).toBeNull();
  });
});

describe('IPC 处理:根取自发送窗口', () => {
  it('用窗口登记的工作区根作 cwd', async () => {
    const roots: string[] = [];
    const snap: GitRepoSnapshot = { root: '/ws', entries: [], head: null, gitDir: '/ws/.git' };
    const handle = makeGitStatusHandler(
      {
        status: async (root) => {
          roots.push(root);
          return snap;
        },
      },
      (id) => (id === 1 ? '/ws' : null),
    );
    expect(await handle({ id: 1 }, '/ws')).toBe(snap);
    expect(roots).toEqual(['/ws']);
  });

  it('renderer 期望的根与本窗口登记的根不符(换根后 notify-root 尚未到达)→ stale,不跑 git;cwd 只用登记根', async () => {
    const roots: string[] = [];
    const handle = makeGitStatusHandler(
      {
        status: async (root) => {
          roots.push(root);
          return { root, entries: [], head: null, gitDir: `${root}/.git` };
        },
      },
      (id) => (id === 1 ? '/old' : null),
    );
    expect(await handle({ id: 1 }, '/new')).toEqual(GIT_STATUS_STALE);
    expect(await handle({ id: 2 }, '/new')).toEqual(GIT_STATUS_STALE); // 从「未打开文件夹」首次打开:登记还没到
    expect(roots).toEqual([]);
  });
});
