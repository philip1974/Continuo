// 单击打开链接的修饰键(VSCode clickLinkGesture / terminalLinkManager 的 ctrlCmd):mac 只认 ⌘,其它平台只认 Ctrl。
// macOS 上 Ctrl+单击是右键(弹菜单),不能同时打开链接。终端链接与 Markdown 源码模式共用。

import { detectPlatform, type Platform } from '@/plugins/command-palette/format-hotkey';

export function isLinkActivationModifier(
  event: Pick<MouseEvent, 'metaKey' | 'ctrlKey'>,
  platform: Platform = detectPlatform(),
): boolean {
  return platform === 'mac' ? event.metaKey : event.ctrlKey;
}
