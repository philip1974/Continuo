// @vitest-environment jsdom
// BDD: editor-text-commands / mac ⌃T 多光标:第 1 行只有一个多码元字形簇(如 👍)、一个光标在其行尾,另一个光标在第 2 行行首 ——
//   VSCode TransposeLettersAction 只按码元判断「第 1 行单字符」(column === 2 && lastColumn === 2),👍 占 2 个码元 → 不跳过,
//   照样推一个原样替换 [0, 2) 的 ReplaceCommand;它与第 2 行行首光标的对调范围 [0, 3) 重叠,按 _getLoserCursorMap
//   靠后的光标落败(Continuo 按文档顺序定胜负,见 README)→ 文档不变、第 2 行行首光标被去掉。
//   现状:行尾光标被直接跳过、不参与胜负,第 2 行行首光标对调了换行与 👍 → 文档变成 `⏎👍`。(边界审计第 341 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { transposeLetters } from '../../panels/Editor/codemirror-transpose';

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

describe('mac ⌃T:第 1 行单个多码元字形簇的行尾光标仍参与重叠胜负(VSCode)', () => {
  it('👍| 与第 2 行行首光标:文档不变,靠后的光标落败被去掉', () => {
    view = new EditorView({
      state: EditorState.create({
        doc: '👍\n',
        selection: EditorSelection.create([EditorSelection.cursor(2), EditorSelection.cursor(3)]),
        extensions: EditorState.allowMultipleSelections.of(true),
      }),
    });
    expect(transposeLetters(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('👍\n');
    expect(view.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([[2, 2]]);
  });
});
