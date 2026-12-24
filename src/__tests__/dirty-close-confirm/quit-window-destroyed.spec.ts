// 关窗 / 退出时脏文件确认:main 侧端到端握手(electron 全 mock,驱动 createMainWindow 与
// before-quit)。mock 骨架照抄 dock-layout-per-window-seq/close-flush.spec.ts。见同目录 README.md。
//
// 注意:quitGuard / flushedOnQuit 是 main 模块级单例,本文件内 before-quit 用例按
// 「取消 → 保存失败 → 成功退出」顺序排列,成功退出后守卫进入 finished,必须放在最后。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { _reset as resetWindowSeq } from '../../../electron/main/services/window-seq.service';
import { flushMicrotasks } from '../_helpers/async';

type Listener = (...args: unknown[]) => void;

const electronMock = vi.hoisted(() => {
  const ipcHandlers = new Map<string, Listener[]>();
  const appHandlers = new Map<string, Listener[]>();
  const webContentsToWindow = new WeakMap<object, MockBrowserWindow>();
  const windows: MockBrowserWindow[] = [];
  let nextId = 1;
  let userData = '';

  class MockBrowserWindow {
    private readonly realId = nextId++;
    // 真实 Electron:窗口销毁后 id 是会抛 "Object has been destroyed" 的原生 getter。
    get id(): number {
      if (this.destroyed) throw new TypeError("Object has been destroyed");
      return this.realId;
    }
    readonly listeners = new Map<string, Listener[]>();
    destroyed = false;
    readonly webContents = {
      send: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      once: vi.fn(),
      on: vi.fn(),
      getURL: vi.fn(() => ''),
      isDestroyed: vi.fn(() => this.destroyed),
      reload: vi.fn(),
      reloadIgnoringCache: vi.fn(),
    };
    readonly close = vi.fn(() => {
      const event = {
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      this.emit('close', event);
      if (!event.defaultPrevented) {
        this.emit("closed");
        this.destroyed = true;
        const at = windows.indexOf(this);
        if (at >= 0) windows.splice(at, 1);
      }
    });
    readonly loadURL = vi.fn();
    readonly loadFile = vi.fn();
    readonly setMenu = vi.fn();
    readonly hide = vi.fn();
    readonly show = vi.fn();
    readonly showInactive = vi.fn();
    readonly setDocumentEdited = vi.fn();
    readonly isDestroyed = vi.fn(() => this.destroyed);
    readonly isMinimized = vi.fn(() => false);
    readonly restore = vi.fn();
    readonly focus = vi.fn();
    readonly isVisible = vi.fn(() => !this.destroyed);
    readonly isMaximized = vi.fn(() => false);
    readonly isFullScreen = vi.fn(() => false);
    readonly getBounds = vi.fn(() => ({ x: 0, y: 0, width: 1280, height: 800 }));
    readonly getNormalBounds = vi.fn(() => ({ x: 0, y: 0, width: 1280, height: 800 }));

    constructor() {
      windows.push(this);
      webContentsToWindow.set(this.webContents, this);
    }

    on(event: string, listener: Listener): this {
      const listeners = this.listeners.get(event) ?? [];
      listeners.push(listener);
      this.listeners.set(event, listeners);
      return this;
    }

    emit(event: string, ...args: unknown[]): void {
      for (const listener of this.listeners.get(event) ?? []) {
        listener(...args);
      }
    }
  }

  return {
    get userData() {
      return userData;
    },
    set userData(value: string) {
      userData = value;
    },
    ipcHandlers,
    appHandlers,
    windows,
    MockBrowserWindow,
    showMessageBox: vi.fn(async (_win: unknown, _opts: unknown) => ({ response: 2 })),
    reset() {
      windows.length = 0;
      userData = '';
    },
    fromWebContents(sender: object) {
      return webContentsToWindow.get(sender) ?? null;
    },
  };
});

// 按钮顺序按平台调整另测(electron/main/__tests__/message-box-order.test.ts);这里固定为不调整的 macOS 15+,与运行平台无关
vi.mock('../../../electron/main/lib/message-box-order', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../electron/main/lib/message-box-order')>()),
  hostMessageBoxPlatform: () => ({ platform: 'darwin', release: 24 }),
}));

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    name: 'Continuo',
    dock: undefined,
    getPath: vi.fn((name: string) =>
      name === 'userData' ? electronMock.userData : tmpdir(),
    ),
    commandLine: {
      getSwitchValue: vi.fn(() => ''),
    },
    setPath: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    quit: vi.fn(),
    on: vi.fn((event: string, listener: Listener) => {
      const listeners = electronMock.appHandlers.get(event) ?? [];
      listeners.push(listener);
      electronMock.appHandlers.set(event, listeners);
    }),
    isReady: vi.fn(() => true),
    isHidden: vi.fn(() => false),
    whenReady: vi.fn(() => new Promise(() => undefined)),
    setAsDefaultProtocolClient: vi.fn(),
  },
  BrowserWindow: Object.assign(electronMock.MockBrowserWindow, {
    fromWebContents: vi.fn((sender: object) =>
      electronMock.fromWebContents(sender),
    ),
    getAllWindows: vi.fn(() => electronMock.windows),
    getFocusedWindow: vi.fn(() => null),
    fromId: vi.fn((id: number) =>
      electronMock.windows.find((w) => w.id === id) ?? null,
    ),
  }),
  dialog: {
    showOpenDialog: vi.fn(),
    showMessageBox: electronMock.showMessageBox,
  },
  screen: {
    getAllDisplays: vi.fn(() => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }]),
    getPrimaryDisplay: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } })),
    getDisplayMatching: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } })),
    getDisplayNearestPoint: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } })),
    getCursorScreenPoint: vi.fn(() => ({ x: 0, y: 0 })),
  },
  ipcMain: {
    on: vi.fn((channel: string, listener: Listener) => {
      const listeners = electronMock.ipcHandlers.get(channel) ?? [];
      listeners.push(listener);
      electronMock.ipcHandlers.set(channel, listeners);
    }),
    off: vi.fn(),
    handle: vi.fn(),
  },
  Menu: {
    buildFromTemplate: vi.fn((template: unknown) => template),
    setApplicationMenu: vi.fn(),
  },
  shell: { openExternal: vi.fn() },
}));

