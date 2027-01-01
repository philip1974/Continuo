// @vitest-environment jsdom
// BDD: editor-text-commands / 去掉前面有文字的单空格块注释 `/* */`(86cabdd16 只按行首情形改,行中情形偏离 VSCode):
// - CSS 行 `a { } /* */`、光标在 9 按 ⌘/ → `a { } `、光标 6;JS 行 `a /* */ b`、光标在 4 按 ⇧⌥A → `a b`、选中 1–2。
// - 现状:第一处删除只删开始符号本身(closeStart − open.length),留下 `a { }  ` / `a   b`;86cabdd16 之前 ⌘/ 那一例与 VSCode 一致。
// - VSCode 依据:src/vs/editor/contrib/comment/browser/blockCommentCommand.ts(及 lineCommentCommand.ts _attemptRemoveBlockComment)
//   把空格算进符号(`/* ` 与 ` */`,各 3 个字符)后 new Range(…, startTokenIndex + startToken.length + 1, …, endTokenIndex + 1)
//   归一成 [closeStart, openEnd];_createRemoveBlockCommentOperations 删 [startColumn − startToken.length, startColumn) 与
//   [endColumn, endColumn + endToken.length)(超出行的部分由模型校验截掉)。同一公式在 `x/* */y` 会删掉 x 与 y:这里向外多删的字符
//   只在它是空格时删,`x/* */y` → `x y`(刻意不照搬)。(边界审计第 334 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { toggleBlockCommentAtCursor, toggleLineComment } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

function mount(doc: string, pos: number, lang: ReturnType<typeof css>): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.cursor(pos), extensions: [lang] }),
    parent: document.body,
  });
  forceParsing(view, doc.length, 5000);
  views.push(view);
  return view;
}

describe('去掉前面有文字的 `/* */`', () => {
  it('CSS ⌘/:`a { } /* */` 光标 9 → `a { } `、光标 6', () => {
    const view = mount('a { } /* */', 9, css());
    expect(toggleLineComment(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('a { } ');
    expect(view.state.selection.main.head).toBe(6);
  });
  it('JS ⇧⌥A:`a /* */ b` 光标 4 → `a b`、选中 1–2', () => {
    const view = mount('a /* */ b', 4, javascript());
    expect(toggleBlockCommentAtCursor(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('a b');
    expect([view.state.selection.main.anchor, view.state.selection.main.head]).toEqual([1, 2]);
  });
  it('紧贴文字的 `x/* */y`:不删邻近的 x、y(VSCode 会删,刻意不照搬)→ `x y`、选中中间的空格', () => {
    const view = mount('x/* */y', 4, javascript());
    expect(toggleBlockCommentAtCursor(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('x y');
    expect([view.state.selection.main.anchor, view.state.selection.main.head]).toEqual([1, 2]);
  });
});
