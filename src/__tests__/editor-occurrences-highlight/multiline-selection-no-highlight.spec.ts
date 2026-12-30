// @vitest-environment jsdom
// BDD: editor-occurrences-highlight / 跨行的选区不高亮相同文本:选中 `foo⏎bar`(或 ⌘L 选中整行连同行尾换行、选中 `⏎  ` 这类换行 +
//   缩进)时,文档里别处同样的跨行文本不标 cm-selectionMatch。VSCode SelectionHighlighter._createState:
//   `if (!editor.getOption(EditorOption.selectionHighlightMultiline) && s.startLineNumber !== s.endLineNumber) return null;
//   // multiline forbidden for perf reasons`,editor.selectionHighlightMultiline 默认 false。单行选区照常高亮。(边界审计第 346 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';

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

const marks = (v: EditorView): number => v.contentDOM.querySelectorAll('.cm-selectionMatch').length;

describe('选区相同文本高亮:跨行选区不高亮', () => {
  it('选中 `foo⏎bar` → 别处的 `foo⏎bar` 不高亮', () => {
    const v = mount('foo\nbar\nfoo\nbar');
    v.dispatch({ selection: EditorSelection.range(0, 7) });
    expect(marks(v)).toBe(0);
  });

  it('选中整行连同行尾换行(⌘L 的选区)→ 别处相同的行不高亮', () => {
    const v = mount('x = 1\nx = 1\ny');
    v.dispatch({ selection: EditorSelection.range(0, 6) });
    expect(marks(v)).toBe(0);
  });

  it('选中换行 + 缩进 `⏎  ` → 别处的换行 + 缩进不高亮', () => {
    const v = mount('a\n  b\n  c');
    v.dispatch({ selection: EditorSelection.range(1, 4) });
    expect(marks(v)).toBe(0);
  });

  it('对照:单行选区照常高亮相同文本', () => {
    const v = mount('foo\nbar\nfoo');
    v.dispatch({ selection: EditorSelection.range(0, 3) });
    expect(marks(v)).toBe(1);
  });
});
