// @vitest-environment jsdom
// BDD: editor-indentation / 行首缩进里回车,光标留在原来的「可视列」而不是原来的字符偏移(缩进里混着 tab 与空格时两者不同):
// - 空格缩进(indentUnit 4 空格、tabSize 4):`function f() {⏎\t|\tabc();⏎}` 回车 → 新行缩进 4 个空格,光标在可视列 4
//   = 缩进末尾(`    |abc();`),不是字符偏移 1(` |   abc();`)。
// - tab 缩进(indentUnit tab):`if (a) {⏎\tif (b) {⏎  |      abc();⏎\t}⏎}`(光标在可视列 2)回车 → 新缩进两个 tab,光标在第 1 个 tab 后
//   (ceil(2 / 4) = 1),不是第 2 个之后。
// 依据:VSCode cursorTypeEditOperations.ts EnterOperation._enter:oldEndViewColumn = visibleColumnFromColumn(光标);
// !insertSpaces 时 oldEndViewColumn = ceil(oldEndViewColumn / indentSize);offset = min(oldEndViewColumn − normalizeIndentation(afterEnter).length, 0)。(边界审计第 328 轮)
import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { ensureSyntaxTree, indentUnit } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { bracketEnterIndent } from '../../panels/Editor/codemirror-language-config';

/** JS 文档在 `|` 处回车,返回结果(`|` = 光标)。 */
function enter(doc: string, unit: string): string {
  const at = doc.indexOf('|');
  let state = EditorState.create({
    doc: doc.slice(0, at) + doc.slice(at + 1),
    selection: EditorSelection.cursor(at),
    extensions: [javascript(), bracketEnterIndent, indentUnit.of(unit), EditorState.tabSize.of(4)],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  expect(insertNewlineAndIndent({ state, dispatch: (tr) => void (state = tr.state) })).toBe(true);
  const out = state.doc.toString();
  const head = state.selection.main.head;
  return out.slice(0, head) + '|' + out.slice(head);
}

describe('行首缩进里回车:按可视列留在原处', () => {
  it('空格缩进里光标前是 tab:按可视列 4 算', () => {
    expect(enter('function f() {\n\t|\tabc();\n}', '    ')).toBe('function f() {\n\n    |abc();\n}');
  });

  it('tab 缩进里光标前是空格:可视列换算成 tab 个数(向上取整)', () => {
    expect(enter('if (a) {\n\tif (b) {\n  |      abc();\n\t}\n}', '\t')).toBe('if (a) {\n\tif (b) {\n\n\t|\tabc();\n\t}\n}');
  });
});
