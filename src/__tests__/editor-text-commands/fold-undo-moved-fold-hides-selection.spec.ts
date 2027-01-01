// @vitest-environment jsdom
// BDD: editor-text-commands / 撤销恢复进折叠区域的行后,选区不藏在折叠内容里。
// 场景:`const o = [` 数组里选中第 3 行 `  2,` 整行删掉,折叠数组(只剩 `  1,`),再 ⌘Z:`  2,` 回来、选区恢复到这一行。
// 期望:选区起点不落在折叠内容里(折叠展开,或至少不把恢复的选区藏到占位符后面),打字不会改到看不见的代码。
// VSCode 依据:FoldingModel.update 撤销后重算区域,终点变了的折叠不再折着(sanitizeAndMerge:isCollapsed 要求终点不变);
// FoldingController.revealCursor 对撤销同样生效,选区起始行被隐藏时展开。
// 现状:historyFoldExtender 用 staleFoldEffects 把折叠换成新区间 [11, 22](首行仍可折叠、区域变长),但撤销事务带 filter: false,
// foldSelectionGuard 不运行,hiddenAnchorFolds 又只核对旧折叠集:恢复的选区 17–22 整个藏在新折叠里(撤销前的版本折叠留在 [11, 17],选区看得见)。(边界审计第 312 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldedRanges, forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { deleteCharBackward } from '@codemirror/commands';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, foldEnclosing } from '@/panels/Editor/codemirror-text-commands';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const SRC = ['const o = [', '  1,', '  2,', '];'].join('\n');

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mount(): EditorView {
  const view = new EditorView({
    parent: document.body.appendChild(document.createElement('div')),
    state: EditorState.create({ doc: SRC, extensions: [codeEditorBasicSetup, codeEditorTextCommands(), javascript()] }),
  });
  forceParsing(view, view.state.doc.length, 5000);
  views.push(view);
  return view;
}

/** 起点严格落在某个折叠内容里的选区。 */
function hiddenAnchors(state: EditorState): number[] {
  const out: number[] = [];
  const folded = foldedRanges(state);
  for (const { anchor } of state.selection.ranges) {
    folded.between(anchor, anchor, (from, to) => {
      if (from < anchor && anchor < to) out.push(anchor);
    });
  }
  return out;
}

describe('撤销恢复进折叠区域的行 → 选区不藏在折叠里', () => {
  it('删掉数组第 3 行后折叠数组,⌘Z 恢复该行 → 恢复的选区看得见', () => {
    const view = mount();
    const line3 = view.state.doc.line(3);
    view.dispatch({ selection: EditorSelection.range(line3.from, line3.to + 1), userEvent: 'select' });
    deleteCharBackward(view);
    forceParsing(view, view.state.doc.length, 5000);
    view.dispatch({ selection: EditorSelection.cursor(3), userEvent: 'select.pointer' });
    expect(foldEnclosing(view)).toBe(true);
    expect(foldedRanges(view.state).size).toBe(1);

    runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }), 'editor');
    forceParsing(view, view.state.doc.length, 5000);
    expect(view.state.doc.toString()).toBe(SRC);
    expect(view.state.selection.main.anchor).toBe(line3.from);
    expect(hiddenAnchors(view.state)).toEqual([]);
  });
});
