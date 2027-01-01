// @vitest-environment jsdom
// BDD: editor-text-commands / 有折叠的文档里,上万个光标同时删字把各自所在行删成空行,这一次按键的折叠核对不随光标数 × 空行数增长。
// 场景:纯文本,开头一个折叠;其后 1 万行 `x`,每行行尾一个光标(⇧⌥↓ 列选 / 选中全部匹配),按一次退格,1 万行全变空行。
// 期望:耗时与改动处数同一量级(VSCode 依据:FoldingModel.update 的区域重算在输入之后异步进行,不阻塞按键)。
// 现状:每处改动都往前越过空白行找前一非空行(每处最多 1000 行),相邻光标的回走互相重叠,1 万处 × 1000 行逐行判断,
// 一次退格约 1 秒(05ed2b6f9 回归,此前只对第一处回走,约 35ms)。(边界审计第 317 轮)
import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { codeFolding, foldEffect, foldedRanges } from '@codemirror/language';
import { codeEditorTextCommands } from '../../panels/Editor/codemirror-text-commands';
import { markerAndIndentFolding } from '../../panels/Editor/codemirror-language-config';
import { cpuMs } from '../_helpers/cpu-time';

describe('上万个光标删成空行时不卡', () => {
  it('1 万个光标各删掉一行仅有的字符:一次退格 < 500ms(CPU 时间)', { timeout: 60_000 }, () => {
    const lines = 10_000;
    let state = EditorState.create({
      doc: 'a\n  b\n' + 'x\n'.repeat(lines) + 'end',
      extensions: [codeFolding(), markerAndIndentFolding, codeEditorTextCommands()],
    });
    state = state.update({ effects: foldEffect.of({ from: state.doc.line(1).to, to: state.doc.line(2).to }) }).state;
    const cursors = Array.from({ length: lines }, (_, i) => EditorSelection.cursor(state.doc.line(3 + i).to));
    state = state.update({ selection: EditorSelection.create(cursors) }).state;
    // 本机约 35ms,CI 慢机实测 256ms;回归时本机约 1 秒。
    const ms = cpuMs(() => {
      state = state.update({ changes: cursors.map((c) => ({ from: c.head - 1, to: c.head })), userEvent: 'delete.backward' }).state;
    });
    expect(state.doc.line(3).text).toBe('');
    expect(foldedRanges(state).size).toBe(1);
    expect(ms).toBeLessThan(500);
  });
});
