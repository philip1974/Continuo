// BDD: statusbar-git-branch / git 目录被删后重建(同一路径):下次 status 成功时换掉停在旧目录上的监听(边界审计第 149 轮)
// 真实 fs.watch 的事件在本机沙箱里收不到(见 git-dir-watch.spec.ts 的真实仓库用例),这里只用它的 stale() 与桩监听。
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs, { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({
  BrowserWindow: { fromId: () => null },
  ipcMain: { handle: () => {} },
  app: { getPath: () => tmpdir() },
}));

import { createGitDirWatcher } from '../../../electron/main/ipc/git.ipc';
import {
  createGitDirWatchRegistry,
  GIT_DIR_CHANGE_COALESCE_MS,
  type GitDirWatcher,
} from '../../../electron/main/services/git-dir-watch.service';

let ws = '';
afterEach(() => {
  vi.useRealTimers();
  if (ws !== '') rmSync(ws, { recursive: true, force: true });
  ws = '';
});

describe('git 目录监听:.git 被删后重建', () => {
  it('生产监听:目录原样 → 不算失效;被删 / 删后重建 → 失效', () => {
    ws = realpathSync(mkdtempSync(path.join(tmpdir(), 'co-gd-')));
    const gitDir = path.join(ws, '.git');
    mkdirSync(gitDir);
    // 只测 stale():不真的起 fs.watch(沙箱里慢且收不到事件)
    const watch = vi.spyOn(fs, 'watch').mockReturnValue({ on: () => undefined, close: () => undefined } as unknown as fs.FSWatcher);
    const w = createGitDirWatcher(gitDir, () => {}, () => {});
    try {
      expect(w.stale?.()).toBe(false);
      rmSync(gitDir, { recursive: true });
      expect(w.stale?.()).toBe(true);
      mkdirSync(gitDir);
      expect(w.stale?.()).toBe(true);
    } finally {
      w.close();
      watch.mockRestore();
    }
  });

  it('同一 gitDir 再 ensure:监听没失效 → 不动;失效 → 关掉旧的重新挂,新监听的变化照常推送', () => {
    vi.useFakeTimers();
    const made: { stale: boolean; closed: boolean; fire: () => void }[] = [];
    const notify = vi.fn();
    const reg = createGitDirWatchRegistry({
      create: (_dir, onChange): GitDirWatcher => {
        const w = { stale: false, closed: false, fire: () => onChange('HEAD') };
        made.push(w);
        return { close: () => void (w.closed = true), stale: () => w.stale };
      },
      notify,
    });
    reg.ensure(1, '/repo/.git');
    const first = made.length;
    reg.ensure(1, '/repo/.git');
    expect(made.length).toBe(first);
    made[0]!.stale = true;
    reg.ensure(1, '/repo/.git');
    expect(made.length).toBe(first * 2);
    expect(made.slice(0, first).every((w) => w.closed)).toBe(true);
    made[first]!.fire();
    vi.advanceTimersByTime(GIT_DIR_CHANGE_COALESCE_MS);
    expect(notify).toHaveBeenCalledTimes(1);
    reg.release(1);
  });
});
