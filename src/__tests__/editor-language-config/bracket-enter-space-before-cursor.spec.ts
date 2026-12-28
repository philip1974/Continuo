// @vitest-environment jsdom
// BDD: editor-language-config / 语言给不出缩进(纯文本 / Shell / Markdown 源码)时,光标在左括号与右括号之间、左括号后隔着空白
//   (`a ( |)`、`f() { |}`、`x [ |]`)回车 → 同样拆成三行:中间行多缩一级,右括号单独一行、保持本行缩进。
//   VSCode OnEnterSupport 的括号规则:beforeEnterText 匹配 `\(\s*$`、afterEnterText 匹配 `^\s*\)` → IndentAction.IndentOutdent
//  (src/vs/editor/common/languages/supports/onEnter.ts;cursorTypeEditOperations.ts _enter 插入 '\n' + 加一级 + '\n' + 本行缩进)。
//   此前只认光标紧贴 `(|)`:右括号跟着光标落到缩进过的新行(`a ( ⏎    |)`);JS 等有语法树的语言同样场景已拆成三行。(边界审计第 304 轮)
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

/** `|` 处回车,返回 [各行, 光标所在行号(从 0 起), 光标列]。 */
async function enter(file: string, marked: string): Promise<[string[], number, number]> {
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
  const line = view.state.doc.lineAt(head);
  const out: [string[], number, number] = [view.state.doc.toString().split('\n'), line.number - 1, head - line.from];
  view.destroy();
  return out;
}

describe('语言无缩进时,左括号后隔着空白、光标后紧跟右括号:回车拆成三行', () => {
  it.each([
    ['a.txt', 'a ( |)', 'a (', ')'],
    ['a.sh', 'f() { |}', 'f() {', '}'],
    ['a.md', 'x [ |]', 'x [', ']'],
    ['a.txt', '  a {\t|}', '  a {', '  }'],
  ])('%s %j', async (file, marked, first, closing) => {
    const [lines, row, col] = await enter(file, marked);
    expect(lines).toHaveLength(3);
    expect(lines[0]!.trimEnd()).toBe(first);
    expect(lines[2]).toBe(closing);
    expect([row, col]).toEqual([1, lines[1]!.length]);
    expect(lines[1]!.trim()).toBe('');
  });
});
