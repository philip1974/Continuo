// @vitest-environment jsdom
// 新建终端时 shell 不存在:错误 toast 正文是本地化原因并带出 shell 路径(details 作插值参数),错误码只进 opts。BDD: ./README.md
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ create: vi.fn(), notifyError: vi.fn() }));

vi.mock('@/lib/co-api', () => ({ coApi: { terminal: { create: mocks.create } } }));
vi.mock('@/lib/terminal-chunk-warmup', () => ({ preloadTerminalPanelChunk: vi.fn() }));
vi.mock('@/notifications/notify', () => ({ notify: { error: mocks.notifyError, info: vi.fn() } }));
vi.mock('@/lib/run-contributed-action', () => ({ runRegisteredCommand: vi.fn() }));
vi.mock('@/stores/workspace.store', () => ({
  useWorkspaceStore: { getState: () => ({ root: '/repo' }) },
  waitForWorkspaceRootRestored: () => Promise.resolve(),
}));
vi.mock('@/shell/dock/DockReconciler', () => ({ setPendingFocus: vi.fn() }));

import { createUserTerminal } from '@/shell/dock/create-user-terminal';
import { setLocale, t } from '@/i18n';
import { ERROR_CODES } from '@shared/error-codes';

beforeEach(() => {
  mocks.create.mockReset();
  mocks.notifyError.mockReset();
  setLocale('en');
});

describe('createUserTerminal — shell 可执行文件不存在 / 不是文件', () => {
  it.each([
    [ERROR_CODES.TERMINAL_SHELL_NOT_FOUND, 'errors.terminal.shell_not_found', 'does not exist'],
    [ERROR_CODES.TERMINAL_SHELL_NOT_A_FILE, 'errors.terminal.shell_not_a_file', 'is not a file or a symlink'],
  ] as const)('%s → 「无法新建终端:<本地化原因(含路径)>」', async (code, key, tail) => {
    const shell = '/opt/homebrew/bin/fish';
    mocks.create.mockResolvedValue({ ok: false, code, message: `Path to shell executable "${shell}" ${tail}`, details: { path: shell } });

    setLocale('zh');
    expect(await createUserTerminal()).toBeNull();

    const reason = t(key, { path: shell });
    expect(reason).toContain(shell);
    expect(reason).not.toContain('Path to shell executable'); // 已本地化,不是 main 的英文原文
    expect(mocks.notifyError).toHaveBeenCalledWith(
      t('errors.terminal.create_failed', { reason }),
      expect.objectContaining({ code }),
    );
  });

  it('缺 details.path → 退回按 code 本地化的原因(不露占位符)', async () => {
    mocks.create.mockResolvedValue({ ok: false, code: ERROR_CODES.TERMINAL_SHELL_NOT_FOUND, message: 'x' });
    await createUserTerminal();
    expect(mocks.notifyError).toHaveBeenCalledWith(
      t('errors.terminal.create_failed', { reason: t('errors.TERMINAL_SHELL_NOT_FOUND') }),
      expect.objectContaining({ code: ERROR_CODES.TERMINAL_SHELL_NOT_FOUND }),
    );
  });
});
