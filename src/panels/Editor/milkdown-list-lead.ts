// 列表标记的版面辅助(BDD: src/__tests__/markdown-editor-style/),只改显示,不改文档:
//  - 列表项首块不是段落时的空段落:Milkdown 的 list_item 内容是 `paragraph block*`,`- # 标题` / `- > 引用` / 首块为围栏代码的项
//    解析后 schema 在首块前补一个空段落,圆点 / 序号与这行空行对齐。这里给这种空段落加类;只读预览里不显示、标记对齐首块首行
//   (GitHub / VSCode 预览里标记与首块首行对齐,项里没有这一行);编辑模式照常显示(这行可点击 / 用方向键进入、在首块前输入)。
//    隐藏与下移都在 milkdown-font-override.css。
//  - 最长有序序号(「数字 + 句点」)的字符数写到编辑区根的 --continuo-list-label-chars:放不下 24px 序号盒的序号向左伸出,
//    CSS 据此给左内边距留够位置,窄宽预览里不被滚动容器裁掉;没有有序列表时不写,版面不变。

import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';

export const LIST_LEAD_EMPTY_CLASS = 'continuo-list-lead-empty';

interface LeadState {
  set: DecorationSet;
  /** 最长有序序号的字符数(没有有序列表为 0)。 */
  labelChars: number;
}

const key = new PluginKey<LeadState>('continuoListLeadEmpty');

function build(doc: ProseNode): LeadState {
  const decos: Decoration[] = [];
  let labelChars = 0;
  doc.descendants((node, pos) => {
    if (node.isTextblock || node.isAtom) return false;
    if (node.type.name === 'ordered_list' && node.childCount > 0)
      labelChars = Math.max(labelChars, `${Number(node.attrs.order) + node.childCount - 1}.`.length);
    if (node.type.name !== 'list_item' || node.childCount < 2) return true;
    const first = node.firstChild!;
    if (first.type.name === 'paragraph' && first.content.size === 0)
      decos.push(Decoration.node(pos + 1, pos + 1 + first.nodeSize, { class: LIST_LEAD_EMPTY_CLASS }));
    return true;
  });
  return { set: DecorationSet.create(doc, decos), labelChars };
}

export function listLeadEmptyPlugin(): Plugin<LeadState> {
  return new Plugin<LeadState>({
    key,
    state: {
      init: (_config, state) => build(state.doc),
      apply: (tr, prev) => (tr.docChanged ? build(tr.doc) : prev),
    },
    props: {
      decorations: (state) => key.getState(state)!.set,
      attributes: (state): Record<string, string> => {
        const { labelChars } = key.getState(state)!;
        return labelChars ? { style: `--continuo-list-label-chars: ${labelChars}` } : {};
      },
    },
  });
}
