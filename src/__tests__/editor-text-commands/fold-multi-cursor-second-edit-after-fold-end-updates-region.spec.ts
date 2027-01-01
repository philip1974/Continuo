// @vitest-environment jsdom
// BDD: editor-text-commands / 多处改动(多光标同时打字)时,每一处改动的上一行行尾结束的折叠都随区域变化更新,不只第一处。
// 场景:纯文本(按缩进折叠)250 个两行缩进块全部折叠,文末 `x` 块(`x` / `  y`)也折叠;两个光标:文档开头与文末 `z` 行首,
// 同时打两个空格:`z` 并入 `x` 的区域,`x` 的区域变长。
// 期望:没有与首行当前区域不符的折叠(VSCode 依据:FoldingModel.update 每次改动后重算全部区域,终点变了的折叠不再按旧区间折着;
// 单光标在 `z` 行首打缩进时同样更新,见 fold-edit-after-fold-end-updates-region)。
// 现状:「终点在上一行行尾的也算」只对第一处改动生效,其余改动只核对与改动行相交的折叠;第一处之后不相交的又只核对 200 个,
// `x` 留在旧终点,并入的 `z` 显示在占位符之后(0e5458125 回归;此前从第一处改动起全部核对)。(边界审计第 316 轮)
import { describe, expect, it } from 'vitest';
import { EditorState, type StateEffect } from '@codemirror/state';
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

describe('多光标:第二处改动的上一行结束的折叠也更新', () => {
  it('250 个折叠之后的 `z` 与文档开头同时打缩进 → `x` 折叠不停在旧终点', () => {
    const blocks = 250;
    let state = EditorState.create({
      doc: 'top\n' + 'e\n  f\n'.repeat(blocks) + 'x\n  y\nz\n',
      extensions: [codeFolding(), markerAndIndentFolding, codeEditorTextCommands()],
    });
    const effects: StateEffect<unknown>[] = [];
    for (let n = 2; n <= 2 + 2 * blocks; n += 2) {
      const line = state.doc.line(n);
      const range = foldable(state, line.from, line.to);
      expect(range).not.toBeNull();
      effects.push(foldEffect.of(range!));
    }
    state = state.update({ effects }).state;
    expect(foldedRanges(state).size).toBe(blocks + 1);

    const z = state.doc.line(4 + 2 * blocks);
    expect(z.text).toBe('z');
    state = state.update({ changes: [{ from: 0, insert: '  ' }, { from: z.from, insert: '  ' }], userEvent: 'input.type' }).state;
    expect(state.doc.line(4 + 2 * blocks).text).toBe('  z');
    expect(mismatched(state)).toEqual([]);
  });
});
