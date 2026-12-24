// BDD: explorer-git-decorations / rev-parse 的瞬时失败(超时被杀 / 起不了进程)不是「非仓库」:保留上一份装饰与分支项,git 目录监听不动
//(边界审计第 129 轮)。git 正常退出报不是仓库 / 未装 git → 仍是 null。
import { describe, expect, it, vi } from 'vitest';
import { queryGitStatus, makeGitStatusHandler, createGitStatusService, type GitExec } from '../../../electron/main/services/git-status.service';
import { watchGitDirOnStatus } from '../../../electron/main/ipc/git.ipc';

vi.mock('electron', () => ({
  BrowserWindow: { fromId: () => null },
  ipcMain: { handle: vi.fn() },
  app: { getPath: () => '/nonexistent' },
}));

const timeoutErr = () => Object.assign(new Error('Command failed: git rev-parse'), { killed: true, signal: 'SIGKILL', code: null });
const spawnErr = () => Object.assign(new Error('spawn git EAGAIN'), { code: 'EAGAIN', errno: -35, syscall: 'spawn git' });

describe('git rev-parse 瞬时失败', () => {
  it.each([['超时被杀', timeoutErr], ['spawn EAGAIN', spawnErr]])('%s → failed(保留上一份)', async (_n, mk) => {
    const exec: GitExec = async (args) => {
      if (args[0] === 'rev-parse') throw mk();
      return '';
    };
    const r = await queryGitStatus('/w', exec);
    expect(r).toEqual({ failed: true });
  });

  it('经 IPC 包装:上一轮成功挂了监听,这一轮 rev-parse 超时 → 监听不释放,renderer 收到 failed', async () => {
    let fail = false;
    const exec: GitExec = async (args) => {
      if (args[0] === 'rev-parse' && args.includes('--is-inside-work-tree')) {
        if (fail) throw timeoutErr();
        return 'true\n\n/w/.git\n/w\n.git\n';
      }
      if (args[0] === 'status') return '## main\0 M a.ts\0';
      return '';
    };
    const registry = { ensure: vi.fn(), release: vi.fn() };
    const handler = watchGitDirOnStatus(
      makeGitStatusHandler(createGitStatusService(exec), () => '/w'),
      registry,
      () => true,
      () => '/w',
    );
    const first = await handler({ id: 1 }, '/w');
    expect(first).not.toBeNull();
    expect(registry.ensure).toHaveBeenCalledTimes(1);
    fail = true;
    const second = await handler({ id: 1 }, '/w');
    expect({ second, released: registry.release.mock.calls.length }).toEqual({ second: expect.objectContaining({ failed: true }), released: 0 });
  });

  it.each([
    ['git 正常退出报不是仓库(退出码 128)', () => Object.assign(new Error('fatal: not a git repository'), { code: 128, killed: false, signal: null })],
    ['未装 git(ENOENT)', () => Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })],
  ])('%s → 仍是 null(非仓库:清空)', async (_n, mk) => {
    const exec: GitExec = async () => {
      throw mk();
    };
    expect(await queryGitStatus('/w', exec)).toBeNull();
  });
});
