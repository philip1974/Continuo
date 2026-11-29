// BDD: statusbar-git-branch / main 侧:git status 快照带上当前 HEAD(分支名 / 尚无提交的分支 / detached 短 SHA / 非仓库 null)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseBranchHeader, queryGitStatus, type GitExec } from '../../../electron/main/services/git-status.service';

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('porcelain v1 -b 分支头解析', () => {
  it.each([
    ['## main', { name: 'main', detached: false }],
    ['## main...origin/main [ahead 1, behind 2]', { name: 'main', detached: false }],
    ['## feat/x-y...upstream/feat/x-y', { name: 'feat/x-y', detached: false }],
    ['## No commits yet on trunk', { name: 'trunk', detached: false }],
    ['## Initial commit on trunk', { name: 'trunk', detached: false }],
    ['## HEAD (no branch)', { name: '', detached: true }],
  ])('%s', (token, head) => {
    expect(parseBranchHeader(token)).toEqual(head);
  });

  it('不是分支头 → null', () => {
    expect(parseBranchHeader(' M a.ts')).toBeNull();
    expect(parseBranchHeader('## ')).toBeNull();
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

  it('不是仓库 → 整个快照 null', async () => {
    const plain = mkdtempSync(path.join(tmpdir(), 'git-head-plain-'));
    try {
      expect(await queryGitStatus(plain)).toBeNull();
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });
});
