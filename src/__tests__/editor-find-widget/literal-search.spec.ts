// @vitest-environment jsdom
// TDD:非正则查找的匹配语义(literal-search)= VSCode TextModelSearch:createRegExp(escape(查找词), { unicode: true }),不区分
// 大小写加 i(/…/giu)—— 按原文匹配、不做 NFKD,大小写按 Unicode 简单折叠。查询仍是非正则(getSearchQuery / 复选框),
// @codemirror/search 内部的高亮 / findNext / 替换走同一语义,替换文本按字面量。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { findNext, getSearchQuery, replaceNext, search, SearchQuery, setSearchQuery } from '@codemirror/search';
import { LiteralSearchQuery, escapeRegExpCharacters, literalCursor } from '../../panels/Editor/literal-search';

const vscode = (doc: string, text: string, caseSensitive: boolean): number[][] =>
  [...doc.matchAll(new RegExp(escapeRegExpCharacters(text), caseSensitive ? 'gu' : 'giu'))].map((m) => [
    m.index,
    m.index + m[0].length,
  ]);

function cursorRanges(c: { next(): { done?: boolean; value: { from: number; to: number } } }): number[][] {
  const out: number[][] = [];
  for (let r = c.next(); !r.done; r = c.next()) out.push([r.value.from, r.value.to]);
  return out;
}

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});

describe('escapeRegExpCharacters(VSCode strings.escapeRegExpCharacters)', () => {
  it('只转义语法字符(`u` 模式下 `\\-` / `\\/` 等多余转义非法),转义结果在 `u` 下合法且按字面匹配', () => {
    const text = 'a.b*c+d?e^f$g{h}i(j)k[l]m|n\\o-p/q';
    const re = new RegExp(escapeRegExpCharacters(text), 'u');
    expect(re.test(`x${text}x`)).toBe(true);
    expect(escapeRegExpCharacters('-/')).toBe('-/');
  });
});

describe('literalCursor / LiteralSearchQuery.getCursor = VSCode /…/giu、/…/gu', () => {
  const DOCS = ['ΚΟΣΜΟΣ κοσμος', 'ΟΔΟΣ οδος οδοσ', 'ς σ Σ', 'ſ s S', 'µ μ Μ', 'ϐ β Β', 'ϑ θ Θ', 'İ i I ı', 'ß ẞ ss SS', 'café e é', 'かが か', 'Ａ A a'];
  const SEARCHES = ['κοσ', 'ΟΔΟΣ', 'οδος', 'σ', 'ς', 's', 'ſ', 'μ', 'µ', 'β', 'θ', 'i', 'ı', 'İ', 'ß', 'ss', 'e', 'か', 'A'];
  it.each([false, true])('caseSensitive=%s:每个文档 × 查找词与 VSCode 相同', (caseSensitive) => {
    for (const doc of DOCS) {
      const state = EditorState.create({ doc });
      for (const text of SEARCHES) {
        const expected = vscode(doc, text, caseSensitive);
        const ctx = JSON.stringify({ doc, text });
        expect(cursorRanges(literalCursor(state.doc, text, caseSensitive, 0, doc.length)), ctx).toEqual(expected);
        expect(cursorRanges(new LiteralSearchQuery({ search: text, caseSensitive }).getCursor(state)), ctx).toEqual(expected);
      }
    }
  });

  it('范围限定:只在 [from, to] 内找(⌘D 分块用)', () => {
    const state = EditorState.create({ doc: 'σ ς Σ σ' });
    expect(cursorRanges(literalCursor(state.doc, 'σ', false, 1, 5))).toEqual([
      [2, 3],
      [4, 5],
    ]);
  });
});

describe('LiteralSearchQuery 放进查找状态:@codemirror/search 内部同样按此语义,查询本身仍是非正则', () => {
  function viewWith(doc: string, q: SearchQuery): EditorView {
    const view = new EditorView({
      state: EditorState.create({ doc, selection: EditorSelection.cursor(0), extensions: [search({ literal: true })] }),
      parent: document.body,
    });
    views.push(view);
    view.dispatch({ effects: setSearchQuery.of(q) });
    return view;
  }

  it('getSearchQuery 返回同一个查询(regexp 为 false);findNext 找到词尾 ς', () => {
    const q = new LiteralSearchQuery({ search: 'σ' });
    const view = viewWith('ab οδος', q);
    expect(getSearchQuery(view.state)).toBe(q);
    expect(getSearchQuery(view.state).regexp).toBe(false);
    findNext(view);
    expect([view.state.selection.main.from, view.state.selection.main.to]).toEqual([6, 7]);
  });

  it('替换文本按字面量:`$&` / `$1` / `$$` 原样插入(VSCode 非正则 ReplacePattern.fromStaticValue)', () => {
    const view = viewWith('a ΟΔΟΣ', new LiteralSearchQuery({ search: 'οδος', replace: '[$&|$1|$$]' }));
    findNext(view);
    replaceNext(view);
    expect(view.state.doc.toString()).toBe('a [$&|$1|$$]');
  });

  it('eq 只比字段:与同字段的普通 SearchQuery 相等', () => {
    expect(new LiteralSearchQuery({ search: 'x', literal: true }).eq(new SearchQuery({ search: 'x', literal: true }))).toBe(true);
  });
});
