// @vitest-environment jsdom
// BDD: editor-text-commands / 从已有选区开始的 ⌘D 会话,查找控件的大小写 / 整词选项只要变过就结束,切回原值也不再续用:
// - 选中 `ΚΟΣ`(不区分大小写)⌘D 加出 `κοσ`;打开再关掉「区分大小写」(或「全字匹配」)后 ⌘D:会话已结束,两个选区整段小写
//   `κος` ≠ `κοσ` → 不做事(不应按旧会话接着加第三处 `ΚΟΣ`)。
// - 现状:会话只比较记下的选项与当前选项的值,切过去又切回来值相同,仍沿用旧会话。
// - VSCode 依据:src/vs/editor/contrib/multicursor/browser/multicursor.ts MultiCursorSelectionController._beginSessionIfNeeded:
//   findState.onFindReplaceStateChange 里 e.matchCase || e.wholeWord(每次变化都发)→ _endSession;没有会话且多选区时
//   modelRangesContainSameText 不同即不加匹配。(边界审计第 332 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { getSearchQuery, search, SearchQuery, setSearchQuery } from '@codemirror/search';
import { addSelectionToNextFindMatch } from '../../panels/Editor/codemirror-occurrence-commands';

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
      extensions: [EditorState.allowMultipleSelections.of(true), search()],
    }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

function toggle(view: EditorView, field: 'caseSensitive' | 'wholeWord'): void {
  const q = getSearchQuery(view.state);
  const next = { search: q.search, caseSensitive: q.caseSensitive, wholeWord: q.wholeWord };
  next[field] = !next[field];
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery(next)) });
}

const ranges = (v: EditorView) => v.state.selection.ranges.map((r) => [r.from, r.to]);

describe('⌘D 会话在查找选项切过去又切回来后结束', () => {
  for (const field of ['caseSensitive', 'wholeWord'] as const) {
    it(`${field} 打开再关掉后 ⌘D 不再加 ΚΟΣ`, () => {
      const view = viewOf('ΚΟΣ κοσ ΚΟΣ', 0, 3);
      addSelectionToNextFindMatch(view);
      expect(ranges(view)).toEqual([
        [0, 3],
        [4, 7],
      ]);
      toggle(view, field);
      toggle(view, field);
      addSelectionToNextFindMatch(view);
      expect(ranges(view)).toEqual([
        [0, 3],
        [4, 7],
      ]);
    });
  }
});
