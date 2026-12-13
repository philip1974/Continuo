// 原生消息框按钮顺序按平台 HIG 调整(Electron 不替我们排):
// - Linux(GNOME HIG)与 macOS 15 以下:取消按钮放到下标 1;Linux 再整体倒序(肯定操作在最右)
// - Windows:取消按钮放到最后
// - macOS 15+:不动
// 返回调整后的选项与 buttonIndices(调整后下标 → 调用方原下标),调用方拿到的 response 经它映射回原顺序(语义不变)。
// Ported from microsoft/vscode src/vs/platform/dialogs/electron-main/dialogMainUtils.ts massageMessageBoxOptions (MIT)。
// 刻意差异:不改按钮文字(Continuo 文案不带 && 助记符)、不补 noLink / title;调用方给了 defaultId 时沿用它(映射到调整后的
// 下标;VSCode 一律取原第一个按钮),例如「关于」的默认按钮是「确定」而非「复制」。按钮不足两个时原样返回。
import type { MessageBoxOptions } from 'electron';
import os from 'node:os';

export interface MessageBoxPlatform {
  readonly platform: NodeJS.Platform;
  /** os.release() 的主版本号(Darwin 24 = macOS 15)。 */
  readonly release: number;
}

export function hostMessageBoxPlatform(): MessageBoxPlatform {
  return { platform: process.platform, release: Number.parseInt(os.release(), 10) };
}

export function massageMessageBoxOptions(
  options: MessageBoxOptions,
  host: MessageBoxPlatform,
): { readonly options: MessageBoxOptions; readonly buttonIndices: number[] } {
  let buttons = [...(options.buttons ?? [])];
  let buttonIndices = buttons.map((_, index) => index);
  if (buttons.length < 2) return { options, buttonIndices };

  const isLinux = host.platform === 'linux';
  const useLegacyMacOSButtonOrder = host.platform === 'darwin' && host.release < 24; // macOS 15 is Darwin 24
  let defaultId = 0; // by default the first button is default button
  let cancelId = options.cancelId ?? buttons.length - 1; // by default the last button is cancel button
  const cancelButton = buttons[cancelId];

  if (isLinux || useLegacyMacOSButtonOrder) {
    // Linux: the GNOME HIG recommends the cancel button first, before the affirmative button.
    // macOS versions before 15 also require the cancel button at index 1 to preserve their native layout.
    if (typeof cancelButton === 'string' && cancelId !== 1) {
      buttons.splice(cancelId, 1);
      buttons.splice(1, 0, cancelButton);
      const cancelButtonIndex = buttonIndices[cancelId]!;
      buttonIndices.splice(cancelId, 1);
      buttonIndices.splice(1, 0, cancelButtonIndex);
      cancelId = 1;
    }
    if (isLinux) {
      buttons = buttons.reverse();
      buttonIndices = buttonIndices.reverse();
      defaultId = buttons.length - 1;
      if (typeof cancelButton === 'string') cancelId = defaultId - 1;
    }
  } else if (host.platform === 'win32') {
    // Windows: the HIG recommends [Do it]/[Don't do it]/Cancel — the cancel button last.
    if (typeof cancelButton === 'string' && cancelId !== buttons.length - 1) {
      buttons.splice(cancelId, 1);
      buttons.push(cancelButton);
      const buttonIndex = buttonIndices[cancelId]!;
      buttonIndices.splice(cancelId, 1);
      buttonIndices.push(buttonIndex);
      cancelId = buttons.length - 1;
    }
  }

  if (options.defaultId !== undefined && buttonIndices.includes(options.defaultId)) {
    defaultId = buttonIndices.indexOf(options.defaultId);
  }
  return { options: { ...options, buttons, defaultId, cancelId }, buttonIndices };
}
