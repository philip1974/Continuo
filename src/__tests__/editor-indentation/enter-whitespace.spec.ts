// 回车的缩进 / 空白只认空格与 tab(VSCode strings.getLeadingWhitespace):行首的全角空格 / NBSP 是内容,不当缩进、不被删。
// 跑在 codemirror-patched project(scripts/vite-codemirror-commands.ts 构建期修补 @codemirror/commands)。见同目录 README。
import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { bracketEnterIndent } from '../../panels/Editor/codemirror-language-config';

/** 纯文本(语言给不出缩进)里在 `|` 处回车,返回结果(`|` = 光标)。 */
function enter(doc: string, unit = '    ', extra: Extension[] = []): string {
  const at = doc.indexOf('|');
  let state = EditorState.create({
    doc: doc.slice(0, at) + doc.slice(at + 1),
    selection: EditorSelection.cursor(at),
    extensions: [bracketEnterIndent, indentUnit.of(unit), EditorState.tabSize.of(4), ...extra],
  });
  expect(insertNewlineAndIndent({ state, dispatch: (tr) => void (state = tr.state) })).toBe(true);
  const out = state.doc.toString();
  const head = state.selection.main.head;
  return out.slice(0, head) + '|' + out.slice(head);
}

describe('行首的全角空格 / NBSP 不是缩进:回车不补 ASCII 空格、不删它们', () => {
  it.each([
    ['\u3000\u3000中文段落|', '\u3000\u3000中文段落\n|'],
    ['\u3000\u3000|', '\u3000\u3000\n|'],
    ['\u3000|\u3000中文', '\u3000\n|\u3000中文'],
    ['\u00a0\u00a0abc|', '\u00a0\u00a0abc\n|'],
    ['\ufeffabc|', '\ufeffabc\n|'],
    ['  \u3000中文|', '  \u3000中文\n  |'],
  ])('%j → %j', (doc, want) => {
    expect(enter(doc)).toBe(want);
  });

  it('左括号后回车只多缩一级(全角空格不计入本行缩进)', () => {
    expect(enter('\u3000\u3000中文 (|')).toBe('\u3000\u3000中文 (\n    |');
    expect(enter('\u3000\u3000中文 (|)')).toBe('\u3000\u3000中文 (\n    |\n)');
  });

  it('空格 / tab 缩进照旧:沿用本行缩进,只有缩进的行清空,光标后的空格并进换行', () => {
    expect(enter('  ab|')).toBe('  ab\n  |');
    expect(enter('    |')).toBe('\n    |');
    expect(enter('\tab|', '\t')).toBe('\tab\n\t|');
    expect(enter('  key|   value')).toBe('  key\n  |value');
  });
});

describe('左括号后回车多缩的一级对齐到下一个缩进位(VSCode normalizeIndentation(indentation + tab))', () => {
  it.each([
    ['   abc {|', '    ', '   abc {\n    |'],
    ['    abc {|', '    ', '    abc {\n        |'],
    ['   abc {|}', '\t', '   abc {\n\t|\n   }'],
    ['      abc {|', '\t', '      abc {\n\t\t|'],
    [' a (|', '  ', ' a (\n  |'],
  ])('%j(缩进单位 %j)→ %j', (doc, unit, want) => {
    expect(enter(doc, unit)).toBe(want);
  });
});
