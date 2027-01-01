// @vitest-environment jsdom
// BDD: editor-text-commands / 撤销 / 重做后折叠首行不再是从折叠起点开始的可折叠区域 → 展开(同「编辑后折叠首行失效即展开」)。
// 场景:`if (a)` 行尾补上 `{`,折叠该块,再 ⌘Z 撤掉 `{`:第 1 行已不可折叠,折叠应去掉,`f();` 看得见。
// VSCode 依据:FoldingModel.update 在每次内容改动(含撤销 / 重做)后重算区域,起始行上没有对应区域的折叠状态丢弃。
// 现状:CodeMirror 撤销事务带 filter: false,dropStaleFoldsFilter 不运行,折叠按位置映射留在已不可折叠的第 1 行上(手动删掉 `{` 则会展开)。(边界审计第 311 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldable, foldedRanges, forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, foldEnclosing } from '@/panels/Editor/codemirror-text-commands';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const SRC = ['if (a)', '  f();', '}', 'g();'].join('\n');

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mount(): EditorView {
  const view = new EditorView({
    parent: document.body.appendChild(document.createElement('div')),
    state: EditorState.create({
      doc: SRC,
      selection: EditorSelection.cursor(6),
      extensions: [codeEditorBasicSetup, codeEditorTextCommands(), javascript()],
    }),
  });
  forceParsing(view, view.state.doc.length, 5000);
  views.push(view);
  return view;
}

const folded = (v: EditorView): number => foldedRanges(v.state).size;

describe('撤销后折叠首行不可折叠 → 展开', () => {
  it('行尾补 `{` 后折叠,⌘Z 撤掉 `{` → 折叠去掉', () => {
    const view = mount();
    view.dispatch({ changes: { from: 6, insert: ' {' }, selection: EditorSelection.cursor(8), userEvent: 'input.type' });
    forceParsing(view, view.state.doc.length, 5000);
    expect(foldEnclosing(view)).toBe(true);
    expect(folded(view)).toBe(1);

    runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }), 'editor');
    forceParsing(view, view.state.doc.length, 5000);
    expect(view.state.doc.toString()).toBe(SRC);
    const line1 = view.state.doc.line(1);
    expect(foldable(view.state, line1.from, line1.to)).toBeNull();
    expect(folded(view)).toBe(0);
  });
});
