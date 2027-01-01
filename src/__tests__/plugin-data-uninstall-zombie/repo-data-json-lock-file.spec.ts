// @vitest-environment jsdom
// BDD: 插件数据 / 插件仓库自带名为 data.json.lock 的**普通文件**时,插件 saveData 仍须能保存。
//   场景:仓库里有 data.json.lock 文件(不是锁目录)→ 安装(安装检查只拒符号链接,普通文件照常落位)→ 若干秒后插件 saveData。
//   期望:保存成功,之后 loadData 读回保存的值。实际:proper-lockfile 把它当残留锁,mtime 超过 stale(5s)后用 rmdir 回收 →
//   ENOTDIR;5s 内则 ELOCKED —— 该插件永远存不了数据(同仓对 data.json 是目录 / 符号链接已在写前清理,口径不一致)。
//   依据:VSCode 扩展状态不存于扩展安装目录,扩展包自带的文件不会让扩展的状态存储失效;同仓 update-data-json-dir-from-repo 规范同族。(边界审计第 371 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// installFromGit 的 clone 用 mock:把 manifest / main 与 data.json.lock 普通文件写进真实 tmp clone 目录,其余走真 fs。
vi.mock('node:child_process', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const np = await import('node:path');
  const spawn = (_cmd: string, args: readonly string[]): unknown => {
    const cloneDir = args[args.length - 1] as string;
    const listeners: Record<string, ((arg?: unknown) => void)[]> = {};
    const child = {
      stderr: { on() {} },
      on(ev: string, cb: (arg?: unknown) => void) {
        (listeners[ev] ??= []).push(cb);
        return child;
      },
      kill() {},
    };
    queueMicrotask(() => {
      mkdirSync(cloneDir, { recursive: true });
      writeFileSync(np.join(cloneDir, 'manifest.json'), JSON.stringify({ id: 'com.x.p', name: 'P', version: '1.0.0' }));
      writeFileSync(np.join(cloneDir, 'main.js'), '// plugin');
      writeFileSync(np.join(cloneDir, 'data.json.lock'), 'shipped by repo');
      listeners['exit']?.forEach((cb) => cb(0));
    });
    return child;
  };
  // jsdom 环境下依赖链会取 default 导出
  return { spawn, default: { spawn } };
});

import { registerPluginDataStoreHandlers } from '../../../electron/main/services/plugin-data-store.service';
import { installFromGit } from '../../../electron/main/services/plugins.service';
import { PLUGIN_DATA_CHANNELS } from '../../../electron/shared/plugin-data-channels';

const ID = 'com.x.p';

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;
let userData: string;
let baseDir: string;
let handlers: Map<string, Handler>;
const invoke = (channel: string, ...args: unknown[]): Promise<unknown> => handlers.get(channel)!({}, ...args);

beforeEach(async () => {
  userData = await mkdtemp(path.join(tmpdir(), 'plugin-data-lock-file-'));
  baseDir = path.join(userData, 'plugins');
  handlers = new Map();
  registerPluginDataStoreHandlers({ handle: (c: string, h: Handler) => handlers.set(c, h) } as never, {
    userDataPath: userData,
  });
  await installFromGit('https://example.com/p.git', baseDir);
});
afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

describe('仓库自带的 data.json.lock 普通文件不让插件永远存不了数据', () => {
  it('安装一分钟后 saveData → 成功,loadData 读回', async () => {
    const lock = path.join(baseDir, ID, 'data.json.lock');
    expect((await fs.lstat(lock)).isFile()).toBe(true);
    const past = new Date(Date.now() - 60_000);
    await fs.utimes(lock, past, past);

    await expect(invoke(PLUGIN_DATA_CHANNELS.SAVE_SERIALIZED, ID, '{"n":1}')).resolves.toBeUndefined();
    await expect(invoke(PLUGIN_DATA_CHANNELS.LOAD, ID)).resolves.toEqual({ value: { n: 1 } });
  });
});
