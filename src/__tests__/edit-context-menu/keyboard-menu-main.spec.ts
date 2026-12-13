// BDD:mac 上可编辑元素里 ⇧F10 / 菜单键 → main 在光标处弹与右键同一份的原生编辑菜单(VSCode editor.action.showContextMenu)。
// 见同目录 README「键盘打开(⇧F10 / 菜单键)」。
import { beforeEach, describe, expect, it, vi } from 'vitest';

type InvokeHandler = (event: { sender: object; senderFrame: { url: string } }, raw: unknown) => Promise<unknown>;

const h = vi.hoisted(() => ({
  handlers: new Map<string, InvokeHandler>(),
  windows: [] as unknown[],
  senderToWindow: new Map<object, unknown>(),
  buildFromTemplate: vi.fn(),
  popup: vi.fn(),
  sendMenuCommand: vi.fn(() => true),
}));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '/tmp'), on: vi.fn() },
  Menu: { buildFromTemplate: h.buildFromTemplate },
  ipcMain: {
    handle: vi.fn((channel: string, handler: InvokeHandler) => {
      h.handlers.set(channel, handler);
    }),
  },
  BrowserWindow: {
    fromWebContents: vi.fn((sender: object) => h.senderToWindow.get(sender) ?? null),
    fromId: vi.fn(() => null),
    getAllWindows: vi.fn(() => h.windows),
  },
}));
vi.mock('../../../electron/main/persistence', () => ({ allocateWindowSeq: vi.fn(), loadExplorer: async () => null }));
vi.mock('../../../electron/main/lib/menu-command', () => ({
  menuCommandTargetWindow: (w: { owner: unknown }) => w.owner,
  sendMenuCommand: h.sendMenuCommand,
}));
vi.mock('../../../electron/main/services/settings.service', () => ({ getCurrentLocale: () => 'en' }));

import { registerWindowIpc } from '../../../electron/main/ipc/window.ipc';
import { popupEditContextMenuAt } from '../../../electron/main/edit-context-menu';
import { getMainT } from '../../../electron/main/i18n';
import { WINDOW_CHANNELS } from '../../../electron/shared/window-channels';

interface FakeWin {
  id: number;
  owner: FakeWin | null;
  isDestroyed: () => boolean;
  webContents: { isDestroyed: () => boolean; mainFrame: { name: string }; getZoomFactor: () => number };
}

function win(id: number, opts: { zoom?: number; frameName?: string; parent?: FakeWin } = {}): FakeWin {
  const w: FakeWin = {
    id,
    owner: null,
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, mainFrame: { name: opts.frameName ?? '' }, getZoomFactor: () => opts.zoom ?? 1 },
  };
  w.owner = opts.parent ?? w;
  h.windows.push(w);
  return w;
}

type Item = { id?: string; role?: string; type?: string; label?: string; enabled?: boolean };
const lastTemplate = (): Item[] => h.buildFromTemplate.mock.lastCall![0] as Item[];
const shape = () => lastTemplate().map((i) => i.id ?? i.role ?? i.type);
const enabled = () => Object.fromEntries(lastTemplate().filter((i) => i.role).map((i) => [i.role, i.enabled]));

const sender = {};
const call = (raw: unknown) =>
  h.handlers.get(WINDOW_CHANNELS.SHOW_EDIT_CONTEXT_MENU)!({ sender, senderFrame: { url: 'file:///renderer/index.html' } }, raw);

const request = { x: 100, y: 40, editable: true, hasSelection: false, kind: null, textField: true };

beforeEach(() => {
  h.handlers.clear();
  h.windows.length = 0;
  h.senderToWindow.clear();
  h.buildFromTemplate.mockReset();
  h.popup.mockReset();
  h.buildFromTemplate.mockImplementation(() => ({ popup: h.popup }));
  registerWindowIpc({ createMainWindow: vi.fn(), relaunchApp: vi.fn(), reloadWindow: vi.fn(), rebuildAppMenu: vi.fn(), runHelpAction: vi.fn() });
});

