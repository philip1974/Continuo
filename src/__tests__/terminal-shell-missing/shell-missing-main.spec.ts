// shell 可执行文件不存在 / 不是文件:server-node 抛 SHELL_NOT_FOUND / SHELL_NOT_A_FILE → main 改抛 Continuo 错误码,
// details.path 带 shell 路径给 renderer 插值;本层状态照常回滚。BDD: ./README.md
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeWindow } from '../migration-step1-pty-handover/fixtures';

const smCreate = vi.hoisted(() => vi.fn());

vi.mock('@continuo-terminal/server-node', async () => ({
  ...(await vi.importActual<typeof import('@continuo-terminal/server-node')>('@continuo-terminal/server-node')),
  SessionManager: vi.fn().mockImplementation(() => ({ create: smCreate, kill: vi.fn() })),
  prepareShellIntegrationEnv: vi.fn(async (_shell: string, env: Record<string, string | undefined>) => ({
    env,
    args: [],
    cleanup: async () => {},
  })),
}));
vi.mock('electron', () => ({ app: { getPath: vi.fn((key: string) => `/tmp/test-${key}`) }, BrowserWindow: {} }));
vi.mock('../../../electron/main/services/settings.service', () => ({ getCurrentLocale: vi.fn(() => 'en') }));
vi.mock('../../../electron/main/services/pty-lang', () => ({ withPtyLangEnv: vi.fn((env) => env) }));

import * as terminalService from '../../../electron/main/services/terminal.service';
import { ERROR_CODES } from '../../../electron/shared/error-codes';

function coded(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

beforeEach(() => {
  terminalService.__resetForTest();
  smCreate.mockReset();
});

describe('createTerminal — shell 可执行文件校验失败', () => {
  it.each([
    ['SHELL_NOT_FOUND', ERROR_CODES.TERMINAL_SHELL_NOT_FOUND, 'does not exist'],
    ['SHELL_NOT_A_FILE', ERROR_CODES.TERMINAL_SHELL_NOT_A_FILE, 'is not a file or a symlink'],
  ])('server-node %s → %s,message 原样,details.path = shell;不留实例', async (ctCode, code, tail) => {
    const shell = '/opt/homebrew/bin/fish';
    const message = `Path to shell executable "${shell}" ${tail}`;
    smCreate.mockRejectedValueOnce(coded(ctCode, message));

    const err = await terminalService
      .createTerminal('t-missing', makeWindow(3), shell, [], '/tmp')
      .then(() => null, (e: unknown) => e);

    expect(err).toMatchObject({ code, message, details: { path: shell } });
    expect(terminalService.has('t-missing')).toBe(false);
  });

  it('其它错误原样上抛(不改 code)', async () => {
    const original = coded('EOTHER', 'boom');
    smCreate.mockRejectedValueOnce(original);
    await expect(terminalService.createTerminal('t-other', makeWindow(3), '/bin/zsh', [], '/tmp')).rejects.toBe(original);
  });
});
