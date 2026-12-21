// BDD: statusbar-git-branch / main 侧:git status 快照带上当前 HEAD(分支名 / 尚无提交的分支 / detached 短 SHA / 非仓库 null)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  execGit,
  parseBranchHeader,
  queryGitStatus as queryRaw,
  readHead,
  type GitExec,
  type GitRepoSnapshot,
} from '../../../electron/main/services/git-status.service';

/** 这里只关心成功快照与 null(本轮失败的 failed 结果由 explorer-git-decorations 覆盖)。 */
const queryGitStatus = (root: string, exec?: GitExec) => queryRaw(root, exec) as Promise<GitRepoSnapshot | null>;

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('porcelain v1 -b 分支头解析', () => {
  // git wt-status.c wt_shortstatus_print_tracking 的全部形态
  it.each([
    ['## main', { name: 'main', detached: false }],
    ['## main...origin/main', { name: 'main', detached: false }],
    ['## main...origin/main [ahead 1]', { name: 'main', detached: false }],
    ['## main...origin/main [behind 2]', { name: 'main', detached: false }],
    ['## main...origin/main [ahead 1, behind 2]', { name: 'main', detached: false }],
    ['## main...origin/main [gone]', { name: 'main', detached: false }],
    ['## feat/x-y...upstream/feat/x-y', { name: 'feat/x-y', detached: false }],
    ['## No commits yet on trunk', { name: 'trunk', detached: false }],
    ['## Initial commit on trunk', { name: 'trunk', detached: false }],
    // 克隆空仓库:尚无提交且有上游(此前取到「No」)
    ['## No commits yet on main...origin/main [gone]', { name: 'main', detached: false }],
    ['## No commits yet on main...origin/main', { name: 'main', detached: false }],
    ['## Initial commit on main...origin/main [gone]', { name: 'main', detached: false }],
    ['## HEAD (no branch)', { name: '', detached: true }],
    // 分支名可含 `.`(不能含 `..`)、`[`、`#`、非 ASCII;上游同样
    ['## v1.2.x...origin/v1.2.x [ahead 3]', { name: 'v1.2.x', detached: false }],
    ['## fix[1]#2...origin/fix[1]#2', { name: 'fix[1]#2', detached: false }],
    ['## 功能/中文.分支', { name: '功能/中文.分支', detached: false }],
    ['## No commits yet on a.b...o/a.b [gone]', { name: 'a.b', detached: false }],
    // 全角空格 / NBSP 是合法分支名(git check-ref-format 只禁 ASCII 空格与控制字符;中文输入法下易打出)
    ['## 修复\u3000问题...origin/修复\u3000问题', { name: '修复\u3000问题', detached: false }],
    ['## a\u00a0b', { name: 'a\u00a0b', detached: false }],
    ['## No commits yet on 修复\u3000问题', { name: '修复\u3000问题', detached: false }],
  ])('%s', (token, head) => {
    expect(parseBranchHeader(token)).toEqual(head);
  });

  it('不是分支头 → null', () => {
    expect(parseBranchHeader(' M a.ts')).toBeNull();
    expect(parseBranchHeader('## ')).toBeNull();
    expect(parseBranchHeader('## a\tb')).toBeNull();
  });
});

describe('快照带 head', () => {
  it('status 带 --branch;分支头不算文件条目', async () => {
    const calls: (readonly string[])[] = [];
    const exec: GitExec = async (args) => {
      calls.push(args);
      if (args[0] === 'rev-parse') return 'true\n\n';
      if (args[0] === 'config') return '';
      return '## dev...origin/dev\0 M a.ts\0';
    };
    const snap = await queryGitStatus('/w', exec);
    expect(calls.find((a) => a[0] === 'status')).toContain('--branch');
    expect(snap?.head).toEqual({ name: 'dev', detached: false });
    expect(snap?.entries).toEqual([['a.ts', 'modified', 'M']]);
  });

  it('detached:再读 HEAD 提交,取前 8 位;读不到 → head=null(装饰照常)', async () => {
    const mk = (sha: string | null): GitExec => async (args) => {
      if (args[0] === 'rev-parse' && args.includes('--show-prefix')) return 'true\n\n';
      if (args[0] === 'rev-parse') {
        if (sha === null) throw new Error('bad');
        return `${sha}\n`;
      }
      if (args[0] === 'config') return '';
      return '## HEAD (no branch)\0?? n.ts\0';
    };
    const a = await queryGitStatus('/w', mk('0123456789abcdef0123456789abcdef01234567'));
    expect(a?.head).toEqual({ name: '01234567', detached: true });
    const b = await queryGitStatus('/w', mk(null));
    expect(b?.head).toBeNull();
    expect(b?.entries).toEqual([['n.ts', 'untracked', 'U']]);
  });
});

