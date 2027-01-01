// BDD: terminal-split / OSC 7 上报过不存在的目录后,拆分用的 cwd 回退到 shell 进程真实目录(边界审计第 156 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeWindow } from '../migration-step1-pty-handover/fixtures';

const sm = vi.hoisted(() => ({
  sessions: new Map<string, { pty: { readonly pid: number; readonly process: string } }>(),
  readProcessCwd: vi.fn(async (_pid: number): Promise<string | null> => null),
}));

vi.mock('@continuo-terminal/server-node', async () => ({
  ...(await vi.importActual<typeof import('@continuo-terminal/server-node')>('@continuo-terminal/server-node')),
  SessionManager: vi.fn().mockImplementation(function () {
    return {
      sessions: sm.sessions,
      create: vi.fn(async ({ session_id }: { session_id: string }) => ({ session_id })),
      kill: vi.fn(async () => ({})),
    };
  }),
  prepareShellIntegrationEnv: vi.fn(async (_shell: string, env: Record<string, string>) => ({ env, cleanup: async () => {} })),
}));
vi.mock('electron', () => ({ app: { getPath: vi.fn((k: string) => `/tmp/test-${k}`) }, BrowserWindow: {} }));
vi.mock('../../../electron/main/services/settings.service', () => ({ getCurrentLocale: vi.fn(() => 'en') }));
vi.mock('../../../electron/main/services/pty-lang', () => ({ withPtyLangEnv: vi.fn((env) => env) }));
vi.mock('../../../electron/main/services/terminal-process-cwd', () => ({ readProcessCwd: sm.readProcessCwd }));

import * as terminalService from '../../../electron/main/services/terminal.service';
import * as terminalSessions from '../../../electron/main/services/terminal-sessions.service';
import { makeCwdHandler, makeUpdateCwdHandler, resolveTerminalCwd } from '../../../electron/main/ipc/terminal.ipc';

let dir: string;
async function open(id: string, pid: number, cwd: string) {
  terminalSessions.add({ id, title: id, cwd, originHint: 'user', ownerWindowId: 1 });
  await terminalService.createTerminal(id, makeWindow(1), '/bin/bash', [], cwd);
  sm.sessions.set(id, { pty: { pid, process: 'bash' } });
}

describe('OSC 7 上报值不是现存目录', () => {
  beforeEach(() => {
    terminalService.__resetForTest();
    terminalSessions._reset();
    sm.sessions.clear();
    dir = mkdtempSync(join(tmpdir(), 'reported-cwd-'));
  });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.clearAllMocks(); });

  it('上报不存在的目录后:拆分用的 cwd 应回退到 shell 进程真实目录(现存),而不是让新建失败', async () => {
    const win = makeWindow(1) as never;
    await open('a', 4242, dir);
    sm.readProcessCwd.mockImplementation(async () => dir);
    expect(await makeCwdHandler()({ id: 'a' }, win)).toEqual({ cwd: dir });
    makeUpdateCwdHandler()({ id: 'a', cwd: join(dir, 'gone') }, win);
    const r = await makeCwdHandler()({ id: 'a' }, win);
    // 期望:返回的目录可用于新建
    await expect(resolveTerminalCwd(r.cwd ?? undefined)).resolves.toBe(dir);
    // 上报了现存目录 → 仍以上报值为准
    const sub = mkdtempSync(join(dir, 'sub-'));
    makeUpdateCwdHandler()({ id: 'a', cwd: sub }, win);
    expect(await makeCwdHandler()({ id: 'a' }, win)).toEqual({ cwd: sub });
  });
});
