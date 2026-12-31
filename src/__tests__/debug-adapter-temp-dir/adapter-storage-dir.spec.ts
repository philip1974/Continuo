// @vitest-environment node
// BDD: debug-adapter-temp-dir / 调试适配器加载时建的 storage 目录随会话删除,不改适配器环境变量与参数位置。见同目录 README。
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DapClient } from '../../../electron/main/services/dap-client';

// 最小「adapter」:模仿 js-debug dapDebugServer 在模块加载时 mkdtempSync(os.tmpdir()/vscode-js-debug-),记下所见,再在端点上监听。
const fakeAdapter = (out: string) => `
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// js-debug 另在模块顶层缓存 os.tmpdir() 作被调试程序检查器管道(node-cdp.*.sock)的目录:须仍是系统临时目录
const cachedTmpdir = os.tmpdir();
const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-js-debug-'));
const other = fs.mkdtempSync(path.join(os.tmpdir(), 'other-prefix-'));
fs.rmdirSync(other);
setImmediate(() => {
  fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify({
    storage,
    other,
    cachedTmpdir,
    tmpdirAfterLoad: os.tmpdir(),
    envTmp: { TMPDIR: process.env.TMPDIR ?? null, TMP: process.env.TMP ?? null, TEMP: process.env.TEMP ?? null },
    argv1: process.argv[1],
    argv2: process.argv[2],
  }));
  require('node:net').createServer(() => {}).listen(process.argv[2]);
});
`;

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

interface Seen {
  storage: string;
  other: string;
  cachedTmpdir: string;
  tmpdirAfterLoad: string;
  envTmp: Record<string, string | null>;
  argv1: string;
  argv2: string;
}

async function runSession(socketPath?: string): Promise<{ seen: Seen; adapterPath: string; endpoint: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'dap-storage-'));
  dirs.push(dir);
  const out = path.join(dir, 'seen.json');
  const adapterPath = path.join(dir, 'adapter.cjs');
  await writeFile(adapterPath, fakeAdapter(out));
  const client = new DapClient({
    adapterPath,
    nodePath: process.execPath,
    readyTimeoutMs: 10_000,
    ...(socketPath === undefined ? {} : { socketPath }),
  });
  try {
    await client.spawnServer();
  } finally {
    await client.dispose();
  }
  const seen = JSON.parse(await readFile(out, 'utf8')) as Seen;
  return { seen, adapterPath, endpoint: socketPath ?? seen.argv2 };
}

describe('调试适配器的 storage 目录', () => {
  it('加载时建的目录不在系统临时目录下直接留存,dispose 后删除', async () => {
    const { seen } = await runSession();
    expect(path.dirname(seen.storage)).not.toBe(tmpdir());
    expect(existsSync(seen.storage)).toBe(false);
    expect(existsSync(path.dirname(seen.storage))).toBe(false);
  });

  it('显式给 socketPath(无 socket 私有目录)时同样删除', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'dap-sock-'));
    dirs.push(dir);
    const socketPath = process.platform === 'win32' ? `\\\\.\\pipe\\continuo-dap-test-${process.pid}-${Date.now()}` : path.join(dir, 's.sock');
    const { seen } = await runSession(socketPath);
    expect(existsSync(seen.storage)).toBe(false);
    expect(path.dirname(seen.storage)).not.toBe(tmpdir());
  });

  it('不改环境变量与 os.tmpdir()(加载时缓存的值也仍是系统临时目录);argv[1] 是适配器脚本、argv[2] 是端点', async () => {
    const { seen, adapterPath } = await runSession();
    expect(seen.cachedTmpdir).toBe(tmpdir());
    expect(seen.tmpdirAfterLoad).toBe(tmpdir());
    // 只重定向 vscode-js-debug- 这一个前缀
    expect(path.dirname(seen.other)).toBe(tmpdir());
    expect(seen.envTmp).toEqual({
      TMPDIR: process.env.TMPDIR ?? null,
      TMP: process.env.TMP ?? null,
      TEMP: process.env.TEMP ?? null,
    });
    expect(seen.argv1).toBe(adapterPath);
    expect(seen.argv2).toMatch(/\.sock$|^\\\\\.\\pipe\\/);
  });
});