vi.mock('../../../electron/main/ipc', () => ({ registerIpc: vi.fn() }));
// 纯函数(首窗选择 / openWindowSeqs 维护)用真实实现,只替换启动恢复与在途标志。
vi.mock('../../../electron/main/services/window-restore.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../electron/main/services/window-restore.service')>()),
  pickWindowsToRestore: vi.fn(() => []),
  isStartupRestoreInFlight: vi.fn(() => false),
}));
vi.mock('../../../electron/main/services/startup-mode.service', () => ({
  pickStartupMode: vi.fn(() => ({ mode: 'restore' })),
}));
vi.mock('../../../electron/main/services/mcp-host.service', () => ({
  createMcpHost: vi.fn(),
  setMcpRevokers: vi.fn(),
}));
vi.mock('../../../electron/main/services/mcp-stdio-server.service', () => ({
  createStdioSocketServer: vi.fn(),
}));
vi.mock('../../../electron/main/services/mcp-tools-terminal', () => ({
  makeListSessionsTool: vi.fn(),
  makeCreateSessionTool: vi.fn(),
  makeSendInputTool: vi.fn(),
  makeSendTextTool: vi.fn(),
  makePressKeyTool: vi.fn(),
  makeReadOutputTool: vi.fn(),
  makeKillTool: vi.fn(),
}));
vi.mock('../../../electron/main/services/terminal-sessions.service', () => ({
  get: vi.fn(),
  getAll: vi.fn(() => []),
}));
vi.mock('../../../electron/main/services/terminal.service', () => ({
  has: vi.fn(() => false),
  write: vi.fn(),
  interrupt: vi.fn(),
  kill: vi.fn(),
  forceKill: vi.fn(),
  cleanupAll: vi.fn(async () => undefined),
  readOutput: vi.fn(),
}));
vi.mock('../../../electron/main/ipc/terminal.ipc', () => ({
  makeAgentCreateSession: vi.fn(() => vi.fn()),
  setMcpEnvProvider: vi.fn(),
}));
vi.mock('../../../electron/main/services/agent-auth.service', () => ({
  requestAgentAuth: vi.fn(),
  setMcpHostRef: vi.fn(),
  cancelAgentAuthByWindow: vi.fn(),
  cancelAllAgentAuth: vi.fn(),
}));
vi.mock('../../../electron/main/services/mcp-stdio-config.service', () => ({
  setStdioConfig: vi.fn(),
}));
vi.mock('../../../electron/main/ipc/plugin-mcp.ipc', () => ({
  startPluginMcpIpc: vi.fn(),
}));
// 退出清理接线:插件 shell 子进程(exec / stream)的 cleanupAll 须纳入 before-quit 的 awaited 清理。
vi.mock('../../../electron/main/services/shell.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../electron/main/services/shell.service')>()),
  cleanupAllShellExecs: vi.fn(async () => undefined),
}));
vi.mock('../../../electron/main/services/plugin-shell-stream.service', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../electron/main/services/plugin-shell-stream.service')
  >()),
  cleanupAllShellStreams: vi.fn(async () => undefined),
}));

