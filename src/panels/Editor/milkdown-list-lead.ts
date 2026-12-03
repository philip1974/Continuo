// 列表项首块不是段落时的空段落(BDD: src/__tests__/markdown-editor-style/)。
//
// Milkdown 的 list_item 内容是 `paragraph block*`:`- # 标题` / `- > 引用` / 首块为围栏代码的项解析后,schema 在首块前补一个
// 空段落 —— 圆点 / 序号与这个看不见的空行对齐,首块文字落在下面约一行再加标题外边距处(GitHub / VSCode 预览里标记与首块首行
// 对齐,项里没有这一行)。这里给这种空段落加类不显示(milkdown-font-override.css),标记按首块类型对齐其首行;光标移进它里面
// (收起的选区,经事务设置 —— 打开文档时默认停在文首的选区不算)时照常显示,否则光标看不见。只改显示,不改文档。

import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';

export const LIST_LEAD_EMPTY_CLASS = 'continuo-list-lead-empty';

interface LeadState {
  set: DecorationSet;
  /** 选区是否被事务设置过(之前是打开时的默认选区)。 */
  moved: boolean;
}

const key = new PluginKey<LeadState>('continuoListLeadEmpty');

function build(doc: ProseNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock || node.isAtom) return false;
    if (node.type.name !== 'list_item' || node.childCount < 2) return true;
    const first = node.firstChild!;
    if (first.type.name === 'paragraph' && first.content.size === 0)
      decos.push(Decoration.node(pos + 1, pos + 1 + first.nodeSize, { class: LIST_LEAD_EMPTY_CLASS }));
    return true;
  });
  return DecorationSet.create(doc, decos);
}

export function listLeadEmptyPlugin(): Plugin<LeadState> {
  // 只读预览没有光标:恢复位置等设到这里的选区也不显示(读 view.editable:ProseMirror 先更新它再算装饰)
  let view: EditorView | null = null;
  return new Plugin<LeadState>({
    key,
    state: {
      init: (_config, state) => ({ set: build(state.doc), moved: false }),
      apply: (tr, prev) => ({
        set: tr.docChanged ? build(tr.doc) : prev.set,
        moved: prev.moved || tr.selectionSet,
      }),
    },
    view: (v) => {
      view = v;
      return { destroy: () => void (view = null) };
    },
    props: {
      decorations: (state) => {
        const { set, moved } = key.getState(state)!;
        const { empty, head } = state.selection;
        if (!moved || !empty || !view?.editable) return set;
        const caret = set.find(head, head).filter((d) => d.from < head && head < d.to);
        return caret.length ? set.remove(caret) : set;
      },
    },
  });
}