describe('键盘打开编辑菜单(main)', () => {
  it('contenteditable / Markdown 代码块(非原生输入框)→ 没有撤销 / 重做(各自有撤销栈;VSCode 只对 input / textarea 加)', () => {
    popupEditContextMenuAt(win(1) as never, { ...request, textField: false }, getMainT());
    expect(shape()).toEqual(['cut', 'copy', 'paste', 'separator', 'selectAll']);
  });

  it('原生输入框:撤销 / 重做 / ─ / 剪切 / 复制 / 粘贴 / ─ / 全选;撤销 / 重做可用(读不到撤销栈,同 VSCode 恒可用);无选区时剪切 / 复制置灰;弹在光标处(按窗口缩放换算)', () => {
    const w = win(1, { zoom: 1.2 });
    expect(popupEditContextMenuAt(w as never, request, getMainT())).toBe(true);
    expect(shape()).toEqual(['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'separator', 'selectAll']);
    expect(enabled()).toEqual({ undo: true, redo: true, cut: false, copy: false, paste: true, selectAll: true });
    expect(h.popup).toHaveBeenCalledWith({ window: w, x: 120, y: 48 });
  });

  it('有选区:剪切 / 复制可用', () => {
    popupEditContextMenuAt(win(1) as never, { ...request, hasSelection: true }, getMainT());
    expect(enabled()).toEqual({ undo: true, redo: true, cut: true, copy: true, paste: true, selectAll: true });
  });

  it('代码编辑器(kind)→ 与右键同一份 VSCode 编辑器菜单', () => {
    popupEditContextMenuAt(win(1) as never, { ...request, kind: 'code-definition' }, getMainT());
    expect(shape()).toEqual([
      'editor.action.revealDefinition',
      'separator',
      'editor.action.changeAll',
      'separator',
      'cut',
      'copy',
      'paste',
      'separator',
      'workbench.action.showCommands',
    ]);
  });

  // 第 307 轮 B 组:此前空选区 ⇧F10 剪切 / 复制置灰,而同一位置右键可用;VSCode 空选区剪切 / 复制作用于整行
  it('代码编辑器空选区:剪切 / 复制可用(同右键;执行时作用于光标所在行),只读编辑器的复制同样可用', () => {
    popupEditContextMenuAt(win(1) as never, { ...request, kind: 'code', textField: false }, getMainT());
    expect(enabled()).toEqual({ cut: true, copy: true, paste: true });
    popupEditContextMenuAt(win(2) as never, { ...request, kind: 'code-readonly', textField: false }, getMainT());
    expect(enabled()).toEqual({ copy: true });
  });

  it('只读输入框:有选区只给「复制」,无选区不弹', () => {
    popupEditContextMenuAt(win(1) as never, { ...request, editable: false, hasSelection: true, kind: 'code' }, getMainT());
    expect(shape()).toEqual(['copy']);
    h.popup.mockReset();
    expect(popupEditContextMenuAt(win(2) as never, { ...request, editable: false }, getMainT())).toBe(false);
    expect(h.popup).not.toHaveBeenCalled();
  });
});

describe('IPC window:show-edit-context-menu', () => {
  it('弹在发起方窗口;带 popoutName → 发起方打开的那个子窗', async () => {
    const main = win(1);
    const popout = win(2, { frameName: 'dv-popout-3', parent: main });
    h.senderToWindow.set(sender, main);
    await expect(call(request)).resolves.toEqual({ ok: true, data: true });
    expect(h.popup.mock.lastCall![0].window).toBe(main);
    await call({ ...request, popoutName: 'dv-popout-3' });
    expect(h.popup.mock.lastCall![0].window).toBe(popout);
  });

  it('子窗不存在 → 不弹(false);坐标非法 / 多余字段 → 拒收', async () => {
    h.senderToWindow.set(sender, win(1));
    await expect(call({ ...request, popoutName: 'gone' })).resolves.toEqual({ ok: true, data: false });
    for (const bad of [{ ...request, x: -1 }, { ...request, y: Number.NaN }, { ...request, x: 1e9 }, { ...request, extra: 1 }, { ...request, kind: 'x' }, { ...request, textField: undefined }]) {
      expect(((await call(bad)) as { ok: boolean }).ok).toBe(false);
    }
    expect(h.popup).toHaveBeenCalledTimes(0);
  });
});
