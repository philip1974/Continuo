// @vitest-environment jsdom
// BDD: 插件数据 / 更新插件(覆盖安装)时,旧版本目录里的 data.json 若是仓库自带的**目录**(不是普通文件),更新必须照常完成。
//   场景:v1 仓库里有一个名为 data.json 的目录 → 安装 v1 → 插件 loadData 得到 {}(读端把「data.json 不是普通文件」当作无数据,
//   EFTYPE,只可能来自插件仓库)→ 用户点「更新」到 v2。
//   期望:更新成功,安装目录里是 v2。实际:carryOverPluginData 对同一个目录报 EFTYPE → PLUGIN_DATA_PRESERVE_FAILED,
//   旧版本原样保留且每次更新都失败(只有插件先 saveData 把目录删掉才能解开),读端「无数据」与更新端「不可读的用户数据」两套口径不一致。
//   依据:VSCode 更新扩展不会因扩展包自带的文件而无法更新;同仓 LOAD 契约「EFTYPE = 无数据」。(边界审计第 364 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// installFromGit 的 clone 用 mock:把 manifest / main(及可选的 data.json 目录)写进真实 tmp clone 目录,其余走真 fs。
const ctl = vi.hoisted(() => ({
  manifest: { id: 'com.x.p', name: 'P', version: '1.0.0' },
  dataJsonDir: false,
}));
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
      writeFileSync(np.join(cloneDir, 'manifest.json'), JSON.stringify(ctl.manifest));
      writeFileSync(np.join(cloneDir, 'main.js'), '// plugin');
      if (ctl.dataJsonDir) mkdirSync(np.join(cloneDir, 'data.json'));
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
const URL = 'https://example.com/p.git';

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;
let userData: string;
let baseDir: string;
let handlers: Map<string, Handler>;
const invoke = (channel: string, ...args: unknown[]): Promise<unknown> => handlers.get(channel)!({}, ...args);

beforeEach(async () => {
  ctl.manifest = { id: ID, name: 'P', version: '1.0.0' };
  ctl.dataJsonDir = true;
  userData = await mkdtemp(path.join(tmpdir(), 'plugin-data-update-dir-'));
  baseDir = path.join(userData, 'plugins');
  handlers = new Map();
  registerPluginDataStoreHandlers({ handle: (c: string, h: Handler) => handlers.set(c, h) } as never, {
    userDataPath: userData,
  });
  await installFromGit(URL, baseDir);
});
afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

describe('更新插件:旧版本仓库自带的 data.json 目录不阻塞更新', () => {
  it('读端视为无数据 → 更新到 v2 成功', async () => {
    expect((await fs.lstat(path.join(baseDir, ID, 'data.json'))).isDirectory()).toBe(true);
    expect(await invoke(PLUGIN_DATA_CHANNELS.LOAD, ID)).toEqual({});

    ctl.manifest = { id: ID, name: 'P', version: '2.0.0' };
    ctl.dataJsonDir = false;
    await expect(installFromGit(URL, baseDir, { overwrite: true, expectedId: ID })).resolves.toMatchObject({
      id: ID,
      version: '2.0.0',
    });
    const manifest = JSON.parse(await fs.readFile(path.join(baseDir, ID, 'manifest.json'), 'utf8')) as { version: string };
    expect(manifest.version).toBe('2.0.0');
  });
});
