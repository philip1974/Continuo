// BDD: statusbar-git-branch / 变基分支名的读取不会被 FIFO 挂住(边界审计第 148 轮)
// readRebaseBranch 读 `<gitDir>/rebase-merge/head-name`:该路径受工作区内容控制(.git 可以是任何人做好的目录),
// 是 FIFO 时阻塞式 open 永不返回 → 永久占住一个 libuv 线程池线程 + git 状态查询的一个并发名额(共 2 个)。
// 主进程读这类路径须带 O_NONBLOCK(lib/read-fh-capped 的 openForReadNonBlocking);这里不真的建 FIFO,只断言 open 的标志。
import { constants, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ flags: [] as unknown[] }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  const open: typeof real.open = (p, flags, mode) => {
    if (String(p).endsWith('head-name')) h.flags.push(flags);
    return real.open(p, flags, mode);
  };
  return { ...real, open, default: { ...real, open } };
});
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const open: typeof real.promises.open = (p, flags, mode) => {
    if (String(p).endsWith('head-name')) h.flags.push(flags);
    return real.promises.open(p, flags, mode);
  };
  const promises = { ...real.promises, open };
  return { ...real, promises, default: { ...real, promises } };
});

import { readRebaseBranch } from '../../../electron/main/services/git-status.service';
import { setupTempDirs } from '../_helpers/tmp-dir';

const tmp = setupTempDirs();

describe.skipIf(process.platform === 'win32')('readRebaseBranch 打开 head-name 不会被 FIFO 挂住', () => {
  it('open 带 O_NONBLOCK(普通文件照常读出分支名)', async () => {
    const gitDir = await tmp.make('gitdir-');
    mkdirSync(path.join(gitDir, 'rebase-merge'));
    writeFileSync(path.join(gitDir, 'rebase-merge', 'head-name'), 'refs/heads/topic\n');
    expect(await readRebaseBranch(gitDir)).toBe('topic');
    expect(h.flags).toHaveLength(1);
    const flags = h.flags[0];
    expect(typeof flags).toBe('number');
    expect((flags as number) & constants.O_NONBLOCK).toBe(constants.O_NONBLOCK);
  });
  it('head-name 不是普通文件(目录)→ 当取不到', async () => {
    const gitDir = await tmp.make('gitdir-');
    mkdirSync(path.join(gitDir, 'rebase-merge', 'head-name'), { recursive: true });
    expect(await readRebaseBranch(gitDir)).toBe('');
  });
});
