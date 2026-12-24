// BDD: editor-find-widget / 处数很多的全部替换不撑大「在选区中查找」的范围、不移走光标(边界审计第 158 轮)
// @vitest-environment jsdom
// BDD: editor-find-widget / 处数 ≥ 1000 的「全部替换」不应改变「在选区中查找」的范围与光标所在行(与 999 处时一致)。
// 现状:bulkChanges 把所有改动合成「首个起点 → 末个终点」一条,范围端点 / 光标落在这一整段内部 → 两段范围都被撑成
// 覆盖整段(含两段之间不在范围内的文字),之后再点「全部替换」会改到范围外;光标跳到首个匹配处(第 1 行)。
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { SearchQuery, setSearchQuery } from '@codemirror/search';
import { history } from '@codemirror/commands';
import {
  codeEditorFind,
  findScopeRanges,
  openFindPanel,
  replaceAllMatches,
  toggleFindInSelection,
} from '../../panels/Editor/codemirror-find';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

function run(matches: number): { scopes: number; keepLeft: number; cursorLine: number; cursorLineBefore: number } {
  const half = Math.floor(matches / 2);
  const block1 = 'a\n'.repeat(half);
  const gap = 'a keep\n'.repeat(10); // 两段范围之间:不在范围内
  const block2 = 'a\n'.repeat(matches - half);
  const selection = EditorSelection.create([
    EditorSelection.range(0, block1.length - 1),
    EditorSelection.range(block1.length + gap.length, block1.length + gap.length + block2.length - 1),
  ]);
  const view = new EditorView({
    state: EditorState.create({
      doc: `${block1}${gap}${block2}tail a\n`,
      selection,
      extensions: [history(), EditorState.allowMultipleSelections.of(true), codeEditorFind],
    }),
    parent: document.body,
  });
  openFindPanel(view);
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'a', replace: 'bb' })) });
  toggleFindInSelection(view);
  view.dispatch({ selection: EditorSelection.cursor(block1.length + gap.length + 200) });
  const cursorLineBefore = view.state.doc.lineAt(view.state.selection.main.head).number;
  expect(replaceAllMatches(view)).toBe(true);
  const cursorLine = view.state.doc.lineAt(view.state.selection.main.head).number;
  const ranges = findScopeRanges(view.state) ?? [];
  const gapFrom = view.state.doc.toString().indexOf('a keep');
  const scopes = ranges.filter((r) => r.from <= gapFrom && r.to > gapFrom).length; // 覆盖到范围外文字的范围个数
  // 范围没变的话,范围外的 keep 一个都不该被替换
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'keep', replace: 'GONE' })) });
  replaceAllMatches(view);
  const keepLeft = (view.state.doc.toString().match(/keep/g) ?? []).length;
  view.destroy();
  return { scopes, keepLeft, cursorLine, cursorLineBefore };
}

describe('全部替换(≥ 1000 处):查找范围与光标', () => {
  it('999 处(对照):范围不扩到两段之间,范围外的文字不被后续替换改到,光标留在原行', () => {
    const r = run(999);
    expect(r.scopes).toBe(0);
    expect(r.keepLeft).toBe(10);
    expect(r.cursorLine).toBe(r.cursorLineBefore);
  });

  it('1000 处:范围不扩到两段之间,范围外的文字不被后续替换改到', () => {
    const r = run(1000);
    expect(r.scopes).toBe(0);
    expect(r.keepLeft).toBe(10);
  });

  it('1000 处:光标留在原来那一行(每处替换都不增减行)', () => {
    const r = run(1000);
    expect(r.cursorLine).toBe(r.cursorLineBefore);
  });
});
