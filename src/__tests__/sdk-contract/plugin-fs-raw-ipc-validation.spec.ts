// BDD: sdk-contract / plugin-fs 裸 IPC 的运行时校验:write-file 的 content 须为字符串;request-scope 的路径不含 NUL(边界审计第 146 轮)
import { mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLUGIN_FS_CHANNELS } from '../../../electron/shared/plugin-fs-channels';
import { IdentityRegistry } from '../../../electron/main/services/identity-registry.service';
import { PathScopeRegistry } from '../../../electron/main/services/path-scope-registry.service';
import { ScopeRequestCorrelator } from '../../../electron/main/services/scope-request-correlator';
import { registerPluginFsHandlers } from '../../../electron/main/services/plugin-fs.service';
import { StubIpcMain, makeFakeEvent } from './integration/make-stub-ipc';

vi.mock('electron', () => ({ app: { getPath: vi.fn(() => '') } }));

const PLUGIN = 'plugin.probe';
const C = PLUGIN_FS_CHANNELS;
let root: string;
let ws: string;
let ipc: StubIpcMain;
let scopes: PathScopeRegistry;
let correlator: ScopeRequestCorrelator;
let token: string;
const event = makeFakeEvent({ id: 1 });

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'r146a-pfs-')));
  ws = join(root, 'ws');
  await mkdir(ws);
  ipc = new StubIpcMain();
  const identity = new IdentityRegistry();
  scopes = new PathScopeRegistry(identity);
  correlator = new ScopeRequestCorrelator({ ttlMs: 60_000 });
  registerPluginFsHandlers(ipc as never, { identityRegistry: identity, pathScopeRegistry: scopes, correlator });
  token = ((await ipc.invokeWithEvent(event, C.REGISTER_PLUGIN, PLUGIN)) as { token: string }).token;
  scopes.grant(PLUGIN, [{ path: ws, mode: 'rw' }]);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  correlator.dispose();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe('plugin-fs 裸 IPC 的运行时校验', () => {
  it('write-file 的 content 不是字符串(字符串数组)→ 拒绝、不落盘(否则绕过 64MiB 上限)', async () => {
    const write = Promise.resolve(ipc.invokeWithEvent(event, C.WRITE_FILE, token, join(ws, 'arr.txt'), ['x', 'y']));
    await expect(write).rejects.toBeDefined();
    expect(await readdir(ws)).toEqual([]);
  });

  it('request-scope 的路径含 NUL → 直接拒绝,不弹授权框', async () => {
    const pending = Promise.resolve(
      ipc.invokeWithEvent(event, C.REQUEST_SCOPE, token, [{ path: `${join(root, 'outside')}\0`, mode: 'rw' }]),
    );
    const settled = await Promise.race([
      pending.then(() => 'resolved', () => 'rejected'),
      new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 300)),
    ]);
    expect(event.sender.send).not.toHaveBeenCalled();
    expect(settled).toBe('rejected');
  });
});