const { app } = await import('electron');
const { createMainWindow } = await import(
  '../../../electron/main/index'
);

type MockWin = InstanceType<typeof electronMock.MockBrowserWindow>;

const TRUSTED = { url: 'file:///renderer/index.html' };

function handlerOf(channel: string): Listener {
  const h = electronMock.ipcHandlers.get(channel)?.[0];
  if (!h) throw new Error(`missing ${channel} handler`);
  return h;
}

function createReadyWindow(windowSeq: number): MockWin {
  const win = createMainWindow({ windowSeq }) as unknown as MockWin;
  handlerOf('layout:flush-ready')({ sender: win.webContents, senderFrame: TRUSTED });
  return win;
}

function reportDirty(
  win: MockWin,
  state: unknown,
  opts: { frame?: { url: string }; sender?: MockWin } = {},
): void {
  handlerOf('layout:dirty-state')(
    { sender: (opts.sender ?? win).webContents, senderFrame: opts.frame ?? TRUSTED },
    state,
  );
}

/** renderer 的回执:原样带回 requestId(未显式给出时取该窗口最近一次 flush 请求的)。 */
function ack(win: MockWin, result?: Record<string, unknown>): void {
  const requests = flushRequests(win) as { requestId?: unknown }[];
  const latest = requests[requests.length - 1]?.requestId;
  const payload =
    result && 'requestId' in result ? result : { ...result, ...(latest === undefined ? {} : { requestId: latest }) };
  handlerOf('layout:flush-ack')({ sender: win.webContents, senderFrame: TRUSTED }, win.id, payload);
}

function flushRequests(win: MockWin): unknown[] {
  return win.webContents.send.mock.calls
    .filter((c) => c[0] === 'layout:flush-request')
    .map((c) => c[1]);
}

/** 合法脏态上报(计数由 id 列表推出;main 按 id 身份比较已接受范围)。 */
function ds(ids: string[]) {
  return { dirty: ids.length, ids };
}


let dir: string;

beforeEach(async () => {
  vi.useRealTimers();
  electronMock.reset();
  resetWindowSeq();
  electronMock.showMessageBox.mockReset();
  dir = await fs.mkdtemp(path.join(tmpdir(), 'continuo-dirty-close-'));
  electronMock.userData = dir;
});

afterEach(async () => {
  vi.useRealTimers();
  vi.clearAllMocks();
  resetWindowSeq();
  // closed 后的 lastClosedAt 异步写盘可能仍在落地:等一下并让 rm 对 ENOTEMPTY 重试,避免与删目录竞态。
  await new Promise((r) => setTimeout(r, 20));
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
});


function beforeQuit(): Promise<unknown> {
  const handler = electronMock.appHandlers.get('before-quit')?.[0];
  if (!handler) throw new Error('missing before-quit handler');
  return Promise.resolve(handler({ preventDefault: vi.fn() }));
}

describe('退出确认期间,快照里的另一个窗口被用户关掉(已销毁)', () => {
  it('A 的确认框打开期间关掉干净的 B → 回答 A 后退出流程不抛错,退出照常完成', async () => {
    const a = createReadyWindow(60);
    const b = createReadyWindow(61);
    reportDirty(a, ds(['/w/a.ts']));
    let answer: (v: { response: number }) => void = () => undefined;
    electronMock.showMessageBox.mockImplementationOnce(
      () => new Promise<{ response: number }>((resolve) => (answer = resolve)),
    );

    const done = beforeQuit();
    await flushMicrotasks();
    expect(electronMock.showMessageBox).toHaveBeenCalledTimes(1);

    // 用户点 B 的关闭按钮(确认框只挂在 A 上,B 仍可操作):B 走自己的关窗 flush 后销毁。
    b.close();
    await flushMicrotasks();
    expect(flushRequests(b)).toHaveLength(1);
    ack(b);
    await flushMicrotasks();
    expect(b.destroyed).toBe(true);

    // 用户在 A 的确认框选「不保存」。
    answer({ response: 1 });
    await vi.waitFor(() => expect(flushRequests(a).length).toBeGreaterThan(0));
    ack(a);

    await expect(done).resolves.toBeUndefined();
    expect(app.quit).toHaveBeenCalledTimes(1);
  });
});
