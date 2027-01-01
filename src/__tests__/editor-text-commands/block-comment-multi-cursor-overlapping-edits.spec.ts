// @vitest-environment jsdom
// BDD: editor-text-commands / ⇧⌥A 多选区:一个光标在注释开头(去掉这段注释),另一个选区从同一段注释的 `/*` 之后选到下一段注释末尾
//   (两端符号之间夹着结束符号 → 加一层)。后者插入 `/* ` 的位置落在前者要删除的 `/* ` 里。期望:重叠的那个选区不改(按文档顺序先到的
//   选区生效),结果是 `a b /* c */`,不能把插入与删除混在一起产出不配对的符号。VSCode:各选区的 BlockCommentCommand 改动重叠时,
//   _getLoserCursorMap 丢掉落败光标的全部改动,不会部分应用。(边界审计第 300 轮,既有:db497ee9c^ 经 CodeMirror 同样错)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { css } from '@codemirror/lang-css';
import { toggleBlockCommentAtCursor } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

describe('⇧⌥A 多选区改动重叠', () => {
  it('去注释与加注释重叠:只做先到的去注释', () => {
    const doc = '/* a */ b /* c */';
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.range(2, 16)]),
        extensions: [css(), EditorState.allowMultipleSelections.of(true)],
      }),
      parent: document.body,
    });
    forceParsing(view, doc.length, 5000);
    views.push(view);
    expect(toggleBlockCommentAtCursor(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('a b /* c */');
  });
});
