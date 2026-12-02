// BDD: popout-picker 第 2 / 3 条(main 侧)—— window:focus 激活发起方所在窗口(主窗 renderer 在 popout 子窗获焦时把面板 /
// 选择器打开在主窗后调用);带 popoutName 激活发起方打开的那个子窗(把焦点交给子窗里的目标);第 4 / 5 条 mode:moveTop 只移到
// 最上层、force 抢到前台。见同目录 README。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WINDOW_CHANNELS } from '../../../electron/shared/window-channels';
import { registerWindowIpc } from '../../../electron/main/ipc/window.ipc';

type InvokeHandler = (event: { sender: object; senderFrame: unknown }, raw: unknown) => Promise<unknown>;

const { appFocus, appIsHidden } = vi.hoisted(() => ({ appFocus: vi.fn(), appIsHidden: vi.fn(() => false) }));
const electronMock = vi.hoisted(() => ({
  handlers: new Map<string, InvokeHandler>(),
  senderToWindow: new Map<object, { id: number; focus: () => void }>(),
  allWindows: [] as unknown[],
  /** popout 子窗 → 打开它的主窗(menuCommandTargetWindow 的语义) */
  popoutOwner: new Map<unknown, unknown>(),
}));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '/tmp'), on: vi.fn(), focus: appFocus, isHidden: appIsHidden },
  ipcMain: {
    handle: vi.fn((channel: string, handler: InvokeHandler) => {
      electronMock.handlers.set(channel, handler);
    }),
  },
  BrowserWindow: {
    fromWebContents: vi.fn((sender: object) => electronMock.senderToWindow.get(sender) ?? null),
    getAllWindows: vi.fn(() => electronMock.allWindows),
  },
}));
vi.mock('../../../electron/main/lib/menu-command', () => ({
  menuCommandTargetWindow: (w: unknown) => electronMock.popoutOwner.get(w) ?? w,
}));
vi.mock('../../../electron/main/persistence', () => ({ allocateWindowSeq: vi.fn() }));

const TRUSTED_FRAME = { url: 'file:///app/index.html' };
const sender = {};
const win = { id: 7, focus: vi.fn(), moveTop: vi.fn(), show: vi.fn(), isMinimized: vi.fn(() => false), restore: vi.fn() };

function invokeFocus(from: object = sender, raw: unknown = {}): Promise<unknown> {
  const handler = electronMock.handlers.get(WINDOW_CHANNELS.FOCUS);
  if (!handler) throw new Error('missing window:focus handler');
  return handler({ sender: from, senderFrame: TRUSTED_FRAME }, raw);
}

beforeEach(() => {
  vi.clearAllMocks();
  electronMock.handlers.clear();
  electronMock.senderToWindow.clear();
  electronMock.senderToWindow.set(sender, win);
  electronMock.allWindows = [win];
  electronMock.popoutOwner.clear();
  registerWindowIpc({ createMainWindow: vi.fn(), relaunchApp: vi.fn(), reloadWindow: vi.fn(), rebuildAppMenu: vi.fn(), runHelpAction: vi.fn() });
});

