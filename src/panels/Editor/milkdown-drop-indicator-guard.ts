// Crepe 拖放指示线(@milkdown/plugin-cursor → prosemirror-drop-indicator 0.1.x)的两处修正:
//
// 1. 只在整块拖动时接管落点。上游 `dropIndicatorPlugin` 以 `onDrag: () => true` 建指示线插件,它的 handleDrop 对所有拖放都挑最近的
//    块边界插入:拖动选中的文字落到块与块之间(拖到段落文字里 → 新开一段 / 列表项,紧凑列表变松散;拖到标题末尾 → 文件开头)。
//    换成同一插件、`onDrag` 只认整块拖动 —— `view.dragging.node` 是块节点的 NodeSelection(@milkdown/plugin-block 的块手柄、
//    ProseMirror 拖动选中的块节点);拖进别的编辑器时看源编辑器的 view.dragging。其余拖放(选中文字、行内节点、外部拖来的文字)
//    不显示块间线,drop 交还 ProseMirror 默认落点(`dropPoint`,插在放下处)。上游 Milkdown 7.23.1 / prosemirror-drop-indicator 0.1.4 未改。
//    BDD: src/__tests__/milkdown-drag-drop/
// 2. 指示线在 drop / dragleave / dragend 时排一个 30ms 计时器,到点 `ctx.set(dropIndicatorState, null)`;它的视图 destroy
//    不清这个计时器(0.1.4 仍未修)。放下即销毁编辑器很常见 —— 资源管理器拖文件放到 Markdown 编辑视图 = 打开该文件、编辑器重挂;
//    拖动中关 tab / 切模式 —— 销毁时 dropIndicatorState 已被移除,计时器到点抛「Context "dropIndicatorState" not found」未处理异常。
//    销毁后把该 slice 补回(只剩一个无人订阅的值,ctx 随编辑器一并丢弃),迟到的 set 成为空操作。
//    BDD: src/__tests__/explorer-drag-out/(editor-content-drop.spec)
import type { Editor } from '@milkdown/kit/core';
import type { MilkdownPlugin } from '@milkdown/kit/ctx';
import { dropIndicatorPlugin, dropIndicatorState } from '@milkdown/kit/plugin/cursor';
import { Plugin, type NodeSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { createDropIndicatorPlugin } from 'prosemirror-drop-indicator';

/** 挂着的 Markdown 编辑视图:拖进别的编辑器时,拖动的来源在它们之中。 */
const liveViews = new Set<EditorView>();

/** 是否正在整块拖动(任一编辑视图的 view.dragging 带块节点的 NodeSelection)。 */
function draggingBlock(): boolean {
  for (const view of liveViews) {
    const node = (view.dragging as { node?: NodeSelection } | null)?.node;
    if (node?.node.isBlock) return true;
  }
  return false;
}

const blockDropIndicatorPlugin = $prose((ctx) => {
  const inner = createDropIndicatorPlugin({
    onShow: (options) => ctx.set(dropIndicatorState.key, options),
    onHide: () => ctx.set(dropIndicatorState.key, null),
    onDrag: draggingBlock,
  });
  const { view: innerView, props } = inner.spec;
  const innerDrop = props!.handleDrop!;
  const plugin: Plugin = new Plugin({
    ...inner.spec,
    view(view) {
      liveViews.add(view);
      const pluginView = innerView!(view);
      return {
        ...pluginView,
        destroy() {
          liveViews.delete(view);
          pluginView.destroy?.();
        },
      };
    },
    props: {
      ...props,
      // 指示线按坐标缓存落点:放下处与上次整块拖动的最后位置重合时仍可能返回旧落点,drop 时再判一次
      handleDrop(view, event, slice, moved) {
        return draggingBlock() && innerDrop.call(plugin, view, event, slice, moved) === true;
      },
    },
  });
  return plugin;
});

/** 换掉 Crepe 光标特性里的指示线插件(见文件头 1)。在 `crepe.create()` 之前调用。 */
export function installBlockDropIndicator(editor: Editor): void {
  void editor.remove(dropIndicatorPlugin);
  editor.use(blockDropIndicatorPlugin);
}

export const dropIndicatorDestroyGuard: MilkdownPlugin = (ctx) => () => async () => {
  // 各插件的清理同步依次执行;等它们(含移除 dropIndicatorState 的那个)跑完再补
  await Promise.resolve();
  if (!ctx.isInjected(dropIndicatorState.key)) ctx.inject(dropIndicatorState.key);
};
