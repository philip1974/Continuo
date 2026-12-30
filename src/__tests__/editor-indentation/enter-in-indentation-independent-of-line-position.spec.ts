// @vitest-environment jsdom
// BDD: editor-indentation / 光标在行首缩进里(光标前只有空格 / tab、光标后有内容)回车,结果与这一行在文档里的位置无关。
// 场景:`  |abc` 回车 —— 在第 1 行得到 `⏎  |abc`(光标前的空白被清掉,同 enter-whitespace.spec.ts「行首缩进里回车并进换行」、
// codemirror-core-editing-keys 注释所记的 Continuo 回车口径);同样一行放在第 2 行(前面只多一行 `x`)却得到 `x⏎  ⏎  |abc`,上面留下尾随空白。
// 原因:insertNewlineAndIndent 判断「光标前只有空白」时用 line.text.slice(0, from) —— from 是文档绝对位置,不是行内偏移,行越靠后
// 截到的光标后文字越多,一碰到非空白就不清(上游 @codemirror/commands 原样如此,blankBefore 补丁沿用了这个写法)。
// 期望:同一行内容回车,结果只取决于本行与光标列(VSCode _enter 只看本行与光标位置,与行在文档中的位置无关)。
// 跑在 codemirror-patched project(scripts/vite-codemirror-commands.ts 修补 @codemirror/commands)。(边界审计第 324 轮)
import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { bracketEnterIndent } from '../../panels/Editor/codemirror-language-config';

/** 在 `|` 处回车,返回结果(`|` = 光标)。 */
function enter(doc: string): string {
  const at = doc.indexOf('|');
  let state = EditorState.create({
    doc: doc.slice(0, at) + doc.slice(at + 1),
    selection: EditorSelection.cursor(at),
    extensions: [bracketEnterIndent, indentUnit.of('    '), EditorState.tabSize.of(4)],
  });
  expect(insertNewlineAndIndent({ state, dispatch: (tr) => void (state = tr.state) })).toBe(true);
  const out = state.doc.toString();
  const head = state.selection.main.head;
  return out.slice(0, head) + '|' + out.slice(head);
}

describe('光标在行首缩进里回车:与行在文档中的位置无关', () => {
  it('第 1 行:光标前的空白清掉', () => {
    expect(enter('  |abc')).toBe('\n  |abc');
    // 光标不越过原来的可视列(tab 后是第 4 列 = 新缩进末尾;边界审计第 327 / 328 轮,VSCode _enter 的 offset)
    expect(enter('\t|abc')).toBe('\n    |abc');
  });

  it.each([
    ['x\n', '  |abc'],
    ['x\n', '\t|abc'],
    ['xxxxxxxx\n', '  |  abc'],
    ['function f() {\n', '  |return 1;'],
  ])('前面有 %j 的行 %j 与放在第 1 行时结果相同', (prefix, line) => {
    expect(enter(prefix + line)).toBe(prefix + enter(line));
  });
});