describe('window:focus', () => {
  it('激活发起方所在窗口', async () => {
    expect(await invokeFocus()).toEqual({ ok: true, data: undefined });
    expect(win.focus).toHaveBeenCalledTimes(1);
  });

  it('带 popoutName → 激活发起方打开的那个 popout 子窗(不激活主窗);没有该子窗(正在关闭)→ 不操作', async () => {
    const child = {
      id: 8,
      focus: vi.fn(),
      isMinimized: () => false,
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, mainFrame: { name: 'popout-1' } },
    };
    electronMock.allWindows = [win, child];
    electronMock.popoutOwner.set(child, win);
    expect(await invokeFocus(sender, { popoutName: 'popout-1' })).toEqual({ ok: true, data: undefined });
    expect(child.focus).toHaveBeenCalledTimes(1);
    expect(win.focus).not.toHaveBeenCalled();
    expect(await invokeFocus(sender, { popoutName: 'gone' })).toEqual({ ok: true, data: undefined });
    expect(child.focus).toHaveBeenCalledTimes(1);
    expect(win.focus).not.toHaveBeenCalled();
  });

  // VSCode hostService.moveTop → nativeHostMainService.moveWindowTop → BrowserWindow.moveTop(editorPart.activateGroup;
  // 扩展 showTextDocument 打开到另一窗口的编辑器组同样走这里):只移到最上层,不改系统焦点窗口。
  it('mode=moveTop → 只把目标窗口移到最上层(moveTop),不激活;带 popoutName 同样作用于该子窗', async () => {
    const child = {
      id: 8,
      focus: vi.fn(),
      moveTop: vi.fn(),
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, mainFrame: { name: 'popout-1' } },
    };
    electronMock.allWindows = [win, child];
    electronMock.popoutOwner.set(child, win);
    expect(await invokeFocus(sender, { mode: 'moveTop' })).toEqual({ ok: true, data: undefined });
    expect(win.moveTop).toHaveBeenCalledTimes(1);
    expect(await invokeFocus(sender, { popoutName: 'popout-1', mode: 'moveTop' })).toEqual({ ok: true, data: undefined });
    expect(child.moveTop).toHaveBeenCalledTimes(1);
    expect(win.focus).not.toHaveBeenCalled();
    expect(child.focus).not.toHaveBeenCalled();
    expect(appFocus).not.toHaveBeenCalled();
  });

  // VSCode debug.focusWindowOnBreak:hostService.focus(mainWindow, { mode: FocusMode.Force }) → CodeWindow.focus:macOS 上
  // 应用被隐藏先 show,再 app.focus({ steal: true }),最后 doFocusWindow(最小化先还原,再 focus)。
  it('mode=force → macOS 抢到前台(隐藏时先 show,app.focus steal),最小化先还原,再激活;其它平台只还原 + 激活', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      appIsHidden.mockReturnValueOnce(true);
      win.isMinimized.mockReturnValueOnce(true);
      expect(await invokeFocus(sender, { mode: 'force' })).toEqual({ ok: true, data: undefined });
      expect(win.show).toHaveBeenCalledTimes(1);
      expect(appFocus).toHaveBeenCalledWith({ steal: true });
      expect(win.restore).toHaveBeenCalledTimes(1);
      expect(win.focus).toHaveBeenCalledTimes(1);
      expect(win.show.mock.invocationCallOrder[0]!).toBeLessThan(appFocus.mock.invocationCallOrder[0]!);
      expect(appFocus.mock.invocationCallOrder[0]!).toBeLessThan(win.focus.mock.invocationCallOrder[0]!);

      Object.defineProperty(process, 'platform', { value: 'win32' });
      await invokeFocus(sender, { mode: 'force' });
      expect(appFocus).toHaveBeenCalledTimes(1);
      expect(win.show).toHaveBeenCalledTimes(1);
      expect(win.focus).toHaveBeenCalledTimes(2);
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  // VSCode FocusMode.Transfer(缺省)→ doFocusWindow:最小化先 restore 再 focus(macOS NativeWindowMac::Focus 对不可见 /
  // 最小化窗口直接返回,不还原就激活不了 —— 第 140 轮:主窗最小化时子窗「转到主窗口」无效)。不抢前台(不 app.focus)。
  it('缺省方式:最小化先还原再激活,不抢前台;未最小化不还原;未知 mode → 拒绝', async () => {
    win.isMinimized.mockReturnValue(true);
    await invokeFocus();
    win.isMinimized.mockReturnValue(false);
    expect(win.restore).toHaveBeenCalledTimes(1);
    expect(win.focus).toHaveBeenCalledTimes(1);
    expect(win.restore.mock.invocationCallOrder[0]!).toBeLessThan(win.focus.mock.invocationCallOrder[0]!);
    expect(appFocus).not.toHaveBeenCalled();
    await invokeFocus();
    expect(win.restore).toHaveBeenCalledTimes(1);
    expect(win.focus).toHaveBeenCalledTimes(2);
    expect(((await invokeFocus(sender, { mode: 'steal' })) as { ok: boolean }).ok).toBe(false);
    expect(win.focus).toHaveBeenCalledTimes(2);
  });

  it('mode=moveTop 遇最小化窗口不还原(只调层叠顺序)', async () => {
    win.isMinimized.mockReturnValue(true);
    await invokeFocus(sender, { mode: 'moveTop' });
    win.isMinimized.mockReturnValue(false);
    expect(win.restore).not.toHaveBeenCalled();
    expect(win.focus).not.toHaveBeenCalled();
    expect(win.moveTop).toHaveBeenCalledTimes(1);
  });

  it('发起方不对应任何窗口 → NO_WINDOW;多余字段 → 拒绝', async () => {
    const r = (await invokeFocus({})) as { ok: boolean; code?: string };
    expect(r).toMatchObject({ ok: false, code: 'NO_WINDOW' });
    expect(((await invokeFocus(sender, { id: 1 })) as { ok: boolean }).ok).toBe(false);
    expect(win.focus).not.toHaveBeenCalled();
  });
});
