// @vitest-environment jsdom
// BDD: editor-text-commands / ⌘D 从已有选区开始(查找控件默认不区分大小写)加出大小写折叠才相等的匹配后,接着 ⌘D 仍继续加下一个。
// 选中 `ΚΟΣ`(整段小写是 `κος`)⌘D 加出 `κοσ`(/ΚΟΣ/iu 匹配),再 ⌘D 应加第三处 `ΚΟΣ`;选中 `s` ⌘D 加 `ſ` 后再 ⌘D 应加第二个 `s`。
// VSCode multicursor.ts MultiCursorSelectionController.addSelectionToNextFindMatch:只在没有会话(`if (!this._session)`)时才用
// modelRangesContainSameText(整段 toLowerCase)比较多选区文字;第一次 ⌘D 已经 _beginSessionIfNeeded 建了会话,_applySessionResult
// 经 _setSelections(_ignoreSelectionChange)加选区不结束会话,之后的 ⌘D 直接按会话的 searchText 找下一个,不再比较各选区文字。
// 此前每次 ⌘D 都按整段 toLowerCase 比较各选区(`κος` ≠ `κοσ`、`s` ≠ `ſ`)→ 第二次 ⌘D 不做事。(边界审计第 330 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { addSelectionToNextFindMatch } from '../../panels/Editor/codemirror-occurrence-commands';

// jsdom 没有 Range 的布局接口(⌘D 判断新匹配是否在视口内时会测量)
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
      extensions: [EditorState.allowMultipleSelections.of(true)],
    }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

const ranges = (v: EditorView) => v.state.selection.ranges.map((r) => [r.from, r.to]);

describe('⌘D 会话内不再按整段小写比较各选区文字', () => {
  it('选中 ΚΟΣ:⌘D 加 κοσ,再 ⌘D 加第三处 ΚΟΣ', () => {
    const view = viewOf('ΚΟΣ κοσ ΚΟΣ', 0, 3);
    expect(addSelectionToNextFindMatch(view)).toBe(true);
    expect(ranges(view)).toEqual([
      [0, 3],
      [4, 7],
    ]);
    addSelectionToNextFindMatch(view);
    expect(ranges(view)).toEqual([
      [0, 3],
      [4, 7],
      [8, 11],
    ]);
  });

  it('选中 s:⌘D 加 ſ,再 ⌘D 加第二个 s', () => {
    const view = viewOf('s ſ s', 0, 1);
    expect(addSelectionToNextFindMatch(view)).toBe(true);
    expect(ranges(view)).toEqual([
      [0, 1],
      [2, 3],
    ]);
    addSelectionToNextFindMatch(view);
    expect(ranges(view)).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
    ]);
  });
});
