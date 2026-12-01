// @vitest-environment jsdom
// TDD:非正则查找的匹配语义(literal-search)= VSCode TextModelSearch:createRegExp(escape(查找词), { unicode: true }),不区分
// 大小写加 i(/…/giu)—— 按原文匹配、不做 NFKD,大小写按 Unicode 简单折叠。查询仍是非正则(getSearchQuery / 复选框),
// @codemirror/search 内部的高亮 / findNext / 替换走同一语义,替换文本按字面量。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import {
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceNext,
  search,
  SearchQuery,
  setSearchQuery,
} from '@codemirror/search';
import { codeFolding, foldEffect } from '@codemirror/language';
import {
  LiteralSearchQuery,
  escapeRegExpCharacters,
  literalCursor,
  literalHighlightRanges,
  literalSearchHighlighter,
} from '../../panels/Editor/literal-search';
import { codeMirrorFind } from '../../panels/Editor/codemirror-find';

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

  it('全字匹配:查找下一个 / 上一个绕回扫 [0, 光标) 时按文档字符判断右边界(`foo|bar` 查 foo 不选中 foobar 的 foo)', () => {
    for (const cmd of [findNext, findPrevious]) {
      const view = viewWith('foobar', new LiteralSearchQuery({ search: 'foo', wholeWord: true }));
      view.dispatch({ selection: EditorSelection.cursor(3) });
      cmd(view);
      expect([view.state.selection.main.from, view.state.selection.main.to], cmd.name).toEqual([3, 3]);
    }
    // 真正的整词仍找得到(绕回)
    const view = viewWith('foo foobar', new LiteralSearchQuery({ search: 'foo', wholeWord: true }));
    view.dispatch({ selection: EditorSelection.cursor(7) });
    findNext(view);
    expect([view.state.selection.main.from, view.state.selection.main.to]).toEqual([0, 3]);
  });

  it('查找词 ≥ 32K 字且不区分大小写(只能走正则,V8 正则过大)→ 查询无效,打开面板 / 高亮 / findNext 不抛错、插件不崩', () => {
    const big = 'a'.repeat(40000);
    const q = new LiteralSearchQuery({ search: big });
    expect(q.valid).toBe(false);
    expect(cursorRanges(q.getCursor(EditorState.create({ doc: big })))).toEqual([]);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const view = viewWith(`x ${big}`, q);
      openSearchPanel(view);
      view.dispatch({ effects: setSearchQuery.of(q) });
      findNext(view);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });
});

