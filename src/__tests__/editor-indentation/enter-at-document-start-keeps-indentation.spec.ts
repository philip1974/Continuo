// @vitest-environment jsdom
// BDD: editor-indentation / 没有语法树缩进的语言(纯文本、INI 等旧式模式、语言给不出缩进时)里,光标在行首第 1 列回车:新行沿用本行缩进,
// 结果与这一行在文档里的位置无关。场景:`|  abc` 在第 2 行(前面一行 `x`)回车得到 `x⏎⏎  |abc`;同样一行放在第 1 行却得到 `⏎|abc`
// —— 本行的缩进被删掉。原因:@codemirror/commands insertNewlineAndIndent 把光标后的空白并进换行后按 getIndentation 补缩进,
// getIndentation 在没有解析器时(空语法树,长度 0)对文档位置 0 判成「语法树覆盖到此处」返回 0 列,而不是 null(沿用本行缩进)。
// 期望:同 enter-in-indentation-independent-of-line-position.spec.ts 的口径,同一行内容回车只取决于本行与光标列;VSCode _enter
// 在行首回车不改动本行的缩进(新行内容保持 `  abc`)。须跑在 codemirror-patched project(scripts/vite-codemirror-commands.ts)。(边界审计第 325 轮)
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

describe('行首第 1 列回车:文档首行与其它行结果相同', () => {
  it('对照:第 2 行沿用本行缩进', () => {
    // 光标留在原来的列(边界审计第 327 轮,VSCode _enter 的 offset)
    expect(enter('x\n|  abc')).toBe('x\n\n|  abc');
  });

  it.each(['|  abc', '|\tabc', '|    (abc'])('文档首行 %j 回车不丢缩进', (line) => {
    expect('x\n' + enter(line)).toBe(enter('x\n' + line));
  });
});
