// @vitest-environment jsdom
// BDD: macos-native-integration 第 2 条 —— macOS 关光窗口后的应用菜单:新建文本文件 / 打开最近 → 开新窗口后在其中执行;打开文件夹 →
// 在新窗口打开;清除最近打开 → main 直接确认并清空;其余命令项置灰。有窗口 / 其它平台不变。排队命令经 IPC 取一次即清,renderer
// 布局就绪后执行。见同目录 README。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';

const mocks = vi.hoisted(() => ({
  sendMenuCommand: vi.fn(() => true),
  runEditUndoRedo: vi.fn(),
  handlers: new Map<string, (event: { sender: object; senderFrame: unknown }, raw: unknown) => Promise<unknown>>(),
  senderToWindow: new Map<object, unknown>(),
  takePendingMenuCommand: vi.fn(),
}));

vi.mock('electron', () => ({
  app: { name: 'Continuo', getPath: vi.fn(() => '/tmp'), on: vi.fn() },
  ipcMain: {
    handle: vi.fn((channel: string, handler: never) => {
      mocks.handlers.set(channel, handler);
    }),
  },
  BrowserWindow: Object.assign(class FakeBrowserWindow {}, {
    fromWebContents: vi.fn((sender: object) => mocks.senderToWindow.get(sender) ?? null),
    getAllWindows: vi.fn(() => []),
  }),
}));
vi.mock('../../../electron/main/lib/menu-command', () => ({
  sendMenuCommand: mocks.sendMenuCommand,
  runEditUndoRedo: mocks.runEditUndoRedo,
  menuCommandTargetWindow: vi.fn(),
}));
vi.mock('../../../electron/main/persistence', () => ({ allocateWindowSeq: vi.fn() }));
vi.mock('@/lib/co-api', () => ({ coApi: { window: { takePendingMenuCommand: mocks.takePendingMenuCommand } } }));

import { appMenuTemplate, type AppMenuActions } from '../../../electron/main/app-menu';
import { registerWindowIpc } from '../../../electron/main/ipc/window.ipc';
import { queueWindowCommand } from '../../../electron/main/lib/pending-window-commands';
import { WINDOW_CHANNELS } from '../../../electron/shared/window-channels';
import { runPendingMenuCommand } from '@/shell/menu-commands';
import { CommandRegistry } from '@/plugins/registries/CommandRegistry';

type Item = MenuItemConstructorOptions;

const t = (key: string): string => key;
let hasWindow = false;
const actions = {
  newWindow: vi.fn(),
  openFolderInNewWindow: vi.fn(),
  reloadWindow: vi.fn(),
  openHelpLink: vi.fn(),
  showAbout: vi.fn(),
  hasOpenWindow: () => hasWindow,
  runInNewWindow: vi.fn(),
  clearRecentlyOpened: vi.fn(),
} satisfies AppMenuActions;

const flatten = (items: readonly Item[]): Item[] =>
  items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? flatten(item.submenu) : [])]);

