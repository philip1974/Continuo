// 应用菜单项即 renderer 命令(MENU_COMMAND_IDS):菜单点击 → 把执行请求发给目标主窗的 renderer(命令注册表在那里)。
// BDD: src/__tests__/explorer-commands/(第 5 条)、src/__tests__/app-menu-bar/

import { BrowserWindow, Menu, webContents, type BaseWindow } from 'electron';
import { isPopoutUrl } from '../popout-url';
import { sendToWindow } from './broadcast';
import {
  WINDOW_CHANNELS,
  type EditUndoRedoPayload,
  type MenuCommandId,
  type MenuCommandPayload,
} from '../../shared/window-channels';

/**
 * 菜单点击的目标主窗:主窗即自身;dockview popout 子窗 → 打开它的主窗(子窗界面由主窗 renderer 驱动,子窗自己的
 * webContents 不跑应用代码);没有 / 已销毁 / 找不到主窗 → null。
 */
export function menuCommandTargetWindow(win: BaseWindow | undefined): BrowserWindow | null {
  if (!(win instanceof BrowserWindow) || win.isDestroyed()) return null;
  if (!isPopoutUrl(win.webContents.getURL())) return win;
  const opener = win.webContents.opener;
  const ownerContents = opener ? webContents.fromFrame(opener) : undefined;
  const owner = ownerContents ? BrowserWindow.fromWebContents(ownerContents) : null;
  return owner && !owner.isDestroyed() ? owner : null;
}

/**
 * 发给目标主窗执行;无目标返回 false(调用方决定兜底)。附带 fromPopout(获焦的是 popout 子窗:命令作用于该子窗)与 viaKey
 *(由 accelerator 触发,见 MenuCommandPayload)。
 */
export function sendMenuCommand(win: BaseWindow | undefined, id: MenuCommandId, viaKey = false): boolean {
  const target = menuCommandTargetWindow(win);
  if (!target) return false;
  const payload: MenuCommandPayload = { id, fromPopout: target !== win, viaKey };
  sendToWindow(target, WINDOW_CHANNELS.RUN_MENU_COMMAND, payload, '[menu-command]');
  return true;
}

/**
 * 「编辑 → 撤销 / 重做」与「全选」:按键触发(triggeredByAccelerator:按键已先经 renderer 而未被处理)→ 直接原生(同原 role 菜单项);
 * 鼠标点击 → 发给目标主窗按焦点分派(文件树聚焦 → 撤销文件操作、代码编辑器 → 编辑器自己的撤销栈 / 全选,见 EDIT_UNDO_REDO),
 * 无可用主窗 / DevTools 获焦 → 原生(VSCode menubar.ts makeContextAwareClickHandler 的 inDevTools / inNoWindow)。
 * 原生作用于获焦的 webContents(含 popout 子窗、DevTools),没有则作用于 win。
 * macOS 上无获焦窗口、或焦点不在页面(原生保存 / 打开对话框的文本框等)→ 交给 Cocoa 响应链(按键与点击都是;同 VSCode 的 inNoWindow:
 * `Menu.sendActionToFirstResponder('undo:' / 'redo:' / 'selectAll:')`,webContents 的原生撤销 / 全选够不到原生面板)。
 */
export function runEditUndoRedo(
  win: BaseWindow | undefined,
  op: EditUndoRedoPayload['op'],
  viaKey: boolean,
  isMac = process.platform === 'darwin',
): void {
  if (isMac) {
    const active = BrowserWindow.getFocusedWindow();
    if (!active || (!active.webContents.isDevToolsFocused() && !active.webContents.isFocused())) {
      Menu.sendActionToFirstResponder(`${op}:`);
      return;
    }
  }
  const target = viaKey ? null : menuCommandTargetWindow(win);
  if (target) {
    // DevTools 获焦(它的 webContents 不属于任何 BrowserWindow)→ 原生,不交给页面
    const focused = webContents.getFocusedWebContents();
    if (!focused || BrowserWindow.fromWebContents(focused) !== null) {
      const payload: EditUndoRedoPayload = { op, fromPopout: target !== win };
      sendToWindow(target, WINDOW_CHANNELS.EDIT_UNDO_REDO, payload, '[menu-undo]');
      return;
    }
  }
  nativeUndoRedo(win, op);
}

/** 原生撤销 / 重做 / 全选:获焦的 webContents(含 DevTools),否则 win 的。 */
export function nativeUndoRedo(win: BaseWindow | undefined, op: EditUndoRedoPayload['op']): void {
  const contents =
    webContents.getFocusedWebContents() ?? (win instanceof BrowserWindow && !win.isDestroyed() ? win.webContents : null);
  if (!contents || contents.isDestroyed()) return;
  if (op === 'undo') contents.undo();
  else if (op === 'redo') contents.redo();
  else contents.selectAll();
}
