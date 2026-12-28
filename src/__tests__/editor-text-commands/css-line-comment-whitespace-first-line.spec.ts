// @vitest-environment jsdom
// BDD: editor-text-commands / 只有块注释的语言(CSS)⌘/ 有选区且首行只有空白:开始符号加在行首
//   (VSCode LineCommentCommand._executeBlockComment 非空选区分支用 model.getLineFirstNonWhitespaceColumn,全空白行返回 0,
//   插入点校正到第 1 列;只有空选区分支才在全空白行退到行尾)。此前非空选区也退到行尾:`  ⏎a {}` 全选 → `  /* ⏎a {} */`。(边界审计第 299 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { css } from '@codemirror/lang-css';
import { toggleLineComment } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

function mount(doc: string, from: number, to: number): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.single(from, to), extensions: [css()] }),
    parent: document.body,
  });
  forceParsing(view, doc.length, 5000);
  views.push(view);
  return view;
}

describe('CSS ⌘/ 非空选区首行只有空白', () => {
  it('跨行选区:`/* ` 加在首行行首', () => {
    const doc = '  \na {}';
    const v = mount(doc, 0, doc.length);
    expect(toggleLineComment(v)).toBe(true);
    expect(v.state.doc.toString()).toBe('/*   \na {} */');
  });

  it('只选中一行里的空白:包住整行空白', () => {
    const v = mount('\t', 0, 1);
    expect(toggleLineComment(v)).toBe(true);
    expect(v.state.doc.toString()).toBe('/* \t */');
  });
});
