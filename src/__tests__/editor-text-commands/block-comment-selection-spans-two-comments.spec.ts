// @vitest-environment jsdom
// BDD: editor-text-commands / ⇧⌥A 选区正好从一段块注释的开始符号到另一段的结束符号(两者之间夹着结束符号)→ 包住选区加一层
//   (VSCode blockCommentCommand._createOperationsForBlockComment:首末行找到的两个符号之间有结束符号时 "force to add a block comment");
//   此前找不到包住的注释后交给 CodeMirror blockUncomment,它见选区文字以 `/*` 开头、`*/` 结尾就当成一段注释,去掉两端符号,
//   留下不配对的 `*/` 与没闭合的 `/*`(`/* a */ b /* c */` → `a */ b /* c`)。(边界审计第 299 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { toggleBlockCommentAtCursor } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

function mount(doc: string, from: number, to: number): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.single(from, to), extensions: [javascript()] }),
    parent: document.body,
  });
  forceParsing(view, doc.length, 5000);
  views.push(view);
  return view;
}

describe('⇧⌥A 选区两端是两段不同块注释的符号', () => {
  it('同一行:选中 `/* a */ b /* c */` 整段 → 加一层,不去掉两端符号', () => {
    const doc = '/* a */ b /* c */';
    const v = mount(doc, 0, doc.length);
    expect(toggleBlockCommentAtCursor(v)).toBe(true);
    expect(v.state.doc.toString()).toBe('/* /* a */ b /* c */ */');
  });

  it('跨行:从第一行的 `/* y */` 选到下一行注释的 `*/` → 加一层', () => {
    const doc = 'x /* y */ z\n/* w */';
    const v = mount(doc, 2, doc.length);
    expect(toggleBlockCommentAtCursor(v)).toBe(true);
    expect(v.state.doc.toString()).toBe('x /* /* y */ z\n/* w */ */');
  });
});
