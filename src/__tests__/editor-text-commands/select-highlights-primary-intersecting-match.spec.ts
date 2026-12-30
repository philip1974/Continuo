// @vitest-environment jsdom
// BDD: editor-text-commands / ⇧⌘L(选择所有匹配)后主选区是与原主选区相交的那个匹配:`aa aaa aa` 选中第 5–6 个字符(`aaa` 的后两个 a)
// 按 ⇧⌘L,匹配为 [0,2] [3,5] [7,9](不重叠扫描,原选区本身不是匹配),主选区应是与原选区相交的 [3,5],Esc 后留下它。
// VSCode 依据:multicursor.ts MultiCursorSelectionController.selectAll「Have the primary cursor remain the one where the action was
// invoked」—— 取第一个 match.range.intersectRanges(editorSelection) 非空的匹配换到 matches[0](primary)。(边界审计第 309 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { simplifySelection } from '@codemirror/commands';
import { selectHighlightsSliced } from '../../panels/Editor/codemirror-occurrence-commands';

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});

function viewOf(doc: string, selection: EditorSelection): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, selection, extensions: [EditorState.allowMultipleSelections.of(true)] }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

describe('⇧⌘L 主选区按相交的匹配', () => {
  it('原选区不是匹配本身时,主选区是与它相交的匹配,Esc 留下它', () => {
    const view = viewOf('aa aaa aa', EditorSelection.single(4, 6));
    selectHighlightsSliced(view, { sliceMs: Number.POSITIVE_INFINITY });
    expect(view.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [0, 2],
      [3, 5],
      [7, 9],
    ]);
    expect([view.state.selection.main.from, view.state.selection.main.to]).toEqual([3, 5]);
    simplifySelection(view);
    expect(view.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([[3, 5]]);
  });
});
