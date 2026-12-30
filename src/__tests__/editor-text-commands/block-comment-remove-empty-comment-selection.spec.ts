// @vitest-environment jsdom
// BDD: editor-text-commands / ⇧⌥A 去掉紧挨着选区的空块注释(`ab/*  */` 选中 `ab`:首行在选区起点 + 开始符号长度内找到 `/*`、终点前后找到
//   `*/`,两者之间只有空格 → 整段删掉)后,光标落在删除处、选区收拢(VSCode BlockCommentCommand.computeCursorState:反向改动只有
//   一处时返回该处的空选区;blockCommentCommand.test.ts「issue #34618」同一分支)。此前选区按改动映射,仍选中 `ab`。(边界审计第 332 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { toggleBlockCommentAtCursor } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

describe('⇧⌥A 去掉整段空块注释后的选区', () => {
  it('`ab/*  */` 选中 `ab` → `ab`,光标在 2', () => {
    const doc = 'ab/*  */';
    const view = new EditorView({
      state: EditorState.create({ doc, selection: EditorSelection.single(0, 2), extensions: [javascript()] }),
      parent: document.body,
    });
    forceParsing(view, doc.length, 5000);
    views.push(view);
    expect(toggleBlockCommentAtCursor(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('ab');
    const { anchor, head } = view.state.selection.main;
    expect({ anchor, head }).toEqual({ anchor: 2, head: 2 });
  });
});
