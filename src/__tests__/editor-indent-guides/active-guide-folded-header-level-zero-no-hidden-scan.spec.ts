// @vitest-environment jsdom
// BDD: editor-indent-guides / 光标停在折叠起来的块首行、而折叠里的第一行并不比首行深时(如 Markdown 按标题折叠的大段落:标题与正文都在第 0 级;
//   #region 标记折叠里正文更浅),当前块在首行就已确定(没有更深的下一行、级数为 0 或向下第一步即停),读行次数与折叠大小无关。
//   VSCode guidesTextModelPart.getActiveIndentGuide 沿模型逐行上下走、遇到更浅的行即停,只看用得到的行。Continuo c233393d2 的
//   setActiveBlock 在第一次用到折叠里的行(这里是首行的下一行)时,把可视首行到末行之间的整段(含整个折叠)一次算出:20 万行的折叠
//   光标每次落到首行 / 在首行上输入都要读 20 万次以上的行(5d374911a 只算 256 行)。jsdom 不排版,visibleRanges 按 CodeMirror
//   对折叠的约定(折叠区间排除在外)给出。(边界审计第 347 轮)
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

function mountFolded(lines: string[], header: number, last: number): EditorView {
  const text = lines.join('\n');
  const v = new EditorView({
    state: EditorState.create({
      doc: text,
      selection: EditorSelection.cursor(text.length),
      extensions: [indentUnit.of('    '), codeFolding(), indentGuides],
    }),
    parent: document.body,
  });
  const doc = v.state.doc;
  const fold = { from: doc.line(header).to, to: doc.line(last).to };
  Object.defineProperty(v, 'visibleRanges', {
    get: () => [
      { from: 0, to: fold.from },
      { from: fold.to, to: doc.length },
    ],
  });
  v.dispatch({ effects: foldEffect.of(fold) });
  return v;
}

it('第 0 级标题折叠 20 万行正文:光标移到标题行,读行次数不超过 1000', () => {
  const body = Array.from({ length: 200_000 }, (_, i) => (i % 3 === 0 ? '' : 'text'));
  view = mountFolded(['# Intro', 'a', '# Section', ...body, '# Next', 'b'], 3, 3 + body.length);
  const line = vi.spyOn(Text.prototype, 'line');
  view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(3).from) });
  expect(line.mock.calls.length).toBeLessThanOrEqual(1000);
}, 60_000);

it('#region 折叠里正文比标记浅:光标在标记的上一行,读行次数不超过 1000', () => {
  const body = Array.from({ length: 200_000 }, () => 'x');
  view = mountFolded(['def f():', '    a', '    #region', ...body, '    #endregion', '    b', 'z'], 3, 3 + body.length);
  const line = vi.spyOn(Text.prototype, 'line');
  view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(2).from) });
  expect(line.mock.calls.length).toBeLessThanOrEqual(1000);
}, 60_000);
