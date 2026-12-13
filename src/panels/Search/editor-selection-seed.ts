// ⇧⌘F 带入查询的编辑器选区(VSCode search.seedWithNearestWord 关闭时的默认:只带选区,且只带单行)。
// 只认焦点在编辑区(CodeMirror / Milkdown 正文)时的选区。CodeMirror 按 state 的主选区取文档文本(VSCode
// getSelectionTextFromEditor 从 model 取):折叠占位 / 不可见字符占位等 DOM 显示文字不带入,跨折叠的选区按实际多行判断。
// Milkdown 正文(富文本,没有与 VSCode 对应的文本 model)仍取聚焦时同步到 DOM 的原生选区文字。
// 焦点在编辑器查找控件的查找框时,⇧⌘F 改从查找控件带入查找词与选项(findInFilesSeed)。
// doc 必传:命令传触发它的窗口(getCommandDocument),视图按钮传自身所在文档 —— popout 子窗触发时不读主窗残留的焦点(VSCode 取
// 获焦窗口的活动编辑器)。
// BDD: src/__tests__/workspace-search/(第 1 条)

import { EditorView } from '@codemirror/view';
import { findWidgetQueryOf, type FindWidgetQuery } from '@/panels/Editor/find-widget-model';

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

/** 焦点在编辑器且选区非空、单行 → 选区文本;否则 undefined。新建搜索编辑器用(VSCode openNewSearchEditor 只取编辑器选区)。 */
export function editorSelectionSeed(doc: Document): string | undefined {
  const root = doc.activeElement?.closest(EDITOR_ROOT_SELECTOR);
  if (!root) return undefined;
  const text = focusedSelectionText(root, doc);
  if (text === '' || /[\r\n]/.test(text)) return undefined;
  return text;
}

/**
 * ⇧⌘F(在文件中查找)带入的内容(VSCode SearchView.updateTextFromFindWidgetOrSelection):焦点在编辑器查找控件的查找框
 *(CodeMirror 查找面板 / Markdown 查找条;替换框不算,同 VSCode isFindInputFocused)→ updateTextFromFindWidget:查找框里
 * 没有选中文字(只有光标,search.seedWithNearestWord 默认关)或查找词为空 → 不带入;否则带入查找词(不转义)与区分大小写 /
 * 全字匹配 / 正则三个选项。其余情况同 editorSelectionSeed。
 */
export function findInFilesSeed(doc: Document): string | FindWidgetQuery | undefined {
  const active = doc.activeElement;
  const query = active ? findWidgetQueryOf(active) : undefined;
  if (!query) return editorSelectionSeed(doc);
  const input = active as HTMLInputElement;
  if (input.selectionStart === input.selectionEnd || query.search === '') return undefined;
  return query;
}
