// @vitest-environment jsdom
// BDD: editor-text-commands / ⇧⌥A 去掉只夹一个空格的块注释 `/* */`:
// - 光标在 `/* */` 里按 ⇧⌥A → 留下 ` `、选中这个空格(锚点 0、光标 1),不应整段删成空行。
// - 现状:开始符号后的空格与结束符号前的空格是同一个,被当成「整段空注释」一处删掉,文档变空、光标在 0。
// - VSCode 依据:src/vs/editor/contrib/comment/browser/blockCommentCommand.ts _createOperationsForBlockComment 把 `/* ` 与 ` */`
//   各自算上这个空格,new Range(1, 4, 1, 3) 归一成非空区间 → _createRemoveBlockCommentOperations 两处删除(删 `/*` 与 `*/`),
//   computeCursorState 两处反向编辑 → 选区 = 第一处之后 – 第二处之前。(边界审计第 333 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { toggleBlockCommentAtCursor } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

describe('⇧⌥A 去掉只夹一个空格的块注释', () => {
  it('`/* */` 光标在 2 → ` `,选中空格', () => {
    const doc = '/* */';
    const view = new EditorView({
      state: EditorState.create({ doc, selection: EditorSelection.single(2), extensions: [javascript()] }),
      parent: document.body,
    });
    forceParsing(view, doc.length, 5000);
    views.push(view);
    expect(toggleBlockCommentAtCursor(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(' ');
    const { anchor, head } = view.state.selection.main;
    expect({ anchor, head }).toEqual({ anchor: 0, head: 1 });
  });
});
