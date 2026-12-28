// @vitest-environment jsdom
// BDD: editor-clipboard / 剪切:与前一个非空选区同一行的空光标仍参与「上一刀」判定(VSCode DeleteOperations.cut 的 lastCutRange
// 对每个空光标都更新,不因与前一选区同行而跳过)。例:`one\ntwo\nlast` 选中 two 的 `t`、光标在 `two|` 行尾、光标在末行 →
// two 行整行删除与选区重叠被丢弃(_getLoserCursorMap),末行光标因上一刀已到本行只删本行内容 → `one\nwo\n`(保留末行的换行)。(边界审计第 301 轮)
import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { editorCopyData } from '../../panels/Editor/codemirror-clipboard';

describe('剪切:同一行的空光标参与上一刀判定', () => {
  it('选区 + 同行空光标 + 末行空光标 → 末行只删内容,不吞前一个换行', () => {
    const state = EditorState.create({
      doc: 'one\ntwo\nlast',
      selection: EditorSelection.create([EditorSelection.range(4, 5), EditorSelection.cursor(7), EditorSelection.cursor(9)]),
      extensions: [EditorState.allowMultipleSelections.of(true)],
    });
    const copy = editorCopyData(state);
    expect(copy.text).toBe('t\nlast\n'); // 复制照 getPlainTextToCopy:同行空光标跳过
    expect(state.update({ changes: copy.cutRanges }).state.doc.toString()).toBe('one\nwo\n');
  });
});
