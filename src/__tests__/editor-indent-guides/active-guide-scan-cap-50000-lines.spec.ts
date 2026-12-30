// @vitest-environment jsdom
// BDD: editor-indent-guides / 当前块向上 / 向下延伸时,经过折叠里的行最多走 50000 行(VSCode guidesTextModelPart.getActiveIndentGuide:
//   distance > 50000 即停止上下走;范围按模型行,折叠里的行也算)。场景:百万行的函数体折叠在首行下,光标在首行上(当前块是被折起的
//   函数体)。期望:读行次数在 VSCode 上限的量级内(≤ 3 × 2 × 50000),与折叠大小无关。现状(5d374911a 起按未折叠模型算,c233393d2
//   改成整段一次算):可视首行到末行之间的整段全部算出并逐行走完,100 万行的折叠光标每次落到首行读 100 万次以上的行(约 0.5 秒)。
//   jsdom 不排版,visibleRanges 按 CodeMirror 对折叠的约定(折叠区间排除在外)给出。(边界审计第 347 轮)
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState, Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { codeFolding, foldEffect, indentUnit } from '@codemirror/language';
import { indentGuides } from '../../panels/Editor/codemirror-editor-guides';

let view: EditorView | null = null;
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList; // jsdom 无此方法(CodeMirror 测量要用)
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  vi.restoreAllMocks();
  view?.destroy();
  view = null;
});

it('100 万行折叠体:光标移到折叠首行,读行次数不超过 30 万', () => {
  const body = Array.from({ length: 1_000_000 }, () => '        x');
  const text = ['def f():', '    a', '    def g():', ...body, '    b', 'z'].join('\n');
  view = new EditorView({
    state: EditorState.create({
      doc: text,
      selection: EditorSelection.cursor(text.length),
      extensions: [indentUnit.of('    '), codeFolding(), indentGuides],
    }),
    parent: document.body,
  });
  const doc = view.state.doc;
  const fold = { from: doc.line(3).to, to: doc.line(3 + body.length).to };
  Object.defineProperty(view, 'visibleRanges', {
    get: () => [
      { from: 0, to: fold.from },
      { from: fold.to, to: doc.length },
    ],
  });
  view.dispatch({ effects: foldEffect.of(fold) });
  const line = vi.spyOn(Text.prototype, 'line');
  view.dispatch({ selection: EditorSelection.cursor(doc.line(3).from) });
  expect(line.mock.calls.length).toBeLessThanOrEqual(300_000);
}, 60_000);
