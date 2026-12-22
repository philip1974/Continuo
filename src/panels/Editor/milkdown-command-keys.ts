// 编辑器类命令的快捷键压过 ProseMirror / Milkdown 自带键表(同 CodeMirror 的 editorCommandKeysFirst;VSCode 快捷键先于编辑器输入处理):
// 用户把「切换预览」「查找」等编辑器类命令改绑到 ⇧Enter 等 Milkdown 自己处理的键时,ProseMirror 不处理,交给全局分发执行命令
//(此前插入硬换行、命令不执行)。handleDOMEvents 返回 true 时 ProseMirror 跳过自己的按键处理且不 preventDefault。
// BDD: src/__tests__/editor-text-commands/
import { $prose } from '@milkdown/kit/utils';
import { Plugin } from '@milkdown/kit/prose/state';
import { coApp } from '@/plugins/co-app';
import { yieldEditorKeyToCommand } from '@/plugins/command-palette/useCommandHotkeys';

export function milkdownCommandKeysPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        keydown: (_view, e) => yieldEditorKeyToCommand(e, coApp.commands.getAll()),
      },
    },
  });
}

export const milkdownCommandKeysFirst = $prose(() => milkdownCommandKeysPlugin());
