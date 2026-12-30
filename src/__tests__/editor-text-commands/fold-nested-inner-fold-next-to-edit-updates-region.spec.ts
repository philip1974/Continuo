// @vitest-environment jsdom
// BDD: editor-text-commands / 嵌套折叠(内层 `b` 折叠后外层 `a` 也折叠)紧挨着改动、其后还有很多折叠时,内层折叠同样随区域变化更新。
// 场景:纯文本(按缩进折叠)`a` 下嵌 `b`,两者都折叠;之后 250 个两行缩进块全部折叠。在紧跟其后的 `d` 行首打 4 个空格:
// `d` 并入 `a` 和 `b` 的区域,两个折叠区域都变长。
// 期望:没有与首行当前区域不符的折叠(VSCode 依据:FoldingModel.update 每次改动后重算全部区域,终点变了的折叠不再按旧区间折着)。
// 现状:不相交的折叠只核对「最近 200 个」,但 RangeSet.between 先遍历完第一层(不重叠的折叠)再到嵌套层,内层 `b` 在第二层,
// 预算被其后 200 个折叠用完,紧挨改动的 `b` 反而没核对,留在旧终点(0e5458125 回归;此前全部核对)。(边界审计第 316 轮)
import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState, type StateEffect } from '@codemirror/state';
import { codeFolding, foldEffect, foldable, foldedRanges } from '@codemirror/language';
import { codeEditorTextCommands } from '../../panels/Editor/codemirror-text-commands';
import { markerAndIndentFolding } from '../../panels/Editor/codemirror-language-config';

/** 首行当前区域终点与折叠终点不一致的折叠(行号)。 */
function mismatched(state: EditorState): number[] {
  const out: number[] = [];
  foldedRanges(state).between(0, state.doc.length, (from, to) => {
    const line = state.doc.lineAt(from);
    const now = foldable(state, line.from, line.to);
    if (!now || now.to !== to) out.push(line.number);
  });
  return out;
}

describe('嵌套折叠紧挨改动 → 内层也更新', () => {
  it('`a` / `b` 都折叠、其后 250 个折叠;`d` 打缩进并入 → 没有停在旧终点的折叠', () => {
    const blocks = 250;
    let state = EditorState.create({
      doc: 'top\n' + 'a\n  b\n    c\nd\n' + 'e\n  f\n'.repeat(blocks),
      extensions: [codeFolding(), markerAndIndentFolding, codeEditorTextCommands()],
    });
    const effects: StateEffect<unknown>[] = [];
    // 先折内层 `b`(第 3 行),再折外层 `a`(第 2 行),再折其后所有块
    for (const n of [3, 2, ...Array.from({ length: blocks }, (_, i) => 6 + 2 * i)]) {
      const line = state.doc.line(n);
      const range = foldable(state, line.from, line.to);
      expect(range).not.toBeNull();
      effects.push(foldEffect.of(range!));
    }
    state = state.update({ effects }).state;
    expect(foldedRanges(state).size).toBe(blocks + 2);
    expect(mismatched(state)).toEqual([]);

    const d = state.doc.line(5);
    state = state.update({ changes: { from: d.from, insert: '    ' }, selection: EditorSelection.cursor(d.from + 4), userEvent: 'input.type' }).state;
    expect(state.doc.line(5).text).toBe('    d');
    expect(mismatched(state)).toEqual([]);
  });
});
