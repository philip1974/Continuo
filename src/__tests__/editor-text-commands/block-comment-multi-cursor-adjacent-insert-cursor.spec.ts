// @vitest-environment jsdom
// BDD: editor-text-commands / ⇧⌥A 多选区:一个选区去注释的删除与另一个空光标加注释的插入首尾相接时,两个选区都留下。`/* a *//* b */`
//   选中 `a`(去掉第一段注释)+ 光标在两段注释之间(VSCode "force add":加一段 `/*  */`)。期望:文档 `a/*  *//* b */`,选中 `a`(0–1)
//   并且光标落在新加的 `/*  */` 两个空格之间(4)。VSCode BlockCommentCommand.computeCursorState 各自算选区;两处改动不重叠
//  (_getLoserCursorMap 首尾相接不算),两个光标都保留。此前 CodeMirror 把相接的删除与插入并成一处改动,空光标认不出自己插入的
//   `/*  */`,按映射落到删除点与前一个选区并成一个,光标丢失。(边界审计第 302 轮,既有)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { toggleBlockCommentAtCursor } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

describe('⇧⌥A 多选区:去注释的删除与加注释的插入首尾相接', () => {
  it('两个选区都留下,空光标落在新注释的两个空格之间', () => {
    const doc = '/* a *//* b */';
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: EditorSelection.create([EditorSelection.range(3, 4), EditorSelection.cursor(7)]),
        extensions: [javascript(), EditorState.allowMultipleSelections.of(true)],
      }),
      parent: document.body,
    });
    forceParsing(view, doc.length, 5000);
    views.push(view);
    expect(toggleBlockCommentAtCursor(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('a/*  *//* b */');
    expect(view.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [0, 1],
      [4, 4],
    ]);
  });
});
