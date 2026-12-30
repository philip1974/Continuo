// @vitest-environment jsdom
// BDD: editor-text-commands / 从已有选区开始的 ⌘D 会话按 VSCode 的条件结束,结束后多选区文字不同就不再加匹配:
// - 选中 `Foo`(不区分大小写)⌘D 加出 `foo`,再打开「区分大小写」后 ⌘D:会话已结束,两个选区按区分大小写比较不同 → 不做事
//   (不应按旧会话接着加第三处 `Foo`)。
// - 选中 `ΚΟΣ` ⌘D 加出 `κοσ` 后 ⌘U 再 ⇧⌘U(选区回到同样两处),或编辑区失焦后,⌘D:会话已结束,整段小写 `κος` ≠ `κοσ` → 不做事。
// - VSCode 依据:src/vs/editor/contrib/multicursor/browser/multicursor.ts MultiCursorSelectionController._beginSessionIfNeeded:
//   onDidChangeCursorSelection(非 _setSelections 自己设的)/ onDidBlurEditorText / findState 的 matchCase 或 wholeWord 变化 → _endSession;
//   addSelectionToNextFindMatch 没有会话且多选区时 modelRangesContainSameText 不同即只 _expandEmptyToWord、不加匹配。(边界审计第 331 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { getSearchQuery, search, SearchQuery, setSearchQuery } from '@codemirror/search';
import { addSelectionToNextFindMatch } from '../../panels/Editor/codemirror-occurrence-commands';
import { cursorRedo, cursorUndo, cursorUndoStacks } from '../../panels/Editor/codemirror-cursor-undo';

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});

function viewOf(doc: string, from: number, to: number): EditorView {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(from, to),
      extensions: [EditorState.allowMultipleSelections.of(true), search(), cursorUndoStacks],
    }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

const ranges = (v: EditorView) => v.state.selection.ranges.map((r) => [r.from, r.to]);

describe('⌘D 会话结束后多选区文字不同不再加匹配', () => {
  it('打开区分大小写后 ⌘D 不再加 Foo', () => {
    const view = viewOf('Foo foo Foo', 0, 3);
    addSelectionToNextFindMatch(view);
    expect(ranges(view)).toEqual([
      [0, 3],
      [4, 7],
    ]);
    const q = getSearchQuery(view.state);
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: q.search, caseSensitive: true })) });
    addSelectionToNextFindMatch(view);
    expect(ranges(view)).toEqual([
      [0, 3],
      [4, 7],
    ]);
  });

  it('⌘U 再 ⇧⌘U 后 ⌘D 不再加 ΚΟΣ', () => {
    const view = viewOf('ΚΟΣ κοσ ΚΟΣ', 0, 3);
    addSelectionToNextFindMatch(view);
    cursorUndo(view);
    cursorRedo(view);
    expect(ranges(view)).toEqual([
      [0, 3],
      [4, 7],
    ]);
    addSelectionToNextFindMatch(view);
    expect(ranges(view)).toEqual([
      [0, 3],
      [4, 7],
    ]);
  });

  it('失焦后 ⌘D 不再加 ΚΟΣ', () => {
    const view = viewOf('ΚΟΣ κοσ ΚΟΣ', 0, 3);
    addSelectionToNextFindMatch(view);
    view.contentDOM.dispatchEvent(new FocusEvent('blur'));
    addSelectionToNextFindMatch(view);
    expect(ranges(view)).toEqual([
      [0, 3],
      [4, 7],
    ]);
  });
});