describe('literalCursor 的边界情形', () => {
  it('查找词 ≥ 32K 字:区分大小写 / 没有大小写之分时按 indexOf 查(VSCode simpleSearch),照常找到', () => {
    const big = 'a'.repeat(40000);
    const digits = '1'.repeat(40000);
    const sensitive = new LiteralSearchQuery({ search: big, caseSensitive: true });
    expect(sensitive.valid).toBe(true);
    expect(cursorRanges(sensitive.getCursor(EditorState.create({ doc: `x${big}` })))).toEqual([[1, 40001]]);
    const noCase = new LiteralSearchQuery({ search: digits });
    expect(noCase.valid).toBe(true);
    expect(cursorRanges(noCase.getCursor(EditorState.create({ doc: `${digits} ${digits}` })))).toEqual([
      [0, 40000],
      [40001, 80001],
    ]);
  });

  it('查找词含 `\\n` 等字样(非换行符):在选区中查找 / 全字匹配被过滤掉的匹配之后照常往后找', () => {
    const doc = 'printf("\\n");\nprintf("\\n");\nprintf("\\n");';
    const state = EditorState.create({ doc });
    const line2 = state.doc.line(2).from;
    const inScope = new LiteralSearchQuery({ search: '\\n', test: (_m, _s, from) => from >= line2 });
    expect(cursorRanges(inScope.getCursor(state))).toEqual([
      [line2 + 8, line2 + 10],
      [state.doc.line(3).from + 8, state.doc.line(3).from + 10],
    ]);
    // 正则模式真跨行(@codemirror/search 的跨行 RegExpCursor,6.7.3 修了被过滤后漏结果)同样不漏
    const re = new SearchQuery({ search: '\\);\\n', regexp: true, test: (_m, _s, from) => from >= line2 });
    expect(cursorRanges(re.getCursor(state))).toEqual([[state.doc.line(2).to - 2, state.doc.line(3).from]]);
    const word = new LiteralSearchQuery({ search: '\\n', wholeWord: true });
    expect(cursorRanges(word.getCursor(EditorState.create({ doc: 'x\\ny \\n' })))).toEqual([[5, 7]]);
    for (const s of ['\\s', '\\W', '\\D', '\\r', '[^']) {
      const q = new LiteralSearchQuery({ search: s, test: (_m, _s, from) => from > 0 });
      expect(cursorRanges(q.getCursor(EditorState.create({ doc: `${s} ${s}` }))), s).toEqual([[s.length + 1, s.length * 2 + 1]]);
    }
  });

  it('真含换行的查找词跨行匹配,范围 / 分块边界处照常(块重叠接住跨块的匹配)', () => {
    const doc = `${'x'.repeat(70000)}ab\ncd${'y'.repeat(70000)}ab\ncd`;
    const state = EditorState.create({ doc });
    expect(cursorRanges(literalCursor(state.doc, 'B\nC', false, 0, doc.length))).toEqual([
      [70001, 70004],
      [140006, 140009],
    ]);
  });

  it('高亮:可见范围之前起始的长匹配(查找词 > 250 字)也高亮', () => {
    const search = 'x'.repeat(300);
    const state = EditorState.create({ doc: `${search}${'y'.repeat(1000)}` });
    const found = literalHighlightRanges(state, new LiteralSearchQuery({ search }), [{ from: 280, to: 600 }]);
    expect(found.map((r) => [r.from, r.to])).toEqual([[0, 300]]);
  });

  it('高亮:查找词超过 500 字、两段可见范围的扫描余量相交时,结果仍按起点有序且互不重叠(各段扫描窗口不相交)', () => {
    const line = 'a'.repeat(99);
    const doc = Array.from({ length: 60 }, () => line).join('\n');
    const state = EditorState.create({ doc });
    const search = `${line}\n`.repeat(10);
    // 间隙 600 ∈ [500, 2000):@codemirror/search 的合并规则(间隙 < 500)不合并,余量 1000 的两段窗口相交
    const found = literalHighlightRanges(state, new LiteralSearchQuery({ search }), [
      { from: 0, to: 2099 },
      { from: 2699, to: 3599 },
    ]);
    expect(found.length).toBeGreaterThan(0);
    for (let i = 1; i < found.length; i++) expect(found[i]!.from).toBeGreaterThanOrEqual(found[i - 1]!.to);
    for (const r of found) expect(doc.slice(r.from, r.to)).toBe(search);
  });
});

describe('查找高亮(真实 EditorView + 折叠):长查找词不让高亮插件崩溃', () => {
  it('60 行相同文本折叠中段,查 1000 字的非正则查找词:无异常,高亮与正则等价查询一致且无嵌套', () => {
    const line = 'a'.repeat(99);
    const doc = Array.from({ length: 60 }, () => line).join('\n');
    const errors: unknown[] = [];
    const view = new EditorView({
      state: EditorState.create({
        doc,
        extensions: [codeFolding(), codeMirrorFind, EditorView.exceptionSink.of((e) => errors.push(e))],
      }),
      parent: document.body,
    });
    views.push(view);
    const d = view.state.doc;
    view.dispatch({ effects: foldEffect.of({ from: d.line(21).to, to: d.line(27).to }) });
    const ranges = view.visibleRanges;
    expect(ranges.length).toBe(2);
    const gap = ranges[1]!.from - ranges[0]!.to;
    expect(gap).toBeGreaterThanOrEqual(500);
    expect(gap).toBeLessThan(2000);
    openSearchPanel(view);
    const search = `${line}\n`.repeat(10);
    const marks = () => [...view.contentDOM.querySelectorAll('.cm-searchMatch')];
    view.dispatch({ effects: setSearchQuery.of(new LiteralSearchQuery({ search })) });
    expect(errors).toEqual([]);
    // 两段合并扫描(窗口 [0, 3599 + 1000]):与整篇查找的匹配一致(含跨折叠的 [2000, 3000]),每个匹配只画一次
    const deco: number[][] = [];
    view.plugin(literalSearchHighlighter)!.decorations.between(0, d.length, (from, to) => void deco.push([from, to]));
    expect(deco).toEqual([
      [0, 1000],
      [1000, 2000],
      [2000, 3000],
      [3000, 4000],
    ]);
    expect(deco).toEqual(cursorRanges(literalCursor(d, search, false, 0, d.length)).slice(0, 4));
    expect(marks().length).toBeGreaterThan(0);
    expect(marks().some((el) => el.parentElement?.closest('.cm-searchMatch'))).toBe(false);
    // 正则模式仍由 @codemirror/search 画(余量 250),同样不出错
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: escapeRegExpCharacters(search), regexp: true })) });
    expect(marks().length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});
