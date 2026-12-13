// BDD: terminal-clear-buffer / 2-4 主进程:清除只记清除点(不切片);之后的输出照常追加;已退出会话同理;MCP read_output 不受影响;IPC 只允许本窗口会话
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
  it('回放数据不切片(保留清除前的模式设置,如进入备用屏幕 ?1049h),只记下清除点;之后的输出照常追加', async () => {
    await open();
    emit('$ echo SECRETMARK\r\nSECRETMARK\r\n$ less f\r\n\x1b[?1049hLESSPAGE');
    terminalService.clearBuffer('a');
    const total = sm.buffer.length;
    expect(terminalService.getBufferSnapshot('a')).toEqual({
      data: sm.buffer,
      truncated: false,
      startOffset: 0,
      endOffset: total,
      clearOffsets: [total],
      dimensions: expect.any(Array),
    });
    emit('\x1b[?1049l$ ');
    const snap = terminalService.getBufferSnapshot('a');
    expect(snap.data).toBe(sm.buffer);
    expect(snap.clearOffsets).toEqual([total]);
    expect(snap.endOffset).toBe(sm.buffer.length);
  });

  it('未清除过 → 快照不带 clearOffsets', async () => {
    await open();
    emit('$ ');
    expect(terminalService.getBufferSnapshot('a')).not.toHaveProperty('clearOffsets');
  });

  it('合批窗口里尚未发出的输出先发出,清除点含它', async () => {
    const win = makeWindow(1);
    terminalSessions.add({ id: 'a', title: 'a', cwd: '/tmp', originHint: 'user', ownerWindowId: 1 });
    await terminalService.createTerminal('a', win, '/bin/zsh', [], '/tmp');
    emit('old\r\n$ ');
    terminalService.clearBuffer('a');
    expect(win.webContents.send).toHaveBeenCalledWith(TERMINAL_CHANNELS.DATA, 'a', 'old\r\n$ ', 0);
    expect(terminalService.getBufferSnapshot('a').clearOffsets).toEqual([7]);
  });

  it('多次清除按序记录(之间无输出的重复清除只记一次);ring buffer 挤掉的清除点不再带出,截断标记 / reset 前缀照旧', async () => {
    await open();
    emit('one\r\n');
    terminalService.clearBuffer('a');
    terminalService.clearBuffer('a');
    emit('two\r\n');
    terminalService.clearBuffer('a');
    emit('$ ');
    expect(terminalService.getBufferSnapshot('a').clearOffsets).toEqual([5, 10]);
    sm.dropped = 6;
    const snap = terminalService.getBufferSnapshot('a');
    expect(snap).toMatchObject({ truncated: true, startOffset: 6, clearOffsets: [10] });
    expect(snap.data).toBe('\x1b[0m' + sm.buffer.slice(6));
  });

  it('已退出会话保留的回放同样记下清除点(退出时的末尾偏移)', async () => {
    await open();
    emit('SECRETMARK\r\nbye');
    terminalService.forceKill('a');
    terminalService.clearBuffer('a');
    const snap = terminalService.getBufferSnapshot('a');
    expect(snap.data).toBe('SECRETMARK\r\nbye');
    expect(snap.clearOffsets).toEqual([snap.endOffset]);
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
