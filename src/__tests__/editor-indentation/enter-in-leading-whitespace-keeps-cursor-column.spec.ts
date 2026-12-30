// @vitest-environment jsdom
// BDD: editor-indentation / 光标在行首缩进里(第 1 列、缩进中间)回车:本行推下去、新行按语言重新缩进,光标留在原来的可视列
// (不超过新缩进的长度),不跳到缩进末尾。场景(JS):`if (true) {⏎  if (true) {⏎ |   return true;⏎}a}` 回车 → `…⏎⏎ |   return true;`;
// `function f() {⏎|    abc();⏎}` 回车 → 光标仍在第 1 列。此前光标落到新缩进末尾(`    |return true;`)。
// 依据:VSCode cursorTypeEditOperations.ts EnterOperation._enter(autoIndent full + 缩进规则):光标原在首个非空白之前时
// offset = min(oldEndViewColumn - normalizeIndentation(afterEnter).length, 0),ReplaceCommandWithOffsetCursorState 把光标按 offset 左移;
// VSCode 测试 cursor.test.ts「Enter should adjust cursor position when press enter in the middle of leading whitespaces 3」。(边界审计第 327 轮)
import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { ensureSyntaxTree, indentUnit } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { bracketEnterIndent } from '../../panels/Editor/codemirror-language-config';

/** JS 文档在 `|` 处回车,返回结果(`|` = 光标)。 */
function enter(doc: string, unit = '  '): string {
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

describe('行首缩进里回车:光标留在原可视列', () => {
  it('缩进中间(VSCode 测试 middle of leading whitespaces 3)', () => {
    expect(enter('if (true) {\n  if (true) {\n |   return true;\n}a}')).toBe('if (true) {\n  if (true) {\n\n |   return true;\n}a}');
    expect(enter('if (true) {\n  if (true) {\n    return true;\n  |  return true;\n}a}')).toBe(
      'if (true) {\n  if (true) {\n    return true;\n\n  |  return true;\n}a}',
    );
  });

  it('第 1 列:光标仍在第 1 列', () => {
    expect(enter('function f() {\n|    abc();\n}', '    ')).toBe('function f() {\n\n|    abc();\n}');
  });

  it('对照:缩进末尾回车,光标在新缩进末尾', () => {
    expect(enter('function f() {\n    |abc();\n}', '    ')).toBe('function f() {\n\n    |abc();\n}');
  });
});
