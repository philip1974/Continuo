// @vitest-environment jsdom
// BDD: editor-text-commands / 撤销 / 重做把非主光标恢复进折叠内容里 → 包住它的折叠展开(同「选区落进折叠即展开」)。
// 场景:在两个函数体里各放一个光标打字,光标挪走后全部折叠,再 ⌘Z:选区恢复到两个函数体里,两个折叠都应展开。
// VSCode 依据:FoldingController.onCursorPositionChanged → revealCursor 遍历全部选区,selectionStartLineNumber 被隐藏即展开
//(撤销同样触发光标变化事件)。现状:CodeMirror 撤销事务带 filter: false,revealHiddenSelectionsFilter 不运行,只有主光标所在的
// 折叠由 foldState 展开,第二个光标留在 function b 的占位符后,接着打字改的是看不见的代码。(边界审计第 311 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldedRanges, forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, foldAllLevels } from '@/panels/Editor/codemirror-text-commands';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const SRC = ['function a() {', '  one();', '}', 'function b() {', '  two();', '}'].join('\n');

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

function folds(v: EditorView): string[] {
  const out: string[] = [];
  foldedRanges(v.state).between(0, v.state.doc.length, (from, to) => {
    out.push(`${v.state.doc.lineAt(from).number}-${v.state.doc.lineAt(to).number}`);
  });
  return out.sort();
}

describe('撤销把光标恢复进折叠 → 展开', () => {
  it('两个函数体里各一个光标打字,全部折叠后 ⌘Z → 两个折叠都展开', () => {
    const view = mount();
    const { doc } = view.state;
    view.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(doc.line(2).from + 2), EditorSelection.cursor(doc.line(5).from + 2)]),
    });
    view.dispatch(view.state.replaceSelection('x'), { userEvent: 'input.type' });
    view.dispatch({ selection: EditorSelection.cursor(0), userEvent: 'select' });
    foldAllLevels(view);
    expect(folds(view)).toEqual(['1-3', '4-6']);

    runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }), 'editor');
    expect(view.state.doc.toString()).toBe(SRC);
    expect(view.state.selection.ranges).toHaveLength(2);
    expect(folds(view)).toEqual([]);
  });
});
