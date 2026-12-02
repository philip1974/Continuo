// 代码编辑器之外的 CodeMirror 视图(冲突比较两侧、搜索编辑器结果)跟随 editor.lineHeight / editor.lineNumbers / editor.wordWrap
// 用的共享片段(VSCode 差异编辑器两侧与搜索编辑器都是代码编辑器,沿用 editor.* 这几项;diffEditor.wordWrap 默认 inherit)。
// 行高与 CodeEditor 的 CODE_EDITOR_LAYOUT_THEME 同一来源:--wm-editor-line-height(EditorFontFromSettings 写到 <html>,字体缩放时
// useEditorFontStyle 写到编辑器容器上),自动 → CodeMirror 默认 1.4。
// BDD: src/__tests__/editor-save-conflict-compare/、src/__tests__/search-editor/、src/__tests__/font-zoom/

import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

/**
 * 行高取 --wm-editor-line-height;.cm-editor 带 cm-no-gutters(editor.lineNumbers=false)时只隐藏行号 gutter(其它 gutter 照常,
 * 同 VSCode lineNumbers: off)。模块级常量:EditorView.theme 每次调用都新增一份不卸载的 StyleModule。
 */
export const EDITOR_LINE_LAYOUT_THEME: Extension = EditorView.theme({
  '.cm-scroller': { lineHeight: 'var(--wm-editor-line-height, 1.4)' },
  '&.cm-no-gutters .cm-lineNumbers': { display: 'none !important' },
});

/** editor.lineNumbers=false → .cm-editor 带 cm-no-gutters(EDITOR_LINE_LAYOUT_THEME 据此隐藏行号)。 */
export function editorLineNumbersAttrs(show: boolean): Extension {
  return show ? [] : EditorView.editorAttributes.of({ class: 'cm-no-gutters' });
}
