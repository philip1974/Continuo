// T20(第 139 轮):授权弹窗只在所属主窗(安全边界不变),但开始显示时让用户看得到 —— 主窗被它自己的 popout 子窗盖住 →
// moveTop(不改键盘焦点),主窗未获焦 → flashFrame,结算时停;无应答超时时窗口最小化 / 隐藏(用户看不到)→ 不记超时冷却。
// 窗口激活 / 闪烁只记录不执行(全是 mock)。见同目录 README T20。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetPendingForTest,
  requestAgentAuth,
  resolveAgentAuthRequest,
  setAgentAuthAttention,
  type AgentAuthAttention,
} from '../../../electron/main/services/agent-auth.service';
import { agentAuthAttention } from '../../../electron/main/services/agent-auth-attention';
import {
  AGENT_AUTH_CHANNELS,
  AGENT_AUTH_PROMPT_TIMEOUT_MS,
  type AgentAuthRequestPayload,
} from '../../../electron/shared/agent-auth-channels';
import { ERROR_CODES } from '../../../electron/shared/error-codes';

type FakeWindow = {
  id: number;
  isDestroyed: () => boolean;
  isMinimized: () => boolean;
  isVisible: () => boolean;
  moveTop: ReturnType<typeof vi.fn>;
  flashFrame: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
  webContents: {
    send: ReturnType<typeof vi.fn>;
    isDestroyed: () => boolean;
    getURL: () => string;
    on: ReturnType<typeof vi.fn>;
    once: ReturnType<typeof vi.fn>;
    isLoadingMainFrame: () => boolean;
  };
};

const h = vi.hoisted(() => ({
  windows: [] as FakeWindow[],
  focused: null as FakeWindow | null,
  /** popout 子窗 → 打开它的主窗。 */
  ownerOf: new Map<FakeWindow, FakeWindow>(),
}));

vi.mock('electron', () => ({
  BrowserWindow: {
    getAllWindows: vi.fn(() => h.windows),
    fromId: vi.fn((id: number) => h.windows.find((w) => w.id === id) ?? null),
    getFocusedWindow: vi.fn(() => h.focused),
  },
}));
vi.mock('../../../electron/main/lib/menu-command', () => ({
  menuCommandTargetWindow: (w: FakeWindow) => h.ownerOf.get(w) ?? w,
}));
vi.mock('../../../electron/main/services/terminal-sessions.service', () => ({ getAll: vi.fn(() => []), remove: vi.fn() }));
vi.mock('../../../electron/main/services/terminal.service', () => ({
  has: vi.fn(() => false),
  kill: vi.fn(),
  forceKill: vi.fn(),
  sessionIdForMcpToken: vi.fn(() => null),
}));

function makeWin(id: number, opts: { popout?: boolean; minimized?: boolean } = {}): FakeWindow {
  return {
    id,
    isDestroyed: () => false,
    isMinimized: () => opts.minimized === true,
    isVisible: () => true,
    moveTop: vi.fn(),
    flashFrame: vi.fn(),
    focus: vi.fn(),
    webContents: {
      send: vi.fn(),
      isDestroyed: () => false,
      getURL: () => (opts.popout ? 'file:///renderer/index.html?popout=1' : 'file:///renderer/index.html'),
      on: vi.fn(),
      once: vi.fn(),
      isLoadingMainFrame: () => false,
    },
  };
}

const lastRequestId = (w: FakeWindow): string =>
  (w.webContents.send.mock.calls.filter((c: unknown[]) => c[0] === AGENT_AUTH_CHANNELS.REQUEST).at(-1)![1] as AgentAuthRequestPayload)
    .requestId;

beforeEach(() => {
  vi.useFakeTimers();
  _resetPendingForTest();
  h.windows = [];
  h.focused = null;
  h.ownerOf.clear();
});

