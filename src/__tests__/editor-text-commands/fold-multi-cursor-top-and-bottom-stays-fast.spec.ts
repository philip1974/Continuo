// @vitest-environment jsdom
// BDD: editor-text-commands / 有大量折叠时(全部折叠后),文首与文末各有一个光标同时打字,每次按键的折叠核对不随两处之间的折叠数线性增长。
// 场景:纯文本(按缩进折叠)3 万个两行缩进块全部折叠,文首与文末各放一个光标(⌥ 单击 / ⌘D 选中首尾同一单词),连续打字。
// 期望:每次按键耗时与只有一个光标时同一量级(VSCode 依据:FoldingModel.update 的区域重算在输入之后异步进行,不阻塞按键)。
// 现状:改动之后的核对窗口从第一处改动起到最后一处改动后 1000 行,首尾各一个光标时窗口覆盖全文,3 万个折叠每键逐个重算
// (约 55ms;05ed2b6f9 回归,此前只核对最近 200 个,约 2ms)。(边界审计第 317 轮)
import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState, type StateEffect } from '@codemirror/state';
import { codeFolding, foldEffect, foldedRanges } from '@codemirror/language';
import { codeEditorTextCommands } from '../../panels/Editor/codemirror-text-commands';
import { markerAndIndentFolding } from '../../panels/Editor/codemirror-language-config';

describe('首尾两个光标打字时折叠很多也不卡', () => {
  it('3 万个折叠、文首与文末各一个光标打字:每次按键 < 20ms', { timeout: 60_000 }, () => {
    const blocks = 30_000;
    let state = EditorState.create({
      doc: 'top\n' + 'a\n  b\n'.repeat(blocks) + 'end',
      extensions: [codeFolding(), markerAndIndentFolding, codeEditorTextCommands()],
    });
    const effects: StateEffect<unknown>[] = [];
    for (let i = 0; i < blocks; i++) {
      effects.push(foldEffect.of({ from: state.doc.line(2 + 2 * i).to, to: state.doc.line(3 + 2 * i).to }));
    }
    state = state.update({ effects }).state;
    expect(foldedRanges(state).size).toBe(blocks);
    const keystrokes = 10;
    const t0 = performance.now();
    for (let i = 0; i < keystrokes; i++) {
      const end = state.doc.length;
      state = state.update({
        changes: [
          { from: i, insert: 'y' },
          { from: end, insert: 'z' },
        ],
        selection: EditorSelection.create([EditorSelection.cursor(i + 1), EditorSelection.cursor(end + 2)]),
        userEvent: 'input.type',
      }).state;
    }
    const ms = (performance.now() - t0) / keystrokes;
    expect(foldedRanges(state).size).toBe(blocks);
    expect(ms).toBeLessThan(20);
  });
});
