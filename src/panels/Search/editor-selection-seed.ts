// ⇧⌘F 带入查询的编辑器选区(VSCode search.seedWithNearestWord 关闭时的默认:只带选区,且只带单行)。
// 只认焦点在编辑区(CodeMirror / Milkdown 正文)时的选区。CodeMirror 按 state 的主选区取文档文本(VSCode
// getSelectionTextFromEditor 从 model 取):折叠占位 / 不可见字符占位等 DOM 显示文字不带入,跨折叠的选区按实际多行判断。
// Milkdown 正文(富文本,没有与 VSCode 对应的文本 model)仍取聚焦时同步到 DOM 的原生选区文字。
// BDD: src/__tests__/workspace-search/(第 1 条)

import { EditorView } from '@codemirror/view';

const EDITOR_ROOT_SELECTOR = '.cm-editor, .ProseMirror';

/** 焦点所在编辑器的选区文本:CodeMirror → 文档文本;其它(Milkdown)→ DOM 选区文字。 */
function focusedSelectionText(root: Element, doc: Document): string {
  const view = root.matches('.cm-editor') ? EditorView.findFromDOM(root as HTMLElement) : null;
  if (view) {
    const { from, to } = view.state.selection.main;
    return view.state.sliceDoc(from, to);
  }
  return doc.getSelection()?.toString() ?? '';
}

/** 焦点在编辑器且选区非空、单行 → 选区文本;否则 undefined。 */
export function editorSelectionSeed(doc: Document = document): string | undefined {
  const root = doc.activeElement?.closest(EDITOR_ROOT_SELECTOR);
  if (!root) return undefined;
  const text = focusedSelectionText(root, doc);
  if (text === '' || /[\r\n]/.test(text)) return undefined;
  return text;
}
