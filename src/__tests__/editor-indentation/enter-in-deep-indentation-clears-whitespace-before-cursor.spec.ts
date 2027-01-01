// @vitest-environment jsdom
// BDD: editor-indentation / 光标在行首缩进里回车,光标前的空白清掉(Continuo 回车口径,同 enter-whitespace.spec.ts),与缩进有多深无关。
// 场景:纯文本 `x⏎<110 个空格>|<10 个空格>abc` 回车 → 原来那一行留下 110 个空格的尾随空白,永远不会被清掉;缩进不到 100 个字符时清掉。
// 原因:insertNewlineAndIndent 的「光标前只有空白」分支带 `from < line.from + 100` 限制(上游原样;Home / ⌫ 的同类 100 / 200 列限制
// 已按 VSCode 去掉,见 README)。依据:VSCode _enter 不限列数,留下的空白行(insertsAutoWhitespace)由 trimAutoWhitespace 在下一次
// 编辑时去掉(TextModel._pushEditOperations / trimAutoWhitespaceLines),不会永久留下尾随空白。须跑在 codemirror-patched project。(边界审计第 327 轮)
import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { bracketEnterIndent } from '../../panels/Editor/codemirror-language-config';

/** 纯文本在 `|` 处回车,返回结果文本。 */
function enter(doc: string): string {
  const at = doc.indexOf('|');
  let state = EditorState.create({
    doc: doc.slice(0, at) + doc.slice(at + 1),
    selection: EditorSelection.cursor(at),
    extensions: [bracketEnterIndent, indentUnit.of('    '), EditorState.tabSize.of(4)],
  });
  expect(insertNewlineAndIndent({ state, dispatch: (tr) => void (state = tr.state) })).toBe(true);
  return state.doc.toString();
}

describe('深缩进里回车:光标前的空白同样清掉', () => {
  it('对照:缩进 20 个字符', () => {
    expect(enter('x\n' + ' '.repeat(10) + '|' + ' '.repeat(10) + 'abc').split('\n')[1]).toBe('');
  });

  it.each([100, 110, 400])('光标前 %i 个空格', (n) => {
    expect(enter('x\n' + ' '.repeat(n) + '|' + ' '.repeat(10) + 'abc').split('\n')[1]).toBe('');
  });

  it('光标前 120 个 tab', () => {
    expect(enter('x\n' + '\t'.repeat(120) + '|\tabc').split('\n')[1]).toBe('');
  });
});