afterEach(() => {
  _resetPendingForTest();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('T20 授权弹窗让用户看得到(main 侧)', () => {
  it('系统焦点在该主窗自己的 popout 子窗:请求开始显示时主窗 moveTop + flashFrame,不调 focus(不抢键盘焦点);结算后停止闪烁', async () => {
    const main = makeWin(1);
    const child = makeWin(2, { popout: true });
    h.windows = [main, child];
    h.ownerOf.set(child, main);
    h.focused = child;
    setAgentAuthAttention(agentAuthAttention);

    const p = requestAgentAuth({ method: 'terminal.create_session', ownerWindowId: 1 });
    expect(main.moveTop).toHaveBeenCalledTimes(1);
    expect(main.flashFrame).toHaveBeenLastCalledWith(true);
    expect(main.focus).not.toHaveBeenCalled();
    // 子窗不收授权请求(安全边界不变)
    expect(child.webContents.send).not.toHaveBeenCalled();

    resolveAgentAuthRequest(lastRequestId(main), 'once');
    await expect(p).resolves.toBe('once');
    expect(main.flashFrame).toHaveBeenLastCalledWith(false);
  });

  it('主窗本就获焦 → 不动层叠也不闪烁;焦点在别的主窗 → 只闪烁,不把本窗口压到别的工作区窗口上', () => {
    const main = makeWin(1);
    const other = makeWin(3);
    h.windows = [main, other];
    setAgentAuthAttention(agentAuthAttention);

    h.focused = main;
    void requestAgentAuth({ method: 'terminal.create_session', ownerWindowId: 1 });
    expect(main.moveTop).not.toHaveBeenCalled();
    expect(main.flashFrame).not.toHaveBeenCalled();
    _resetPendingForTest();

    setAgentAuthAttention(agentAuthAttention);
    h.focused = other;
    void requestAgentAuth({ method: 'terminal.create_session', ownerWindowId: 1 });
    expect(main.moveTop).not.toHaveBeenCalled();
    expect(main.flashFrame).toHaveBeenLastCalledWith(true);
  });

  // 第 140 轮:主窗最小化时 moveTop 无效(macOS 不可见窗口不参与层叠),且 agent 不该把它还原到前台 → 只闪烁(Dock 图标弹跳)。
  it('焦点在子窗但主窗已最小化 → 只闪烁,不 moveTop、不还原、不 focus', () => {
    const main = makeWin(1, { minimized: true });
    const child = makeWin(2, { popout: true });
    const restore = vi.fn();
    Object.assign(main, { restore });
    h.windows = [main, child];
    h.ownerOf.set(child, main);
    h.focused = child;
    setAgentAuthAttention(agentAuthAttention);

    void requestAgentAuth({ method: 'terminal.create_session', ownerWindowId: 1 });
    expect(main.flashFrame).toHaveBeenLastCalledWith(true);
    expect(main.moveTop).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
    expect(main.focus).not.toHaveBeenCalled();
  });

  it('排在别的请求后面的请求轮到显示时才提示', async () => {
    const main = makeWin(1);
    h.windows = [main];
    const show = vi.fn(() => () => undefined);
    setAgentAuthAttention({ show, hidden: () => false } satisfies AgentAuthAttention);

    const first = requestAgentAuth({ method: 'terminal.create_session', ownerWindowId: 1 });
    void requestAgentAuth({ method: 'terminal.create_session', ownerWindowId: 1, external: true });
    expect(show).toHaveBeenCalledTimes(1);
    resolveAgentAuthRequest((main.webContents.send.mock.calls[0]![1] as AgentAuthRequestPayload).requestId, 'once');
    await first;
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('无应答超时时窗口最小化(用户看不到弹窗)→ 不记超时冷却,agent 可立即再请求;窗口可见 → 照旧冷却', async () => {
    const main = makeWin(1, { minimized: true });
    h.windows = [main];
    setAgentAuthAttention(agentAuthAttention);
    const hidden = requestAgentAuth({ method: 'terminal.create_session', ownerWindowId: 1 });
    await vi.advanceTimersByTimeAsync(AGENT_AUTH_PROMPT_TIMEOUT_MS);
    await expect(hidden).resolves.toBe('denied');
    // 不在冷却:再请求照常弹出
    const again = requestAgentAuth({ method: 'terminal.create_session', ownerWindowId: 1 });
    expect(main.webContents.send.mock.calls.filter((c: unknown[]) => c[0] === AGENT_AUTH_CHANNELS.REQUEST)).toHaveLength(2);
    _resetPendingForTest();
    await again;

    const visible = makeWin(5);
    h.windows = [visible];
    setAgentAuthAttention(agentAuthAttention);
    const shown = requestAgentAuth({ method: 'terminal.create_session', ownerWindowId: 5 });
    await vi.advanceTimersByTimeAsync(AGENT_AUTH_PROMPT_TIMEOUT_MS);
    await expect(shown).resolves.toBe('denied');
    await expect(requestAgentAuth({ method: 'terminal.create_session', ownerWindowId: 5 })).rejects.toMatchObject({
      code: ERROR_CODES.AGENT_NOT_AUTHORIZED,
    });
  });
});
