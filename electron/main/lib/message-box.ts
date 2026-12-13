// 主进程原生消息框的唯一出口(VSCode dialogMainService.showMessageBox):按平台调整按钮顺序(见 message-box-order.ts),
// response 映射回调用方给的按钮下标。parent:模态于该窗口;没有 / 已销毁 → 独立对话框。
import { dialog, type BrowserWindow, type MessageBoxOptions, type MessageBoxReturnValue } from 'electron';
import { hostMessageBoxPlatform, massageMessageBoxOptions } from './message-box-order';

export async function showMessageBox(
  parent: BrowserWindow | null | undefined,
  rawOptions: MessageBoxOptions,
): Promise<MessageBoxReturnValue> {
  const { options, buttonIndices } = massageMessageBoxOptions(rawOptions, hostMessageBoxPlatform());
  const r =
    parent && !parent.isDestroyed() ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  return { ...r, response: buttonIndices[r.response] ?? r.response };
}
