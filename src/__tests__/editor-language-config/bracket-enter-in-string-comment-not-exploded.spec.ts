// @vitest-environment jsdom
// BDD: editor-language-config / 字符串、注释、正则里的括号不触发回车拆成三行:JS `"( |)"`、`// call( |)`、`/( |)/`,Python `"( |)"`,
//   CSS `content: "( |)"` 回车 → 只换行,右括号跟着光标留在新行,不另起一行。VSCode getEnterAction 的 beforeEnterText / afterEnterText
//   取自 IndentationContextProcessor 处理过的 token:String / RegEx / Comment token 里的括号被删掉
//  (src/vs/editor/common/languages/enterAction.ts、supports/indentationLineProcessor.ts shouldRemoveBracketsFromTokenType),
//   OnEnterSupport 括号规则因此不命中。须加入 vitest.config.ts CODEMIRROR_PATCHED_INCLUDE(@codemirror/commands 补丁
//   spaceBeforeCursorBrackets 的文本判断先于语法树判断,不看是否在字符串 / 注释里)。(边界审计第 305 轮)
import { describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { ensureSyntaxTree, indentUnit } from '@codemirror/language';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';
import { firstLineOf } from '../../panels/Editor/vscode-language-config';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

/** `|` 处回车,返回各行与光标后的文字。 */
async function enter(file: string, marked: string): Promise<[string[], string]> {
  const at = marked.indexOf('|');
  const doc = marked.slice(0, at) + marked.slice(at + 1);
  const firstLine = firstLineOf(doc);
  await languageDescriptionFor(file, firstLine)?.load();
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(at),
    extensions: [pickLanguage(file, undefined, firstLine), indentUnit.of('    '), codeEditorBasicSetup],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const view = new EditorView({ state, parent: document.body });
  expect(insertNewlineAndIndent(view)).toBe(true);
  const head = view.state.selection.main.head;
  const out: [string[], string] = [view.state.doc.toString().split('\n'), view.state.sliceDoc(head, view.state.doc.lineAt(head).to)];
  view.destroy();
  return out;
}

describe('字符串 / 注释 / 正则里左括号后隔着空白、光标后是右括号:回车不拆成三行', () => {
  it.each([
    ['a.js', 'const s = "( |)";', ')";'],
    ['a.js', '// call( |)', ')'],
    ['a.js', 'const r = /( |)/;', ')/;'],
    ['a.py', 's = "( |)"', ')"'],
    ['a.css', 'a { content: "( |)"; }', ')"; }'],
  ])('%s %j', async (file, marked, rest) => {
    const [lines, after] = await enter(file, marked);
    expect(lines).toHaveLength(2);
    expect(after).toBe(rest);
  });
});
