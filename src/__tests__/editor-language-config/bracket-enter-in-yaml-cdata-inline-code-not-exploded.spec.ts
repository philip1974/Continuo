// @vitest-environment jsdom
// BDD: editor-language-config / YAML 普通 / 块标量、XML CDATA、Markdown 行内代码、INI 引号值里的括号也不触发回车拆成三行:
//   `k: ( | )`、`- a( | )`、`k: >\n  f( | )`、`<![CDATA[( | )]]>`、`` x `f( | )` y ``、`k = "( | )"` 回车 → 只换行,右括号跟着光标
//   留在新行。VSCode 里这些都是 String token(string.unquoted.plain.out.yaml / string.unquoted.block.yaml、string.unquoted.cdata.xml、
//   markup.inline.raw.string.markdown、string.quoted.double.ini),getEnterAction 经 IndentationContextProcessor 去掉 String token
//   里的括号,OnEnterSupport 括号规则不命中。spaceBeforeCursorBrackets 补丁的节点名列表(string|comment|regexp|attributevalue|
//   quotedliteral|textblock)不含 lezer 的 Literal / BlockLiteralContent / Cdata / InlineCode 与 legacy ini 的 quote → 被当成代码
//   拆成三行(0ca0869b8 之前只换行)。须加入 vitest.config.ts CODEMIRROR_PATCHED_INCLUDE。(边界审计第 307 轮)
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

describe('VSCode 视为字符串的 YAML 标量 / CDATA / 行内代码 / INI 引号值里左括号后只有空白、光标后是右括号:回车不拆成三行', () => {
  it.each([
    ['a.yaml', 'k: ( | )', ' )'],
    ['a.yaml', '- a( | )', ' )'],
    ['a.yaml', 'k: >\n  f( | )', ' )'],
    ['a.xml', '<![CDATA[( | )]]>', ' )]]>'],
    ['a.md', 'x `f( | )` y', ' )` y'],
    ['a.ini', 'k = "( | )"', ' )"'],
  ])('%s %j', async (file, marked, rest) => {
    const [addedLines, after] = await enter(file, marked);
    expect(addedLines).toBe(2);
    expect(after).toBe(rest);
  });
});