describe.skipIf(!hasGit())('真实仓库', () => {
  let repo: string;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@e', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
      cwd: repo,
      encoding: 'utf8',
    });
  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'git-head-'));
    git('init', '-q', '-b', 'trunk');
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it('尚无提交 → 分支名;提交后切分支 → 新分支名;checkout 提交 → 短 SHA', async () => {
    expect((await queryGitStatus(repo))?.head).toEqual({ name: 'trunk', detached: false });
    writeFileSync(path.join(repo, 'a.ts'), 'a\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    git('checkout', '-q', '-b', 'feature/one');
    expect((await queryGitStatus(repo))?.head).toEqual({ name: 'feature/one', detached: false });
    const sha = git('rev-parse', 'HEAD').trim();
    git('checkout', '-q', '--detach');
    expect((await queryGitStatus(repo))?.head).toEqual({ name: sha.slice(0, 8), detached: true });
  });

  it('分支名含全角空格 → 照常显示;status 回退路径(readHead)遇同名 tag 仍是分支名本身,不是 heads/main', async () => {
    writeFileSync(path.join(repo, 'a.ts'), 'a\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    git('checkout', '-q', '-b', '修复\u3000问题');
    expect((await queryGitStatus(repo))?.head).toEqual({ name: '修复\u3000问题', detached: false });
    git('checkout', '-q', 'trunk');
    git('tag', 'trunk');
    expect(await readHead(repo, path.join(repo, '.git'), execGit)).toEqual({ name: 'trunk', detached: false });
    // HEAD 指向远端跟踪引用(git 允许):不是取不到;写法同 status 分支头(`## refs/remotes/origin/x`),不随 status 超限而换
    git('update-ref', 'refs/remotes/origin/x', 'HEAD');
    git('symbolic-ref', 'HEAD', 'refs/remotes/origin/x');
    const viaStatus = (await queryGitStatus(repo))?.head;
    expect(viaStatus).toEqual({ name: 'refs/remotes/origin/x', detached: false });
    expect(await readHead(repo, path.join(repo, '.git'), execGit)).toEqual(viaStatus);
  });

  it('克隆空仓库(尚无提交、上游 [gone])→ 分支名,不是「No」', async () => {
    const origin = mkdtempSync(path.join(tmpdir(), 'git-head-origin-'));
    const clone = mkdtempSync(path.join(tmpdir(), 'git-head-clone-'));
    try {
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
      execFileSync('git', ['clone', '-q', origin, clone], { stdio: 'ignore' });
      expect((await queryGitStatus(clone))?.head).toEqual({ name: 'main', detached: false });
    } finally {
      rmSync(origin, { recursive: true, force: true });
      rmSync(clone, { recursive: true, force: true });
    }
  });

  it('变基中(停在冲突):分支名 + rebasing;链接的 worktree 读它自己的 git 目录;变基结束 → 恢复', async () => {
    writeFileSync(path.join(repo, 'a.ts'), 'base\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'topic');
    writeFileSync(path.join(repo, 'a.ts'), 'topic\n');
    git('commit', '-q', '-am', 'topic');
    git('checkout', '-q', 'trunk');
    writeFileSync(path.join(repo, 'a.ts'), 'trunk\n');
    git('commit', '-q', '-am', 'trunk');
    // 链接的 worktree 里变基(状态在 .git/worktrees/<名>/rebase-merge)
    const wt = `${repo}-wt`;
    git('worktree', 'add', '-q', wt, 'topic');
    try {
      const inWt = (...args: string[]) =>
        execFileSync('git', ['-c', 'user.email=t@e', '-c', 'user.name=t', '-c', 'core.editor=true', '-c', 'commit.gpgsign=false', ...args], { cwd: wt, encoding: 'utf8', stdio: 'pipe' });
      expect(() => inWt('rebase', 'trunk')).toThrow();
      expect((await queryGitStatus(wt))?.head).toEqual({ name: 'topic', detached: false, rebasing: true });
      // 主 worktree 不受影响
      expect((await queryGitStatus(repo))?.head).toEqual({ name: 'trunk', detached: false });
      inWt('rebase', '--abort');
      expect((await queryGitStatus(wt))?.head).toEqual({ name: 'topic', detached: false });
      // apply 后端(rebase-apply)同样识别
      expect(() => inWt('rebase', '--apply', 'trunk')).toThrow();
      expect((await queryGitStatus(wt))?.head).toEqual({ name: 'topic', detached: false, rebasing: true });
      inWt('rebase', '--abort');
    } finally {
      rmSync(wt, { recursive: true, force: true });
    }
  });

  it('从 detached HEAD 开始的变基:短 SHA + rebasing', async () => {
    writeFileSync(path.join(repo, 'a.ts'), 'base\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'topic');
    writeFileSync(path.join(repo, 'a.ts'), 'topic\n');
    git('commit', '-q', '-am', 'topic');
    git('checkout', '-q', 'trunk');
    writeFileSync(path.join(repo, 'a.ts'), 'trunk\n');
    git('commit', '-q', '-am', 'trunk');
    git('checkout', '-q', '--detach', 'topic');
    expect(() => git('rebase', 'trunk')).toThrow();
    const head = (await queryGitStatus(repo))?.head;
    expect(head?.rebasing).toBe(true);
    expect(head?.detached).toBe(true);
    expect(head?.name).toMatch(/^[0-9a-f]{8}$/);
  });

  it('不是仓库 → 整个快照 null', async () => {
    const plain = mkdtempSync(path.join(tmpdir(), 'git-head-plain-'));
    try {
      expect(await queryGitStatus(plain)).toBeNull();
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });
});
