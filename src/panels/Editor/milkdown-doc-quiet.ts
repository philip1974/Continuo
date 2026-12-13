// Markdown 编辑视图「文档改完静止了」的触发(上抛 store 的时机,见 MilkdownEditor 的 onQuiet):进撤销栈的文档变化后静止
// `delayMs` 到点,与 @milkdown/plugin-listener 的防抖同口径。不用 listener 的 updated:它只在文档与它上次到点时不同才触发,
// 却看不到不进撤销栈的外部套用(别组同步)、防抖又会合并 —— 还原后 200ms 内 ⌘Z、别组同步改回后再输入同样内容,文档都回到
// 它记下的样子而不触发,输入不上抛、tab 不脏。有无改动由调用方按自己的基线判定。BDD: src/__tests__/editor-revert-file/
import type { MilkdownPlugin } from '@milkdown/kit/ctx';
import { Plugin } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';

export function milkdownDocQuiet(onQuiet: () => void, delayMs: number): MilkdownPlugin {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const fire = (): void => {
    timer = null;
    onQuiet();
  };
  return $prose(
    () =>
      new Plugin({
        state: {
          init: () => null,
          apply: (tr, value) => {
            if (tr.docChanged && tr.getMeta('addToHistory') !== false) {
              if (timer !== null) clearTimeout(timer);
              timer = setTimeout(fire, delayMs);
            }
            return value;
          },
        },
        view: () => ({
          destroy: () => {
            if (timer !== null) clearTimeout(timer);
            timer = null;
          },
        }),
      }),
  );
}
