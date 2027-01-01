// @vitest-environment jsdom
// BDD: editor-language-config / YAML 与 Dockerfile 回车时 increaseIndentPattern 的「末尾未闭合的 ( / {」不认字符串 / 注释里的括号:
// `- (draft`、`k: 'x: (abc`、`a: 1 # note: (see` 行尾回车新行不多缩一级。VSCode getIndentForEnter 先经
// IndentationContextProcessor 去掉 string / comment / regex 记号里的括号再测 indentationRules(YAML 普通 / 引号标量是 string.*、
// `#` 注释是 comment);`:` / `-` 结尾与流式集合的 `{` 照旧多缩一级。(边界审计第 325 轮)
import { describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state';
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

/** 在 `|` 处回车,返回结果(`|` = 光标)。 */
async function enter(file: string, marked: string): Promise<string> {
  const at = marked.indexOf('|');
  const doc = marked.slice(0, at) + marked.slice(at + 1);
  const firstLine = firstLineOf(doc);
  await languageDescriptionFor(file, firstLine)?.load();
  let state = EditorState.create({
    doc,
    selection: EditorSelection.single(at),
    extensions: [pickLanguage(file, undefined, firstLine), indentUnit.of('  '), codeEditorBasicSetup],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  insertNewlineAndIndent({ state, dispatch: (tr: Transaction) => void (state = tr.state) });
  const out = state.doc.toString();
  const head = state.selection.main.head;
  return out.slice(0, head) + '|' + out.slice(head);
}

describe('YAML / Dockerfile 回车:字符串 / 注释里的左括号不触发 increaseIndentPattern', () => {
  it.each([
    ['todo.yaml', '- (draft|', '- (draft\n|'],
    ['ci.yaml', "k: 'x: (abc|", "k: 'x: (abc\n|"],
    ['ci.yaml', 'k: "x: {abc|', 'k: "x: {abc\n|'],
    ['ci.yaml', 'a: 1 # note: (see docs|', 'a: 1 # note: (see docs\n|'],
    ['Dockerfile', '# step: (todo|', '# step: (todo\n|'],
  ])('%s %j', async (file, marked, expected) => {
    expect(await enter(file, marked)).toBe(expected);
  });

  it.each([
    ['ci.yaml', 'a:|', 'a:\n  |'],
    ['ci.yaml', 'a: {|', 'a: {\n  |'],
    ['ci.yaml', '# a:|', '# a:\n  |'],
  ])('照旧多缩一级:%s %j', async (file, marked, expected) => {
    expect(await enter(file, marked)).toBe(expected);
  });
});
