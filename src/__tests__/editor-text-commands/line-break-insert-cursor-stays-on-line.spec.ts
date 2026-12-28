// @vitest-environment jsdom
// BDD: editor-text-commands / mac ⌃O(VSCode lineBreakInsert = EnterOperation._enter(keepPosition = true))插入换行后光标仍留在原来那一行:
//   光标前只有缩进(`  |x`、`    |`)或光标紧跟在左括号后的空格之后(JS `function f() { |}`)时,回车逻辑把光标前的空白一并替换掉,
//   光标此前被映射到插入内容的末尾 —— 跑到下一行 / 第三行。VSCode ReplaceCommandWithoutChangingPosition 光标不动;本仓库的约定是
//   空白被删时光标落在原行的删除处(codemirror-core-editing-keys.ts 注释「光标落在行首」)。(边界审计第 304 轮)
import { describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { forceParsing, indentUnit } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { lineBreakInsert } from '../../panels/Editor/codemirror-core-editing-keys';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

/** `|` 标光标;按 ⌃O 后返回带 `|` 的结果。 */
function ctrlO(marked: string, lang: Extension[] = []): string {
  const at = marked.indexOf('|');
  const view = new EditorView({
    state: EditorState.create({
      doc: marked.slice(0, at) + marked.slice(at + 1),
      selection: EditorSelection.cursor(at),
      extensions: [codeEditorBasicSetup, indentUnit.of('    '), ...lang],
    }),
    parent: document.body,
  });
  forceParsing(view, view.state.doc.length, 5000);
  expect(lineBreakInsert(view)).toBe(true);
  const out = view.state.doc.toString();
  const head = view.state.selection.main.head;
  view.destroy();
  return out.slice(0, head) + '|' + out.slice(head);
}

describe('⌃O 后光标留在原来那一行(光标前的空白被换行替换时)', () => {
  it('光标前只有缩进:光标在原行行首,不跳到新行', () => {
    expect(ctrlO('  |x')).toBe('|\n  x');
    expect(ctrlO('    |')).toBe('|\n    ');
  });

  it('JS 左括号后的空格之后、右括号之前:光标留在左括号所在行,不跳到右括号那一行', () => {
    expect(ctrlO('function f() { |}', [javascript()])).toBe('function f() {|\n    \n}');
  });
});
