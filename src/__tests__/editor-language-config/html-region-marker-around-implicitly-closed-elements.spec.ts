// @vitest-environment jsdom
// BDD: editor-language-config / HTML 里 `<!-- #region -->` … `<!-- #endregion -->` 夹在省略了结束标签的 `<li>` / `<p>` 之间(HTML
// 允许省略,下一个同类开始标签隐式结束上一个)。期望:标记行仍可折叠成整个区域。VSCode:html 折叠(htmlFolding)只在遇到匹配的
// 结束标签时给元素区间,隐式结束的 `<li>` 不成区间,region 注释单独入栈、照样成区域;不会因起点落在隐式结束的元素里而丢掉区域。
// (边界审计第 299 轮,2b92b7ef1 引入)
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree, foldable } from '@codemirror/language';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';

describe('editor-language-config / HTML 标记折叠与隐式结束的元素', () => {
  it.each([
    ['<ul>\n  <li>a\n  <!-- #region -->\n  <li>b\n  <!-- #endregion -->\n</ul>\n', 3, 5],
    ['<div>\n  <p>a\n  <!-- #region -->\n  <p>b\n  <!-- #endregion -->\n</div>\n', 3, 5],
  ])('%j:region 行可折叠', async (doc, startLine, endLine) => {
    await languageDescriptionFor('a.html')?.load();
    const state = EditorState.create({ doc, extensions: [codeEditorBasicSetup, pickLanguage('a.html')] });
    ensureSyntaxTree(state, state.doc.length, 5000);
    const start = state.doc.line(startLine);
    expect(foldable(state, start.from, start.to)).toEqual({ from: start.to, to: state.doc.line(endLine).to });
  });
});
