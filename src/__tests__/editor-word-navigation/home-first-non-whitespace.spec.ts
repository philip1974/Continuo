// @vitest-environment jsdom
// BDD: editor-word-navigation / Home(mac ⌘←,⇧ 同)按 VSCode cursorHome 在「首个非空白字符」与第 1 列之间切换:
// 首个非空白只认空格 / tab(strings.firstNonWhitespaceIndex,全角空格 U+3000 / NBSP 是内容);整行都是空格 / tab 时首个非空白列 = 第 1 列
//(getLineFirstNonWhitespaceColumn 为 0 → minColumn),Home 停在第 1 列、不跳到行尾;缩进再长也落在缩进之后。
// 依据:microsoft/vscode src/vs/editor/common/cursor/cursorMoveOperations.ts MoveOperations.moveToBeginningOfLine
//(relevantColumn === firstNonBlankColumn ? minColumn : firstNonBlankColumn)。
// jsdom 的 navigator.platform 不是 Mac → 键表按 Windows / Linux 键位(Home);无布局,不涉及自动换行。(边界审计第 306 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';

const views: EditorView[] = [];

afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mount(doc: string, head: number): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.single(head), extensions: codeEditorBasicSetup }),
    parent,
  });
  views.push(view);
  return view;
}

function pressHome(view: EditorView, shift = false): void {
  const e = new KeyboardEvent('keydown', { key: 'Home', code: 'Home', shiftKey: shift, bubbles: true, cancelable: true });
  runScopeHandlers(view, e, 'editor');
}

describe('Home 的首个非空白规则同 VSCode', () => {
  it('整行只有空格 / tab:第 1 列按 Home 不动,行中按 Home 到第 1 列(不跳到行尾)', () => {
    const fromStart = mount('    ', 0);
    pressHome(fromStart);
    expect(fromStart.state.selection.main.head).toBe(0);

    const fromMiddle = mount('\t\t  ', 2);
    pressHome(fromMiddle);
    expect(fromMiddle.state.selection.main.head).toBe(0);

    const shifted = mount('  \t', 1);
    pressHome(shifted, true);
    expect([shifted.state.selection.main.anchor, shifted.state.selection.main.head]).toEqual([1, 0]);
  });

  it('全角空格 / NBSP 开头的行:它们是内容,Home 从行尾到第 1 列', () => {
    const ideographic = mount('\u3000\u3000abc', 5);
    pressHome(ideographic);
    expect(ideographic.state.selection.main.head).toBe(0);

    const nbsp = mount('  \u00a0x', 4);
    pressHome(nbsp);
    expect(nbsp.state.selection.main.head).toBe(2);
  });

  it('缩进超过 100 列:第 1 列按 Home 落在首个非空白字符前', () => {
    const view = mount(`${' '.repeat(120)}x`, 0);
    pressHome(view);
    expect(view.state.selection.main.head).toBe(120);
  });
});
