// @vitest-environment jsdom
// BDD: editor-text-commands / 有折叠时,在一长串空白行之后打字,每次按键的折叠核对不随空白行数线性增长。
// 场景:纯文本(按缩进折叠)开头一个折叠,其后 100 万个空行,在文档末尾连续打字。
// 期望:每次按键只核对受影响的折叠,耗时与在非空行后打字同一量级(VSCode 依据:FoldingModel.update 的区域重算在
// 输入之后异步进行,不阻塞按键)。现状:核对起点逐行往前越过改动前的所有空白行,100 万空行时每次按键约 200ms。(边界审计第 314 轮)
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { codeFolding, foldEffect, foldedRanges } from '@codemirror/language';
import { codeEditorTextCommands } from '../../panels/Editor/codemirror-text-commands';
import { markerAndIndentFolding } from '../../panels/Editor/codemirror-language-config';

function msPerKeystroke(blankLines: number): number {
  let state = EditorState.create({
    doc: 'a\n  b\nc\n' + '\n'.repeat(blankLines) + 'x',
    extensions: [codeFolding(), markerAndIndentFolding, codeEditorTextCommands()],
  });
  state = state.update({ effects: foldEffect.of({ from: 1, to: 5 }) }).state;
  const keystrokes = 20;
  const t0 = performance.now();
  for (let i = 0; i < keystrokes; i++) {
    const end = state.doc.length;
    state = state.update({ changes: { from: end, insert: 'y' }, selection: { anchor: end + 1 }, userEvent: 'input.type' }).state;
  }
  const ms = (performance.now() - t0) / keystrokes;
  expect(foldedRanges(state).size).toBe(1);
  return ms;
}

describe('空白行很多时打字不卡', () => {
  it('100 万空行之后打字:每次按键 < 20ms', () => {
    expect(msPerKeystroke(1_000_000)).toBeLessThan(20);
  });
});
