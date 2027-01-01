// @vitest-environment jsdom
// BDD: editor-indentation / 字符串里光标紧跟在左括号后、其后隔着空白是右括号(`"(|  )"`)回车:空白留在新行(右括号前的
//   `  ` 不被吞掉)。trailingSpace 补丁注释写明字符串里的空格保留;VSCode _enter 只在光标位于行首空白内时把范围延到首个非空白,
//   字符串里括号规则又不命中(IndentationContextProcessor),光标后的文字原样落到新行。trailingSpace 补丁的例外只看
//   光标前是不是左括号、光标后是不是空白 + 右括号,不看是否在字符串里 → 空格被并进换行删掉。
//   须加入 vitest.config.ts CODEMIRROR_PATCHED_INCLUDE。(边界审计第 307 轮)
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

describe('字符串里 `(|  )` 回车:右括号前的空白保留', () => {
  it.each([
    ['a.js', 'const s = "(|  )";', '  )";'],
    ['a.py', 's = "(|  )"', '  )"'],
  ])('%s %j', async (file, marked, rest) => {
    const [addedLines, after] = await enter(file, marked);
    expect(addedLines).toBe(2);
    expect(after).toBe(rest);
  });
});
