// @vitest-environment jsdom
// BDD: editor-text-commands / mac ⌃O(VSCode lineBreakInsert)多光标落在同一段行首空白里(`  |  |x`、`|  |x`)时,每个光标各插一个换行,
//   ⌃O 之后仍是两个光标、分在不同的行。VSCode 每个光标各自一条 ReplaceCommandWithoutChangingPosition(cursorTypeEditOperations.ts
//   _enter keepPosition = true),光标数不变。此前两个光标的改动在 ChangeSet 里并成一段,两个光标都被放到这段改动的起点、合并成一个
//  (codemirror-core-editing-keys.ts lineBreakInsert 的 keep:fromA < pos <= toA → fromB)。(边界审计第 305 轮)
import { describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { indentUnit } from '@codemirror/language';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { lineBreakInsert } from '../../panels/Editor/codemirror-core-editing-keys';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

/** `|` 标各光标;按 ⌃O 后返回各光标所在行号(从 1 起)。 */
function ctrlOLines(marked: string): number[] {
  const parts = marked.split('|');
  const cursors: number[] = [];
  let doc = '';
  parts.forEach((p, i) => {
    if (i > 0) cursors.push(doc.length);
    doc += p;
  });
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))),
      extensions: [EditorState.allowMultipleSelections.of(true), codeEditorBasicSetup, indentUnit.of('    ')],
    }),
    parent: document.body,
  });
  expect(lineBreakInsert(view)).toBe(true);
  expect(view.state.doc.lines).toBe(3);
  const lines = view.state.selection.ranges.map((r) => view.state.doc.lineAt(r.head).number);
  view.destroy();
  return lines;
}

describe('⌃O 多光标在同一段行首空白里:光标不合并', () => {
  it.each(['  |  |x', '|  |x'])('%j', (marked) => {
    const lines = ctrlOLines(marked);
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toBe(lines[1]);
  });
});
