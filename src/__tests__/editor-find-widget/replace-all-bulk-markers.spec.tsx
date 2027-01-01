// BDD: editor-find-widget / 处数很多的全部替换不移动断点、不展开折叠块(只在同一行内合并改动)(边界审计第 159 轮)
// @vitest-environment jsdom
// BDD: editor-find-widget / 处数 ≥ 1000 的「全部替换」后,断点仍在原来那一行、不含匹配的折叠块仍折叠(与 999 处时一致)。
// 现状:bulkChanges 只在选区 / 查找范围端点处断开,合成段内部的断点锚点按「段首偏移」映射(mapBreakpointLine 的 commonLength 规则)
// → 替换改变长度时断点漂到别的行(a→bb:第 400 行 → 第 300 行);段内的折叠区间塌缩后被丢弃(折叠块自己展开)。
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { SearchQuery, setSearchQuery } from '@codemirror/search';
import { history } from '@codemirror/commands';
import { codeFolding, foldEffect, foldedRanges } from '@codemirror/language';
import { codeEditorFind, openFindPanel, replaceAllMatches } from '../../panels/Editor/codemirror-find';
import { mapBreakpointLine } from '../../panels/Editor/decorations/debug-decoration-sync';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const BREAKPOINTS = [10, 400, 900];

/** n 行「a;」(每行一处匹配),中间夹一个不含匹配的折叠块;把 a 全部替换成 bb(不增减行)。 */
function run(n: number): { breakpoints: number[]; folds: number } {
  const half = Math.floor(n / 2);
  const head = 'a;\n'.repeat(half);
  const block = 'if (x) {\n  y;\n  z;\n}\n';
  const doc = `${head}${block}${'a;\n'.repeat(n - half)}end\n`;
  let breakpoints: number[] = [];
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(doc.length),
      extensions: [
        history(),
        codeFolding(),
        codeEditorFind,
        // 同 CodeEditor 的 updateListener:断点随这次编辑移动(moveBreakpointsWithEdit → mapBreakpointLine)
        EditorView.updateListener.of((u) => {
          if (u.docChanged) breakpoints = BREAKPOINTS.map((l) => mapBreakpointLine(u.startState.doc, u.changes, u.state.doc, l));
        }),
      ],
    }),
    parent: document.body,
  });
  openFindPanel(view);
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'a', replace: 'bb' })) });
  view.dispatch({ effects: foldEffect.of({ from: head.length + 8, to: head.length + block.length - 2 }) });
  expect(replaceAllMatches(view)).toBe(true);
  let folds = 0;
  foldedRanges(view.state).between(0, view.state.doc.length, () => {
    folds += 1;
  });
  view.destroy();
  return { breakpoints, folds };
}

describe('全部替换(≥ 1000 处):断点与折叠', () => {
  it('999 处(对照):断点留在原行,折叠块仍折叠', () => {
    const r = run(999);
    expect(r.breakpoints).toEqual(BREAKPOINTS);
    expect(r.folds).toBe(1);
  });

  it('1000 处:断点留在原行(每处替换都不增减行)', () => {
    expect(run(1000).breakpoints).toEqual(BREAKPOINTS);
  });

  it('1000 处:不含匹配的折叠块仍折叠', () => {
    expect(run(1000).folds).toBe(1);
  });
});
