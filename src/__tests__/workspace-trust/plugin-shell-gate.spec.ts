// BDD: workspace-trust / 受限模式下插件 shell(exec / 流式)不在不受信任的工作区里起进程(边界审计第 156 轮)
import { describe, expect, it, vi } from 'vitest';
import { makeShellTrustGate } from '../../../electron/main/lib/shell-workspace-trust';

const gateFor = (trusted: boolean, root: string | null = '/w/repo') => {
  const isTrusted = vi.fn(async () => trusted);
  const gate = makeShellTrustGate({ getRoot: () => root, isTrusted, realpath: async (p) => (p === '/link' ? '/w/repo' : p) });
  return { gate, isTrusted };
};

describe('插件 shell 的工作区信任闸', () => {
  it.each([
    ['cwd = 工作区根', '/w/repo'],
    ['cwd 在工作区内', '/w/repo/packages/a'],
    ['没给 cwd', undefined],
    ['cwd 是指向工作区的符号链接', '/link'],
  ])('工作区未受信任,%s → 拒绝(FS_DENIED)', async (_n, cwd) => {
    await expect(gateFor(false).gate(1, cwd)).rejects.toMatchObject({ code: 'FS_DENIED' });
  });

  it('工作区未受信任,cwd 在工作区之外(插件自己的目录)→ 放行,不必问信任', async () => {
    const { gate, isTrusted } = gateFor(false);
    await expect(gate(1, '/Users/me/.continuo/plugins/x')).resolves.toBeUndefined();
    await expect(gate(1, '/w/repo-other')).resolves.toBeUndefined();
    expect(isTrusted).not.toHaveBeenCalled();
  });

  it('工作区受信任 → 放行;没有工作区 / 发送方不是窗口 → 放行', async () => {
    await expect(gateFor(true).gate(1, '/w/repo')).resolves.toBeUndefined();
    await expect(gateFor(false, null).gate(1, undefined)).resolves.toBeUndefined();
    await expect(gateFor(false).gate(null, '/w/repo')).resolves.toBeUndefined();
  });
});

describe('流式 shell:闸在 spawn 之前', () => {
  it('闸拒绝 → START 抛错,不登记流、不起进程', async () => {
    const { registerPluginShellStreamHandlers } = await import('../../../electron/main/services/plugin-shell-stream.service');
    const { PLUGIN_SHELL_STREAM_CHANNELS } = await import('../../../electron/shared/plugin-shell-stream-channels');
    const handlers = new Map<string, (...a: unknown[]) => unknown>();
    const ipcMain = { handle: (ch: string, fn: (...a: unknown[]) => unknown) => handlers.set(ch, fn) };
    const gate = vi.fn(async () => {
      throw Object.assign(new Error('denied'), { code: 'FS_DENIED' });
    });
    registerPluginShellStreamHandlers(ipcMain as never, gate);
    const sender = { id: 7, send: vi.fn(), isDestroyed: () => false, once: vi.fn(), on: vi.fn() };
    const start = handlers.get(PLUGIN_SHELL_STREAM_CHANNELS.START)!;
    await expect(start({ sender }, 's1', 'definitely-not-a-real-command', [], { cwd: '/w/repo' })).rejects.toMatchObject({ code: 'FS_DENIED' });
    expect(gate).toHaveBeenCalledWith(sender, '/w/repo');
    expect(sender.send).not.toHaveBeenCalled();
  });
});
