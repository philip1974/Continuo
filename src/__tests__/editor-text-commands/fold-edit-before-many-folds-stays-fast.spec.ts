// @vitest-environment jsdom
// BDD: editor-text-commands / 有大量折叠时(全部折叠后),在它们之前打字,每次按键的折叠核对不随其后的折叠数线性增长。
// 场景:纯文本(按缩进折叠)3 万个两行缩进块全部折叠,在文档开头连续打字。
// 期望:每次按键耗时与没有折叠时同一量级(VSCode 依据:FoldingModel.update 的区域重算在输入之后异步进行,不阻塞按键)。
// 现状:核对从第一处改动起到文末的所有折叠,每个都重新算一次可折叠区域,3 万个折叠时每次按键约 45ms(引入于 93956a8e2)。(边界审计第 315 轮)
import { describe, expect, it } from 'vitest';
import { EditorState, type StateEffect } from '@codemirror/state';
import { codeFolding, foldEffect, foldedRanges } from '@codemirror/language';
import { codeEditorTextCommands } from '../../panels/Editor/codemirror-text-commands';
import { markerAndIndentFolding } from '../../panels/Editor/codemirror-language-config';

describe('折叠很多时打字不卡', () => {
  it('3 万个折叠之前打字:每次按键 < 20ms', { timeout: 60_000 }, () => {
    const blocks = 30_000;
    let state = EditorState.create({
      doc: 'top\n' + 'a\n  b\n'.repeat(blocks),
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
      state = state.update({ changes: { from: i, insert: 'y' }, selection: { anchor: i + 1 }, userEvent: 'input.type' }).state;
    }
    const ms = (performance.now() - t0) / keystrokes;
    expect(foldedRanges(state).size).toBe(blocks);
    expect(ms).toBeLessThan(20);
  });
});
