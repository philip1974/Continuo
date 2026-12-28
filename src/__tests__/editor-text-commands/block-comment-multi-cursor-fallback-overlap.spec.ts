// @vitest-environment jsdom
// BDD: editor-text-commands / ⇧⌥A 多选区:光标在 `/* a */` 里(去掉这段注释),另一个选区从这段注释结束符号 `*/` 的 `*` 与 `/` 之间选到
//   下一行(首末行找不到成对符号 → 加一层,走 CodeMirror 的加注释)。后者在 `*/` 中间插入 `/* `,落在前者要删的 ` */` 里。期望:重叠的那个
//   选区不改(按文档顺序先到的选区生效),结果是 `a⏎b`,不能把插入与删除混在一起(`a/* ⏎b */`)。VSCode:各选区的 BlockCommentCommand
//   改动重叠时 CommandExecutor._getLoserCursorMap 丢掉落败光标的全部改动。(边界审计第 301 轮,既有:第 300 轮只给按 VSCode 找到符号
//   的选区判重叠,交给 CodeMirror 的选区不判)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { css } from '@codemirror/lang-css';
import { toggleBlockCommentAtCursor } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

describe('⇧⌥A 多选区改动重叠(加注释交给 CodeMirror 的选区)', () => {
  it('去注释与插在其结束符号中间的加注释重叠:只做先到的去注释', () => {
    const doc = '/* a */\nb';
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: EditorSelection.create([EditorSelection.cursor(3), EditorSelection.range(6, 9)]),
        extensions: [css(), EditorState.allowMultipleSelections.of(true)],
      }),
      parent: document.body,
    });
    forceParsing(view, doc.length, 5000);
    views.push(view);
    expect(toggleBlockCommentAtCursor(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('a\nb');
  });
});
