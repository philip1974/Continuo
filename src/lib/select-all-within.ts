import type { KeyboardEvent } from 'react';
import { matchesHotkey } from '@/plugins/command-palette/useCommandHotkeys';

/**
 * 只读输出区(输出面板、调试控制台)里的「全选」:焦点在输出区时 mod+A(mac ⌘A,其它 Ctrl+A)只选中 `content` 的内容,
 * 拦下默认的整页全选。VSCode 输出视图 / 调试控制台:⌘A 只选中该视图的内容。事件来自输入框等可编辑元素时不管(照常全选其文本)。
 * 返回是否处理了。
 */
export function selectAllWithin(e: KeyboardEvent<HTMLElement>, content: Element | null): boolean {
  if (content === null || e.nativeEvent.isComposing || !matchesHotkey('mod+a', e.nativeEvent)) return false;
  const target = e.target as HTMLElement;
  if (target.isContentEditable || target.closest('input, textarea, select') !== null) return false;
  const selection = content.ownerDocument.getSelection();
  if (selection === null) return false;
  e.preventDefault();
  selection.selectAllChildren(content);
  return true;
}