const itemOf = (isMac: boolean, id: string): Item => {
  const found = flatten(appMenuTemplate(t as never, actions, isMac, () => undefined)).find((m) => m.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
};
const itemByLabel = (isMac: boolean, label: string): Item => {
  const found = flatten(appMenuTemplate(t as never, actions, isMac, () => undefined)).find((m) => m.label === label);
  if (!found) throw new Error(`missing ${label}`);
  return found;
};
const click = (item: Item): void => item.click!(item as never, undefined as never, {} as never);

beforeEach(() => {
  vi.clearAllMocks();
  hasWindow = false;
});

describe('macOS 无窗口时的菜单', () => {
  it('新建文本文件 / 打开最近 → 开新窗口后在其中执行该命令(不发给不存在的窗口)', () => {
    click(itemOf(true, 'workbench.action.files.newUntitledFile'));
    click(itemOf(true, 'workbench.action.openRecent'));
    expect(actions.runInNewWindow.mock.calls).toEqual([
      ['workbench.action.files.newUntitledFile'],
      ['workbench.action.openRecent'],
    ]);
    expect(mocks.sendMenuCommand).not.toHaveBeenCalled();
  });

  it('打开文件夹 → 在新窗口打开;清除最近打开 → main 直接确认并清空', () => {
    click(itemOf(true, 'workbench.action.files.openFolder'));
    click(itemOf(true, 'workbench.action.clearRecentFiles'));
    expect(actions.openFolderInNewWindow).toHaveBeenCalledTimes(1);
    expect(actions.clearRecentlyOpened).toHaveBeenCalledTimes(1);
  });

  it('其余命令项(设置 / 新建终端 / 命令面板 / 保存…)置灰;关闭窗口 / 重新加载置灰;新建窗口照常', () => {
    for (const id of [
      'workbench.action.openSettings',
      'terminal.new',
      'workbench.action.showCommands',
      'workbench.action.files.save',
      'workbench.action.toggleAutoSave',
    ]) {
      expect(itemOf(true, id).enabled, id).toBe(false);
    }
    for (const label of ['menu.file.close_window', 'menu.view.reload', 'menu.view.force_reload']) {
      expect(itemByLabel(true, label).enabled, label).toBe(false);
    }
    const newWindow = itemByLabel(true, 'menu.file.new_window');
    expect(newWindow.enabled).toBeUndefined();
    click(newWindow);
    expect(actions.newWindow).toHaveBeenCalledTimes(1);
  });

  it('有窗口 → 与之前一致:命令发给获焦窗口,没有置灰项', () => {
    hasWindow = true;
    const items = flatten(appMenuTemplate(t as never, actions, true, () => undefined));
    expect(items.filter((m) => m.enabled === false)).toEqual([]);
    click(itemOf(true, 'workbench.action.files.newUntitledFile'));
    expect(mocks.sendMenuCommand).toHaveBeenCalledWith(undefined, 'workbench.action.files.newUntitledFile', false);
    expect(actions.runInNewWindow).not.toHaveBeenCalled();
  });

  it('其它平台(关掉最后一个窗口即退出)不进入无窗口状态', () => {
    const items = flatten(appMenuTemplate(t as never, actions, false, () => undefined));
    expect(items.filter((m) => m.enabled === false)).toEqual([]);
    click(itemOf(false, 'workbench.action.files.newUntitledFile'));
    expect(mocks.sendMenuCommand).toHaveBeenCalledTimes(1);
  });
});

describe('开窗后执行的排队命令', () => {
  const TRUSTED_FRAME = { url: 'file:///app/index.html' };
  const take = (sender: object) =>
    mocks.handlers.get(WINDOW_CHANNELS.TAKE_PENDING_MENU_COMMAND)!({ sender, senderFrame: TRUSTED_FRAME }, {});

  it('window:take-pending-menu-command 只取发起方窗口的命令,取一次即清', async () => {
    mocks.handlers.clear();
    registerWindowIpc({ createMainWindow: vi.fn(), relaunchApp: vi.fn(), reloadWindow: vi.fn(), rebuildAppMenu: vi.fn(), runHelpAction: vi.fn() });
    const senderA = {};
    const senderB = {};
    mocks.senderToWindow.set(senderA, { id: 101 });
    mocks.senderToWindow.set(senderB, { id: 102 });
    queueWindowCommand(101, 'workbench.action.files.newUntitledFile');
    expect(await take(senderB)).toEqual({ ok: true, data: null });
    expect(await take(senderA)).toEqual({ ok: true, data: 'workbench.action.files.newUntitledFile' });
    expect(await take(senderA)).toEqual({ ok: true, data: null });
  });

  it('renderer 布局就绪后取走并执行该命令;没有排队 / 取失败 → 什么也不做', async () => {
    const commands = new CommandRegistry();
    const fn = vi.fn();
    commands.register({ id: 'workbench.action.files.newUntitledFile', title: 'New', fn });
    mocks.takePendingMenuCommand.mockResolvedValueOnce({ ok: true, data: 'workbench.action.files.newUntitledFile' });
    await runPendingMenuCommand(commands);
    await vi.waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    mocks.takePendingMenuCommand.mockResolvedValueOnce({ ok: true, data: null });
    await runPendingMenuCommand(commands);
    mocks.takePendingMenuCommand.mockRejectedValueOnce(new Error('no preload'));
    await runPendingMenuCommand(commands);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
