// @vitest-environment jsdom
// BDD: editor-word-navigation / 折叠块的 `}` 行有缩进(类里的方法 `  }`)时,从 `}` 之后按 ⌥←(Windows / Linux Ctrl+←)两次:第一次
// 停在 `}` 前,第二次不应把折叠展开。CodeMirror 的括号折叠终点在 `}` 之前,`}` 行的缩进藏在占位符里;cursorWordLeft 按逻辑行走到
// 该行第 1 列,落进折叠内容 → 被 revealHiddenSelectionsFilter 展开。VSCode 的折叠按整行隐藏(折叠首行之后到 `}` 上一行),`}` 行
// 连同缩进都看得见,⌥← 停在该行第 1 列不进隐藏区域,折叠保持(FoldingController.revealCursor 只在选区起始行被隐藏时展开)。
// 本模块 README 的刻意差异写的是「落点在原子区间(如折叠占位)内时挪到区间边缘」,但折叠不在 EditorView.atomicRanges 里,skipAtomic 不生效。
// 依据:microsoft/vscode src/vs/editor/common/cursor/cursorWordOperations.ts(moveWordLeft)、
// src/vs/editor/contrib/folding/browser/folding.ts(revealCursor)。(边界审计第 320 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldEffect, foldedRanges, forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands } from '@/panels/Editor/codemirror-text-commands';

const DOC = 'class A {\n  m() {\n    x();\n  }\n}';
const FOLD_FROM = DOC.indexOf('{\n    ') + 1;
const FOLD_TO = DOC.indexOf('  }') + 2;
const views: EditorView[] = [];

afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mountFolded(cursor: number): EditorView {
  const parent = document.body.appendChild(document.createElement('div'));
  const view = new EditorView({
    state: EditorState.create({
      doc: DOC,
      selection: EditorSelection.cursor(cursor),
      extensions: [codeEditorBasicSetup, codeEditorTextCommands(), javascript()],
    }),
    parent,
  });
  views.push(view);
  forceParsing(view, view.state.doc.length, 5000);
  // 折叠方法体(同折叠栏 / ⌥⌘[:首行行尾到 `}` 之前)
  view.dispatch({ effects: foldEffect.of({ from: FOLD_FROM, to: FOLD_TO }) });
  return view;
}

function folds(view: EditorView): [number, number][] {
  const out: [number, number][] = [];
  foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => {
    out.push([from, to]);
  });
  return out;
}

/** Ctrl+←(jsdom 不是 mac,键表按 Windows / Linux 键位)。 */
function wordLeft(view: EditorView): void {
  const e = new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', ctrlKey: true, bubbles: true, cancelable: true });
  runScopeHandlers(view, e, 'editor');
}

describe('折叠块缩进的 `}` 行上按词左移', () => {
  it('`  m() {…}|` 按两次 Ctrl+← → 折叠仍折着,光标不在折叠内容里', () => {
    const view = mountFolded(FOLD_TO + 1);
    expect(folds(view)).toEqual([[FOLD_FROM, FOLD_TO]]);
    wordLeft(view);
    expect(view.state.selection.main.head).toBe(FOLD_TO);
    wordLeft(view);
    expect(folds(view)).toEqual([[FOLD_FROM, FOLD_TO]]);
    const h = view.state.selection.main.head;
    expect(h > FOLD_FROM && h < FOLD_TO).toBe(false);
  });
});
