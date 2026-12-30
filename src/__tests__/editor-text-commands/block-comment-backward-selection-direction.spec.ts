// @vitest-environment jsdom
// BDD: editor-text-commands / ⇧⌥A 给反向选区(锚点在后、光标在前)加块注释后,选区按 VSCode 变成正向:锚点在 `/* ` 之后、光标在 ` */` 之前。
//   VSCode BlockCommentCommand.computeCursorState 两处插入时返回 new Selection(开始符号插入处之后, 结束符号插入处之前),不保留原方向
//  (blockCommentCommand.test.ts「one line selection」:Selection(1, 6, 1, 3) → Selection(1, 6, 1, 9))。去注释已是正向;此前加注释
//   保留原方向(光标留在 `/* ` 之后),接着 ⇧→ 扩的是另一端。(边界审计第 332 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { toggleBlockCommentAtCursor } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

function mount(doc: string, anchor: number, head: number): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.single(anchor, head), extensions: [javascript()] }),
    parent: document.body,
  });
  forceParsing(view, doc.length, 5000);
  views.push(view);
  return view;
}

describe('⇧⌥A 反向选区加块注释', () => {
  it('`first` 从第 5 列反向选到第 2 列 → `fi/* rst */`,选区正向(锚点 5、光标 8)', () => {
    const v = mount('first', 5, 2);
    expect(toggleBlockCommentAtCursor(v)).toBe(true);
    expect(v.state.doc.toString()).toBe('fi/* rst */');
    const { anchor, head } = v.state.selection.main;
    expect({ anchor, head }).toEqual({ anchor: 5, head: 8 });
  });
});
