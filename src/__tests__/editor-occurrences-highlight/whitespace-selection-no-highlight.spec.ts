// @vitest-environment jsdom
// BDD: editor-occurrences-highlight / 选区只有空格 / tab 时不高亮相同文本:双击两词之间的空白(按 VSCode WordOperations.word 选中这段
// 空白)后,其它同样长度的空白段(含缩进)不应被标上 cm-selectionMatch。VSCode SelectionHighlighter._createState:
// `if (/^[ \t]+$/.test(r.searchText)) return null; // whitespace only selection`。含非空白字符的选区照常高亮。(边界审计第 345 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { wordSelectRange } from '../../panels/Editor/codemirror-word-operations';

let view: EditorView | undefined;
beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
});
afterEach(() => {
  view?.destroy();
  view = undefined;
  document.body.replaceChildren();
});

function mount(doc: string): EditorView {
  const parent = document.body.appendChild(document.createElement('div'));
  view = new EditorView({ state: EditorState.create({ doc, extensions: [codeEditorBasicSetup] }), parent });
  return view;
}

const marks = (v: EditorView): string[] => [...v.contentDOM.querySelectorAll('.cm-selectionMatch')].map((e) => e.textContent ?? '');

describe('选区相同文本高亮:只有空白的选区不高亮', () => {
  it('双击 `a   b` 之间的空白选中三个空格 → 其它空白段(`b   c`、缩进)不高亮', () => {
    const v = mount('a   b   c\n    d');
    const r = wordSelectRange(v.state.doc, 2);
    v.dispatch({ selection: EditorSelection.range(r.from, r.to) });
    expect(v.state.sliceDoc(r.from, r.to)).toBe('   ');
    expect(marks(v)).toEqual([]);
  });

  it('选中一个 tab → 其它 tab 不高亮', () => {
    const v = mount('a\tb\n\tc');
    v.dispatch({ selection: EditorSelection.range(1, 2) });
    expect(marks(v)).toEqual([]);
  });

  it('对照:含非空白字符的选区照常高亮相同文本', () => {
    const v = mount('a b\na b');
    v.dispatch({ selection: EditorSelection.range(0, 3) });
    expect(marks(v)).toEqual(['a b']);
  });
});
