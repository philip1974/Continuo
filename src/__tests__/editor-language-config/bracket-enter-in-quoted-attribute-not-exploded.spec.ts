// @vitest-environment jsdom
// BDD: editor-language-config / HTML / XML 属性值、JSX 属性字符串、YAML 引号字符串、Java 文本块里的括号也不触发回车拆成三行:
//   `<a title="( | )">`、`<a b="( |)"/>`、`<div title="( | )" />`、`k: "( | )"`、`"""\n( | )"""` 回车 → 只换行,右括号跟着光标留在新行。
//   VSCode 里这些都是 String token(string.quoted.*.html / .xml / .js / .yaml、Java string.quoted.triple),getEnterAction 经
//   IndentationContextProcessor 去掉 String token 里的括号(enterAction.ts、supports/indentationLineProcessor.ts),OnEnterSupport
//   括号规则不命中。spaceBeforeCursorBrackets 补丁按节点名 /string|comment|regexp/ 认字符串,AttributeValue / JSXAttributeValue /
//   QuotedLiteral / TextBlock 不含这些字样 → 被当成代码拆成三行。须加入 vitest.config.ts CODEMIRROR_PATCHED_INCLUDE。(边界审计第 306 轮)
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

/** `|` 处回车,返回行数与光标后的文字。 */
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

describe('引号属性值 / YAML 引号字符串 / Java 文本块里左括号后只有空白、光标后是右括号:回车不拆成三行', () => {
  it.each([
    ['a.html', '<a title="( | )">x</a>', ' )">x</a>'],
    ['a.html', "<a title='{ |}'>x</a>", "}'>x</a>"],
    ['a.xml', '<a b="( |)"/>', ')"/>'],
    ['a.jsx', 'const a = <div title="( | )" />;', ' )" />;'],
    ['a.yaml', 'k: "( | )"', ' )"'],
    ['a.yaml', "k: '[ |]'", "]'"],
    ['a.java', 'String s = """\n( | )""";', ' )""";'],
  ])('%s %j', async (file, marked, rest) => {
    const [addedLines, after] = await enter(file, marked);
    expect(addedLines).toBe(2);
    expect(after).toBe(rest);
  });
});
