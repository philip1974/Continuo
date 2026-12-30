// @vitest-environment jsdom
// BDD: editor-language-config / INI 同一行里 `[节名]` 后接 `键 = (|)`,节名里的引号不开字符串:回车把括号对拆成三行。properties 模式在
//   节头 `]` 之后照常按键值出记号(值是 `quote` 记号);VSCode ini.tmLanguage 的节头规则 `^(\[)(.*?)(\])` 整段吃掉 `[it's]`,里面的 `'`
//   不是 string.quoted.single.ini 的 begin,后面的 `( )` 是代码,OnEnter 拆成三行。现在按行首扫引号把节名里的 `'` / `"` 当成未闭合
//   字符串,回车只换行(b88d77690 引入;之前拆成三行)。须加入 vitest.config.ts CODEMIRROR_PATCHED_INCLUDE。(边界审计第 309 轮)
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

describe('INI 节名里的引号不开字符串', () => {
  it('节名含单引号:后面值里的括号对回车拆成三行', async () => {
    expect(await enter("[it's] k = (|)")).toBe("[it's] k = (\n    \n)");
  });

  it('节名含双引号:同样拆成三行', async () => {
    expect(await enter('[a"b] k = (|)')).toBe('[a"b] k = (\n    \n)');
  });
});
