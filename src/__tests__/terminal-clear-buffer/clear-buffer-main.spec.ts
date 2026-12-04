// BDD: terminal-clear-buffer / 1-4 主进程:清除后回放只从光标所在行起;之后的输出照常追加;已退出会话同理;MCP read_output 不受影响;IPC 只允许本窗口会话
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeWindow } from '../migration-step1-pty-handover/fixtures';

// 与 server-node SessionManager 同形的最小替身:ring buffer = 收到的全部输出(可模拟被挤掉的开头)。
const sm = vi.hoisted(() => ({
  options: undefined as { onData?: (id: string, chunk: string) => void } | undefined,
  buffer: '',
  dropped: 0,
  readOutput: vi.fn(async (input: unknown) => ({ data: '', lines: [], next_seq: 1, truncated: false, input })),
}));

vi.mock('@continuo-terminal/server-node', async () => ({
  ...(await vi.importActual<typeof import('@continuo-terminal/server-node')>('@continuo-terminal/server-node')),
  SessionManager: vi.fn().mockImplementation(function (options) {
    sm.options = options;
    return {
      create: vi.fn(async ({ session_id }: { session_id: string }) => ({ session_id })),
      getBufferSnapshot: vi.fn(() => ({ data: sm.buffer.slice(sm.dropped), nextSeq: 1, truncated: sm.dropped > 0 })),
      readOutput: sm.readOutput,
      resize: vi.fn(async () => ({})),
      kill: vi.fn(async () => ({})),
    };
  }),
  prepareShellIntegrationEnv: vi.fn(async (_shell: string, env: Record<string, string>) => ({ env, cleanup: async () => {} })),
}));
vi.mock('electron', () => ({ app: { getPath: vi.fn((k: string) => `/tmp/test-${k}`) }, BrowserWindow: {} }));
vi.mock('../../../electron/main/services/settings.service', () => ({ getCurrentLocale: vi.fn(() => 'en') }));
vi.mock('../../../electron/main/services/pty-lang', () => ({ withPtyLangEnv: vi.fn((env) => env) }));

import * as terminalService from '../../../electron/main/services/terminal.service';
import * as terminalSessions from '../../../electron/main/services/terminal-sessions.service';
import { makeClearBufferHandler } from '../../../electron/main/ipc/terminal.ipc';
import { TERMINAL_CHANNELS } from '../../../electron/shared/terminal-channels';

const emit = (chunk: string) => {
  sm.buffer += chunk;
  sm.options?.onData?.('a', chunk);
};

async function open() {
  terminalSessions.add({ id: 'a', title: 'a', cwd: '/tmp', originHint: 'user', ownerWindowId: 1 });
  await terminalService.createTerminal('a', makeWindow(1), '/bin/zsh', [], '/tmp');
}

beforeEach(() => {
  vi.useFakeTimers();
  terminalService.__resetForTest();
  terminalSessions._reset();
  sm.buffer = '';
  sm.dropped = 0;
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('清除终端同时清空主进程回放缓冲', () => {
  it('清除后回放只剩光标所在行(提示符);之后的输出照常追加,清除前的内容不再回放', async () => {
    await open();
    emit('$ echo SECRETMARK\r\nSECRETMARK\r\n$ ');
    terminalService.clearBuffer('a');
    const total = sm.buffer.length;
    expect(terminalService.getBufferSnapshot('a')).toMatchObject({
      data: '$ ',
      truncated: false,
      startOffset: total - 2,
      endOffset: total,
    });
    emit('echo AFTERCLEAR\r\nAFTERCLEAR\r\n$ ');
    const snap = terminalService.getBufferSnapshot('a');
    expect(snap.data).toBe('$ echo AFTERCLEAR\r\nAFTERCLEAR\r\n$ ');
    expect(snap.data).not.toContain('SECRETMARK');
    expect(snap.startOffset).toBe(total - 2);
    expect(snap.endOffset).toBe(sm.buffer.length);
  });

  it('合批窗口里尚未发出的输出先发出,一并按清除时刻处理', async () => {
    const win = makeWindow(1);
    terminalSessions.add({ id: 'a', title: 'a', cwd: '/tmp', originHint: 'user', ownerWindowId: 1 });
    await terminalService.createTerminal('a', win, '/bin/zsh', [], '/tmp');
    emit('old\r\n$ ');
    terminalService.clearBuffer('a');
    expect(win.webContents.send).toHaveBeenCalledWith(TERMINAL_CHANNELS.DATA, 'a', 'old\r\n$ ', 0);
    expect(terminalService.getBufferSnapshot('a').data).toBe('$ ');
  });

  it('输出以换行结尾 → 回放为空;ring buffer 曾挤掉开头 → 清除后不再标 truncated、不加 reset 前缀', async () => {
    await open();
    emit('x'.repeat(10) + '\r\nline\r\n');
    sm.dropped = 4;
    expect(terminalService.getBufferSnapshot('a').truncated).toBe(true);
    terminalService.clearBuffer('a');
    expect(terminalService.getBufferSnapshot('a')).toMatchObject({ data: '', truncated: false });
    emit('$ ');
    expect(terminalService.getBufferSnapshot('a')).toMatchObject({ data: '$ ', truncated: false });
  });

  it('回放尺寸段从清除点起', async () => {
    await open();
    emit('a\r\n');
    await terminalService.resize('a', 80, 24);
    emit('b\r\n$ ');
    terminalService.clearBuffer('a');
    const snap = terminalService.getBufferSnapshot('a');
    expect(snap.dimensions).toEqual([{ offset: snap.startOffset, cols: 80, rows: 24 }]);
  });

  it('已退出会话保留的回放同样清除(只剩光标所在行)', async () => {
    await open();
    emit('SECRETMARK\r\nbye');
    terminalService.forceKill('a');
    expect(terminalService.getBufferSnapshot('a').data).toContain('SECRETMARK');
    terminalService.clearBuffer('a');
    const snap = terminalService.getBufferSnapshot('a');
    expect(snap.data).toBe('bye');
    expect(snap.startOffset).toBe(snap.endOffset! - 3);
  });

  it('MCP terminal.read_output 不受清除影响(按 since_seq 游标增量读,agent 不因用户清屏丢输出)', async () => {
    await open();
    emit('SECRETMARK\r\n$ ');
    terminalService.clearBuffer('a');
    await terminalService.readOutput({ session_id: 'a' });
    expect(sm.readOutput).toHaveBeenCalledWith({ session_id: 'a' });
  });

  it('未知会话 no-op', () => {
    expect(() => terminalService.clearBuffer('missing')).not.toThrow();
  });
});

describe('terminal:clear_buffer IPC', () => {
  it('通道名;只允许本窗口的会话', () => {
    expect(TERMINAL_CHANNELS.CLEAR_BUFFER).toBe('terminal:clear_buffer');
    terminalSessions.add({ id: 't', title: 'T', cwd: '/w', originHint: 'user', ownerWindowId: 1 });
    const clearBuffer = vi.fn();
    const handler = makeClearBufferHandler({ service: { clearBuffer } });
    handler({ id: 't' }, makeWindow(1));
    expect(clearBuffer).toHaveBeenCalledWith('t');
    expect(() => handler({ id: 't' }, makeWindow(2))).toThrow(/not found/);
    expect(clearBuffer).toHaveBeenCalledTimes(1);
  });
});
