// 资源管理器 git 状态装饰的 IPC 接线:git:status 走 safeHandle 管线(frame 信任 + zod),根取自发送窗口的工作区登记
//(入参的 root 只用来与登记根比对,不符 → STALE)。
// 工作区信任:本窗口文件夹未受信任(受限模式)→ 不跑任何 git 子进程,回 null(无装饰);信任状态未求出时等它求出;
// 信任服务未注册 → 同样按不受信任处理(fail-closed)。VSCode 受限模式下 git 扩展不激活(不支持不受信任的工作区)。
// 查询成功 / 本轮失败(仍是仓库)→ 对本窗口挂上 git 目录监听(git-dir-watch.service,VSCode DotGitWatcher),变化推 git:repo-changed;
// 非仓库 / 受限模式 → 释放;关窗由 index.ts 调 releaseGitDirWatch。
// 逻辑在 services/git-status.service(可单测)。BDD: src/__tests__/explorer-git-decorations/、src/__tests__/workspace-trust/、
// src/__tests__/statusbar-git-branch/

import fs from 'node:fs';
import { BrowserWindow } from 'electron';
import { z } from 'zod';
import { safeHandleWithWindow } from '../safe-handle';
import { ERROR_CODES } from '../../shared/error-codes';
import { GIT_CHANNELS, GIT_STATUS_FAILED, type GitStatusResult, type GitStatusStale } from '../../shared/git-status';
import { ROOT_MAX } from '../../shared/window-create-schema';
import { getWorkspaceRoot } from '../services/window-workspace-roots.service';
import { createGitStatusService, makeGitStatusHandler, type GitRepoQueryResult } from '../services/git-status.service';
import {
  createGitDirWatchRegistry,
  type GitDirWatcherCreator,
  type GitDirWatchRegistry,
} from '../services/git-dir-watch.service';
import { getWorkspaceTrust } from './workspace-trust.ipc';

/** renderer 当前的工作区根(只与登记根比对,不作 cwd)。 */
const StatusInput = z.object({ root: z.string().min(1).max(ROOT_MAX) });

type GitHandler<R = GitStatusResult> = (win: { readonly id: number }, expectedRoot: string) => Promise<R>;

/** 在 git 处理前按工作区信任把关:根不符照旧交给原处理(STALE);未受信任 → null,不调用原处理(不跑 git)。 */
export function gateGitByWorkspaceTrust<R>(
  handle: GitHandler<R>,
  getRoot: (windowId: number) => string | null,
  isTrusted: (windowId: number, root: string) => Promise<boolean>,
): GitHandler<R | null> {
  return async (win, expectedRoot) => {
    if (getRoot(win.id) !== expectedRoot) return handle(win, expectedRoot);
    return (await isTrusted(win.id, expectedRoot)) ? handle(win, expectedRoot) : null;
  };
}

/**
 * 查询结果 → 本窗口的 git 目录监听:快照 / 本轮失败(仍是仓库)→ ensure(gitDir);null(非仓库 / 受限模式)→ release;STALE 不动。
 * 查询期间窗口已关(isAlive=false)→ 不再挂。发给 renderer 的快照去掉 gitDir / ignoreFileDirs,失败只回 GIT_STATUS_FAILED
 *(单独读到的 HEAD 一并带上)。
 * 监听按窗口只有一份:查询期间本窗口换了根(旧根慢查询迟到),或之后又发起了同根的更新查询 → 结果照常返回,不动监听
 *(否则会换回旧仓库 / 释放掉新根的监听)。
 */
export function watchGitDirOnStatus(
  handle: GitHandler<GitRepoQueryResult | GitStatusStale>,
  registry: Pick<GitDirWatchRegistry, 'ensure' | 'release'>,
  isAlive: (windowId: number) => boolean,
  getRoot: (windowId: number) => string | null,
  /** 每窗口最近一次「发起时根即登记根」的查询;只有它的结果能动监听。查询结束(含抛错 / 根已变 / 窗口已关)即删(参数仅供测试观察)。 */
  latest: Map<number, object> = new Map(),
): GitHandler {
  return async (win, expectedRoot) => {
    const token = {};
    if (getRoot(win.id) === expectedRoot) latest.set(win.id, token);
    let mine = false;
    let r: GitRepoQueryResult | GitStatusStale;
    try {
      r = await handle(win, expectedRoot);
    } finally {
      mine = latest.get(win.id) === token;
      if (mine) latest.delete(win.id);
    }
    const current = mine && getRoot(win.id) === expectedRoot;
    if (r === null) {
      if (current) registry.release(win.id);
      return null;
    }
    if ('stale' in r) return r;
    const watch = current && isAlive(win.id);
    if ('failed' in r) {
      if (watch && r.gitDir !== undefined) registry.ensure(win.id, r.gitDir, r.ignoreFileDirs, r.commonDir);
      return r.head === undefined ? GIT_STATUS_FAILED : { failed: true, head: r.head };
    }
    const { gitDir, ignoreFileDirs, commonDir, ...snapshot } = r;
    if (watch) registry.ensure(win.id, gitDir, ignoreFileDirs, commonDir);
    return snapshot;
  };
}

/** 生产监听(导出仅供回归测试):非递归 fs.watch(各平台都支持),不拖住进程退出。 */
export const createGitDirWatcher: GitDirWatcherCreator = (dir, onChange, onError) => {
  const watcher = fs.watch(dir, { persistent: false, recursive: false }, (_eventType, filename) => {
    onChange(filename ?? undefined);
  });
  watcher.on('error', () => onError());
  // 目录身份 = inode + 创建时间:ext4 等删掉后立即重建常复用同一 inode 号(只比 inode 认不出「删后重建」,旧监听停在已删的
  // 目录上、分支名不再更新);创建时间随重建必变。文件系统给不出创建时间时 birthtimeNs 为 0,退化为只比 inode。
  const identityOf = (): string | undefined => {
    try {
      const st = fs.statSync(dir, { bigint: true });
      return `${st.ino}:${st.birthtimeNs}`;
    } catch {
      return undefined;
    }
  };
  const identity = identityOf();
  return { close: () => watcher.close(), stale: () => identityOf() !== identity };
};

const gitDirWatches = createGitDirWatchRegistry({
  create: createGitDirWatcher,
  notify: (windowId) => {
    const win = BrowserWindow.fromId(windowId);
    if (win === null || win.isDestroyed() || win.webContents.isDestroyed()) {
      gitDirWatches.release(windowId);
      return;
    }
    win.webContents.send(GIT_CHANNELS.REPO_CHANGED);
  },
});

/** 关窗释放本窗口的 git 目录监听(index.ts 的 closed 处理)。 */
export function releaseGitDirWatch(windowId: number): void {
  gitDirWatches.release(windowId);
}

export function registerGitIpc(): void {
  const handle = watchGitDirOnStatus(
    gateGitByWorkspaceTrust(
      makeGitStatusHandler(createGitStatusService(), getWorkspaceRoot),
      getWorkspaceRoot,
      async (windowId, root) => (await getWorkspaceTrust()?.isWindowTrusted(windowId, root)) ?? false,
    ),
    gitDirWatches,
    (windowId) => {
      const win = BrowserWindow.fromId(windowId);
      return win !== null && !win.isDestroyed();
    },
    getWorkspaceRoot,
  );
  safeHandleWithWindow(GIT_CHANNELS.STATUS, StatusInput, (input, win) => handle(win, input.root), ERROR_CODES.NO_WINDOW);
}
