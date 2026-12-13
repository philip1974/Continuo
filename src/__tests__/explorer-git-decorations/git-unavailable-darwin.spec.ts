// BDD: explorer-git-decorations / macOS 未装命令行开发者工具(git 解析判定不可用)时,宿主的每条 git 调用路径都不再拉起
// git 子进程(/usr/bin/git 占位程序一执行就弹系统安装框):资源管理器 git 状态按「未装 git」静默无装饰,插件 SDK 的
// git 读对象 / git URL 安装按既有失败路径报错。解析本身(xcode-select 探测、只探测一次)见 electron/main/__tests__/git-command.test.ts。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ shell: { openExternal: vi.fn() } }));

const spawned: string[] = [];
vi.mock('node:child_process', async (orig) => ({
  ...(await orig<typeof import('node:child_process')>()),
  spawn: (cmd: string) => {
    spawned.push(cmd);
    throw new Error('spawn must not be called');
  },
  execFile: (cmd: string) => {
    spawned.push(cmd);
    throw new Error('execFile must not be called');
  },
}));

vi.mock('../../../electron/main/lib/git-command', () => ({
  resolveGitCommand: vi.fn(() =>
    Promise.reject(Object.assign(new Error('git unavailable: command line developer tools are not installed'), { code: 'ENOENT' })),
  ),
}));

import { execGit, queryGitStatus } from '../../../electron/main/services/git-status.service';
import { readGitBlob, resolveGitObjectStoreInScope } from '../../../electron/main/services/plugin-fs.service';
import { installFromGit } from '../../../electron/main/services/plugins.service';
import { ERROR_CODES } from '../../../electron/shared/error-codes';

let dir: string;
beforeEach(async () => {
  spawned.length = 0;
  dir = await mkdtemp(path.join(tmpdir(), 'git-unavailable-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('git 不可用(未装命令行开发者工具)', () => {
  it('资源管理器 git 状态:按非仓库 / 未装 git 返回 null,不拉起 git', async () => {
    await expect(execGit(['status'], dir)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await queryGitStatus(dir)).toBeNull();
    expect(spawned).toEqual([]);
  });

  it('插件 SDK 读 git 对象:定位对象库与读 blob 都失败,不拉起 git', async () => {
    await expect(resolveGitObjectStoreInScope(dir, 'a'.repeat(40), async (p) => p)).rejects.toThrow();
    await expect(readGitBlob(dir, 'a'.repeat(40))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(spawned).toEqual([]);
  });

  it('插件 git URL 安装:GIT_SPAWN_FAILED,不拉起 git', async () => {
    await expect(installFromGit('https://example.com/p.git', path.join(dir, 'plugins'))).rejects.toMatchObject({
      code: ERROR_CODES.GIT_SPAWN_FAILED,
    });
    expect(spawned).toEqual([]);
  });
});
