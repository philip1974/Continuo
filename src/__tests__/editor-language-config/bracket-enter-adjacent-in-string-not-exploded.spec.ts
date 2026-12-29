// @vitest-environment jsdom
// BDD: editor-language-config / 字符串、注释里紧贴的一对括号也不触发回车拆成三行:JS `"(|)"`、`// call(|)`,Python `"(|)"` 回车 →
//   只换行,右括号跟着光标留在新行。VSCode getEnterAction 经 IndentationContextProcessor 去掉 String / Comment token 里的括号,
//   OnEnterSupport 括号规则不命中(同隔着空白的 `"( |)"`,见 bracket-enter-in-string-comment-not-exploded)。CodeMirror
//   isBetweenBrackets 先按文本认紧贴的 `()` / `[]` / `{}`,不看语法树 → 拆成三行。须加入 vitest.config.ts CODEMIRROR_PATCHED_INCLUDE。(边界审计第 307 轮)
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

/** `|` 处回车,返回新增行数 + 1 与光标后的文字。 */
async function enter(file: string, marked: string): Promise<[number, string]> {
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
  const out: [number, string] = [view.state.doc.lines - doc.split('\n').length + 1, view.state.sliceDoc(head, view.state.doc.lineAt(head).to)];
  view.destroy();
  return out;
}

describe('字符串 / 注释里光标在紧贴的一对括号之间:回车不拆成三行', () => {
  it.each([
    ['a.js', 'const s = "(|)";', ')";'],
    ['a.js', '// call(|)', ')'],
    ['a.py', 's = "[|]"', ']"'],
  ])('%s %j', async (file, marked, rest) => {
    const [addedLines, after] = await enter(file, marked);
    expect(addedLines).toBe(2);
    expect(after).toBe(rest);
  });
});
