// @vitest-environment jsdom
// BDD: editor-language-config / INI 值里的括号是不是在字符串里,按引号是否配对判断,不按整段值的首尾:`k = "a" (|) "b"` 两段字符串之间
//   的括号是代码,回车拆成三行;`k = "a=(|)"` 括号在引号里,回车只换行。VSCode ini.tmLanguage 的 string.quoted.double / single.ini 是行内
//   任意位置的 begin/end 配对(`"a"`、`"b"` 各是一段字符串),IndentationContextProcessor 只去掉 String token 里的括号。旧式 properties
//   模式的值记号 `quote` 在 `=` / `:` 处断开、首尾看整段:`"a" ( ) "b"` 首尾都是引号被当成一段字符串,`"a=( )"` 被 `=` 断成 `( )"` 认不出。
//   须加入 vitest.config.ts CODEMIRROR_PATCHED_INCLUDE。(边界审计第 308 轮)
import { describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { ensureSyntaxTree, indentUnit } from '@codemirror/language';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

/** `|` 处回车,返回回车后的整篇文字。 */
async function enter(marked: string): Promise<string> {
  const at = marked.indexOf('|');
  const doc = marked.slice(0, at) + marked.slice(at + 1);
  await languageDescriptionFor('a.ini')?.load();
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(at),
    extensions: [pickLanguage('a.ini'), indentUnit.of('    '), codeEditorBasicSetup],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const view = new EditorView({ state, parent: document.body });
  expect(insertNewlineAndIndent(view)).toBe(true);
  const out = view.state.doc.toString();
  view.destroy();
  return out;
}

describe('INI 值里回车拆括号按引号配对认字符串', () => {
  it('两段引号字符串之间的括号是代码:拆成三行', async () => {
    expect(await enter('k = "a" (|) "b"')).toBe('k = "a" (\n    \n) "b"');
  });

  it('引号里 `=` 之后的括号仍在字符串里:只换行', async () => {
    expect(await enter('k = "a=(|)"')).toBe('k = "a=(\n    )"');
  });
});
