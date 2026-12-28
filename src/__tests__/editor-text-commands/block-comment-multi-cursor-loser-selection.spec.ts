// @vitest-environment jsdom
// BDD: editor-text-commands / ⇧⌥A 多选区改动重叠时落败的选区被去掉:光标在 `/* a */` 开头(去掉这段注释,选中 `a`),另一个选区从同一段注释
//   的 `/*` 之后选到下一段注释末尾(加一层,插入点落在前者要删的 `/* ` 里 → 落败、不改)。期望:文档 `a b /* c */`,只剩胜出选区的 `a`
//  (0–1)。VSCode CommandExecutor._innerExecuteCommands 按 _getLoserCursorMap 把落败光标从结果选区里删掉(同本目录 ⌃T 对调字符
//   「靠后的光标落败:不改、被去掉」);此前落败选区按改动映射后留下,与胜出选区并成 `a b /* c `(0–10)。(边界审计第 301 轮,
//   bb31e8deb 引入:此前改动混合应用)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { css } from '@codemirror/lang-css';
import { toggleBlockCommentAtCursor } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

describe('⇧⌥A 多选区改动重叠后的选区', () => {
  it('落败选区被去掉,只留胜出选区去注释后选中的内容', () => {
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
    expect(view.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([[0, 1]]);
  });
});
