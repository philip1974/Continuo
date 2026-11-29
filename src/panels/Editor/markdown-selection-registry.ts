// Markdown 编辑模式(Milkdown)的「所选文本」:在终端中运行所选文本(run-in-terminal)在活动 tab 不是 CodeMirror 时取这里
//(VSCode 里 .md 也是文本编辑器,runSelectedText 照常可用)。MilkdownEditor 编辑模式视图就绪时按「编辑器组 + tab」登记。
// 本模块在启动路径上(run-in-terminal 引用),不得静态 import Milkdown:ProseMirror 视图按结构化类型使用。
// BDD: src/__tests__/terminal-run-in-terminal/

/** 读出要发往终端的文本;视图未就绪 → null。 */
export type MarkdownSelectionTextReader = () => string | null;

const readers = new Map<string, MarkdownSelectionTextReader>();

const keyOf = (tabId: string, groupId: string): string => `${groupId}\u0000${tabId}`;

/** 登记(同组同 tab 后登记者取代先登记者);返回注销函数。 */
export function registerMarkdownSelectionText(tabId: string, groupId: string, reader: MarkdownSelectionTextReader): () => void {
  const key = keyOf(tabId, groupId);
  readers.set(key, reader);
  return () => {
    if (readers.get(key) === reader) readers.delete(key);
  };
}

/** 该 tab 在组 groupId 里的 Markdown 编辑视图(没有登记:不是 Markdown 编辑模式)→ undefined。 */
export function markdownSelectionTextOf(tabId: string, groupId: string): MarkdownSelectionTextReader | undefined {
  return readers.get(keyOf(tabId, groupId));
}

// ── ProseMirror 视图上的实现(结构化类型;@milkdown/kit 非直接依赖) ──

interface PmTextNodeLike {
  readonly content: { readonly size: number };
  textBetween(from: number, to: number, blockSeparator?: string, leafText?: (node: PmLeafNodeLike) => string): string;
}

interface PmLeafNodeLike {
  readonly type: { readonly name: string; readonly spec: { readonly leafText?: (node: never) => string } };
  readonly attrs: Readonly<Record<string, unknown>>;
}

const attrText = (node: PmLeafNodeLike, name: string): string => {
  const v = node.attrs[name];
  return typeof v === 'string' ? v : '';
};

/**
 * 原子(叶)节点的文本:textBetween 不给 leafText 时只取节点 spec.leafText(Milkdown 只有硬换行定义了),行内公式等整个丢掉。
 * 行内公式(Crepe latex 的 math_inline,attrs.value)→ `$…$`(其 Markdown 源);行内 HTML(html,attrs.value)→ 原文;
 * 脚注引用(footnote_reference,attrs.label)→ `[^label]`;行内图片(image)→ alt;其它 → spec.leafText(硬换行 → 换行),没有 → 空。
 */
export function pmLeafTextForTerminal(node: PmLeafNodeLike): string {
  switch (node.type.name) {
    case 'math_inline':
      return `$${attrText(node, 'value')}$`;
    case 'html':
      return attrText(node, 'value');
    case 'footnote_reference':
      return `[^${attrText(node, 'label')}]`;
    case 'image':
      return attrText(node, 'alt');
    default:
      return (node.type.spec.leafText as ((n: PmLeafNodeLike) => string) | undefined)?.(node) ?? '';
  }
}

export interface PmSelectionTextView {
  readonly state: {
    readonly doc: PmTextNodeLike;
    readonly selection: {
      readonly from: number;
      readonly to: number;
      readonly empty: boolean;
      readonly $head: { readonly parent: PmTextNodeLike & { readonly isTextblock: boolean }; readonly parentOffset: number };
    };
  };
}

/**
 * 发往终端的文本(VSCode runSelectedText 在富文本上的近似):有选区 → 选中的纯文本(块之间换行;硬换行按其 leafText 为换行;
 * 行内公式为 `$…$`,其它原子节点见 pmLeafTextForTerminal;Markdown 标记不在其中,如列表符号 / 强调星号);无选区 → 光标所在文本块里光标所在的那一行(按硬换行 / 代码块里的换行分行),
 * 去首尾空白。光标在代码块内嵌的 CodeMirror 里时,Milkdown 代码块视图把其选区同步成 ProseMirror 选区(forwardUpdate),
 * 同样适用。光标不在文本块里(如选中了图片节点之外的空位)→ 空串。
 */
export function pmSelectionTextForTerminal(view: PmSelectionTextView): string {
  const { doc, selection } = view.state;
  if (!selection.empty) return doc.textBetween(selection.from, selection.to, '\n', pmLeafTextForTerminal);
  const { parent, parentOffset } = selection.$head;
  if (!parent.isTextblock) return '';
  const before = parent.textBetween(0, parentOffset, '\n', pmLeafTextForTerminal);
  const after = parent.textBetween(parentOffset, parent.content.size, '\n', pmLeafTextForTerminal);
  const lineEnd = after.indexOf('\n');
  return (before.slice(before.lastIndexOf('\n') + 1) + (lineEnd < 0 ? after : after.slice(0, lineEnd))).trim();
}
