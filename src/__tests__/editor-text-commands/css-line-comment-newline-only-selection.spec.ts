// @vitest-environment jsdom
// BDD: editor-text-commands / 只有块注释的语言(CSS / HTML)⌘/:选区只含一个只有空白的行的行尾换行(从该行行尾选到下一行行首)。
//   期望:与空光标相同,`/*  */` 插在该行行尾(`  ⏎a {}` → `  /*  */⏎a {}`)。VSCode LineCommentCommand.getEditOperations 先把止于
//   下一行第 1 列的选区截到上一行行尾(setEndPosition),截完已是空选区 → _executeBlockComment 走 s.isEmpty() 分支(全空白行退到
//   行尾);不是按截之前的选区判断非空而把开始符号加到行首。(边界审计第 300 轮,db497ee9c 引入)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { toggleLineComment } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

function mount(doc: string, from: number, to: number, lang = css()): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.single(from, to), extensions: [lang] }),
    parent: document.body,
  });
  forceParsing(view, doc.length, 5000);
  views.push(view);
  return view;
}

describe('只有块注释的语言 ⌘/:选区只含空白行的换行', () => {
  it('CSS:`/*  */` 加在空白行行尾', () => {
    const v = mount('  \na {}', 2, 3);
    expect(toggleLineComment(v)).toBe(true);
    expect(v.state.doc.toString()).toBe('  /*  */\na {}');
  });

  it('HTML:`<!--  -->` 加在空白行行尾', () => {
    const v = mount('  \n<p></p>', 2, 3, html());
    expect(toggleLineComment(v)).toBe(true);
    expect(v.state.doc.toString()).toBe('  <!--  -->\n<p></p>');
  });
});
