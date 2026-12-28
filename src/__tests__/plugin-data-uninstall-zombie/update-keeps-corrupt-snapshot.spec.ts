// @vitest-environment jsdom
// BDD: 插件数据 / 更新插件(覆盖安装)时,读盘发现 data.json 损坏或超大而留下的 data.json.corrupt 证据必须随 data.json 一起带进新版本。
//   场景 1:data.json 被截断 → 插件 loadData 读到损坏,留 data.json.corrupt(原文)并降级 {} → 插件随后 saveData 覆盖 data.json
//   → 用户点「更新」。期望:新版本目录里 data.json.corrupt 仍是那份原文(此前更新只带 data.json,旧目录整个删掉,唯一的原文证据丢失)。
//   场景 2:data.json 超过大小上限 → 读盘把原文件整个改名为 data.json.corrupt 隔离 → 更新。期望:隔离出来的原文件仍在(同场景 1;
//   未读过直接更新时 carryOverPluginData 会拒绝更新以保数据,读过一次后却被静默删掉,两条路径不一致)。
//   依据:同仓 corrupt-snapshot 约定「读端降级为空的文件必须留证,否则下一次写入后不可恢复」;VSCode 更新扩展不删用户数据。(边界审计第 269 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// installFromGit 的 clone 用 mock:把 manifest / main 写进真实 tmp clone 目录,其余走真 fs。
const ctl = vi.hoisted(() => ({ manifest: { id: 'com.x.p', name: 'P', version: '1.0.0' } }));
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
import { MAX_PLUGIN_DATA_BYTES } from '../../../electron/shared/plugin-data-limits';

const ID = 'com.x.p';
const URL = 'https://example.com/p.git';

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;
let userData: string;
let baseDir: string;
let handlers: Map<string, Handler>;
const invoke = (channel: string, ...args: unknown[]): Promise<unknown> => handlers.get(channel)!({}, ...args);
const dataFile = (): string => path.join(baseDir, ID, 'data.json');

async function update(version: string): Promise<void> {
  ctl.manifest = { id: ID, name: 'P', version };
  await installFromGit(URL, baseDir, { overwrite: true, expectedId: ID });
}

beforeEach(async () => {
  ctl.manifest = { id: ID, name: 'P', version: '1.0.0' };
  userData = await mkdtemp(path.join(tmpdir(), 'plugin-data-update-'));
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

describe('更新插件保留 data.json 的损坏留证', () => {
  it('data.json 截断 → 读盘留 .corrupt → 插件再保存 → 更新:.corrupt 原文仍在', async () => {
    const truncated = '{"value":{"notes":["重要的笔记"';
    await fs.writeFile(dataFile(), truncated);
    expect(await invoke(PLUGIN_DATA_CHANNELS.LOAD, ID)).toEqual({});
    expect(await fs.readFile(`${dataFile()}.corrupt`, 'utf-8')).toBe(truncated);
    await invoke(PLUGIN_DATA_CHANNELS.SAVE_SERIALIZED, ID, JSON.stringify({ notes: [] }));

    await update('2.0.0');

    expect(await fs.readFile(dataFile(), 'utf-8')).toBe('{"value":{"notes":[]}}');
    await expect(fs.readFile(`${dataFile()}.corrupt`, 'utf-8')).resolves.toBe(truncated);
  });

  it('data.json 超大 → 读盘整个隔离为 .corrupt → 更新:隔离的原文件仍在', async () => {
    await fs.writeFile(dataFile(), '{"value":1}');
    await fs.truncate(dataFile(), MAX_PLUGIN_DATA_BYTES + 1);
    expect(await invoke(PLUGIN_DATA_CHANNELS.LOAD, ID)).toEqual({});

    await update('2.0.0');

    await expect(fs.stat(`${dataFile()}.corrupt`)).resolves.toMatchObject({ size: MAX_PLUGIN_DATA_BYTES + 1 });
  });
});
