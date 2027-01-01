// @vitest-environment jsdom
// BDD: editor-indent-guides / 光标移到折叠起来的大块首行时,当前块计算对折叠里的行是线性的:折叠里有成段空行(每段几千行)时,也不会
//   对每一批隐藏行重新向上 / 向下扫几千行找内容行。VSCode guidesTextModelPart.getActiveIndentGuide 沿模型逐行上下走,空白行的上 / 下
//   内容行随走随记(upLineIndentLevel / downLineIndentLevel 增量求),每行只看一次,且最多走 50000 行。Continuo 5d374911a 的
//   setActiveBlock 把隐藏行按 256 行一批交给 linesIndentGuides,每批第一个空行都重新向上、向下各扫最多 10000 行
//  (GUIDE_BLANK_SCAN_MAX_LINES),10 万行的折叠体(空行段 9000 行)光标换一次行要读约 730 万次行(约 0.7 秒;此前 5 次)。
//   jsdom 不排版,visibleRanges 按 CodeMirror 对折叠的约定(折叠区间排除在外)给出。(边界审计第 346 轮)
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

it('10 万行折叠体(含 9000 行一段的空行):光标移到折叠首行,读行次数不超过文档行数的 3 倍', () => {
  const body = Array.from({ length: 100_000 }, (_, i) => (i % 9000 === 0 ? '    x' : ''));
  const text = ['def f():', ...body, '    x', 'y'].join('\n');
  view = new EditorView({
    state: EditorState.create({
      doc: text,
      selection: EditorSelection.cursor(text.length),
      extensions: [indentUnit.of('    '), codeFolding(), indentGuides],
    }),
    parent: document.body,
  });
  const doc = view.state.doc;
  const fold = { from: doc.line(1).to, to: doc.line(doc.lines - 1).to };
  Object.defineProperty(view, 'visibleRanges', {
    get: () => [
      { from: 0, to: fold.from },
      { from: fold.to, to: doc.length },
    ],
  });
  view.dispatch({ effects: foldEffect.of(fold) });
  const line = vi.spyOn(Text.prototype, 'line');
  view.dispatch({ selection: EditorSelection.cursor(0) });
  expect(line.mock.calls.length).toBeLessThanOrEqual(3 * doc.lines);
}, 60_000);
