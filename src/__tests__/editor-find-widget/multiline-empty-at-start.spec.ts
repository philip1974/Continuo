// @vitest-environment jsdom
// BDD: editor-find-widget / 跨行类正则(含 \n \r \W 或换行,同 VSCode isMultilineRegexSource;走 @codemirror/search 的 MultilineRegExpCursor)在游标起点(文档开头)
// 的空匹配照样算:计数、全部替换、选中全部都包括它(VSCode / JS 全局替换同)。上游游标在第一次 next() 也执行「紧接上一个匹配的空匹配
// 跳过」,此前 `^\s*` 全部替换跳过第一行。补丁见 scripts/vite-codemirror-search.ts(本规范跑 codemirror-patched project)。
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { SearchQuery, setSearchQuery } from '@codemirror/search';
import { history } from '@codemirror/commands';
import { codeEditorFind, findNextMatch, openFindPanel, replaceAllMatches, selectAllMatches } from '../../panels/Editor/codemirror-find';
import { MatchScan } from '../../panels/Editor/find-match-scan';
import { patchMultilineRegExpCursor } from '../../../scripts/vite-codemirror-search';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

function mount(doc: string, search: string, replace = ''): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [history(), codeEditorFind, EditorState.allowMultipleSelections.of(true)] }),
    parent: document.body,
  });
  openFindPanel(view);
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search, replace, regexp: true })) });
  return view;
}

const CASES: ReadonlyArray<readonly [string, string, string]> = [
  ['foo\nbar\n  baz', '^[\\s\\n]*', '- '],
  ['\nfoo\n\nbar', '^[\\s\\n]*$', 'E'],
  ['x\n  y', '^[\\s\\n]*', '> '],
];

describe('跨行类正则在文档开头的空匹配', () => {
  it.each(CASES)('%j /%s/ → 全部替换同 JS 全局替换', (doc, search, replace) => {
    const view = mount(doc, search, replace);
    replaceAllMatches(view);
    expect(view.state.doc.toString()).toBe(doc.replace(new RegExp(search, 'gmu'), replace));
  });

  it.each(CASES)('%j /%s/ → 计数(分块扫描,块小到逐行)与选中全部同 JS 全局匹配', (doc, search) => {
    const want = [...doc.matchAll(new RegExp(search, 'gmu'))].map((m) => [m.index, m.index + m[0].length]).flat();
    const state = EditorState.create({ doc });
    const q = new SearchQuery({ search, regexp: true });
    for (const chunk of [undefined, 1]) {
      const scan = new MatchScan(state, q, chunk === undefined ? {} : { chunk });
      scan.run(Infinity);
      expect(scan.ranges, `chunk=${chunk}`).toEqual(want);
    }
    const view = mount(doc, search);
    view.dispatch({ selection: EditorSelection.single(0, 0) });
    selectAllMatches(view);
    expect(view.state.selection.ranges.map((r) => [r.from, r.to]).flat()).toEqual(want);
  });

  it('非空匹配之后紧接的空匹配仍跳过(上游原语义);分块从行首重开游标时同样', () => {
    // `\s*` 在 "a \nb":1-3 是非空匹配(空格 + \n),终点 3 恰是下一行行首 —— 分块时下一块从这里重开游标;其处的空匹配跳过,
    // 4 处(文末)的空匹配收
    const state = EditorState.create({ doc: 'a \nb' });
    const q = new SearchQuery({ search: '[\\s\\n]*', regexp: true });
    for (const chunk of [undefined, 1]) {
      const scan = new MatchScan(state, q, chunk === undefined ? {} : { chunk });
      scan.run(Infinity);
      expect(scan.ranges, `chunk=${chunk}`).toEqual([0, 0, 1, 3, 4, 4]);
    }
  });

  // 被 test 拒掉的匹配(全字 / 选区内查找)不算「上一个匹配」:分块计数只看得到接受的匹配,整篇游标须同口径(此前分块多数出空匹配)
  it.each([
    ['bbb\na \n  ab', 'b\\n?|^'],
    ['x yy\nzz w\n', '(?:[^ ]|\\n)*'],
  ])('全字匹配 %j /%s/:分块计数与整篇游标一致', (doc, search) => {
    const state = EditorState.create({ doc });
    const q = new SearchQuery({ search, regexp: true, wholeWord: true });
    const whole: number[] = [];
    const cursor = q.getCursor(state);
    for (let r = cursor.next(); !r.done; r = cursor.next()) whole.push(r.value.from, r.value.to);
    const scan = new MatchScan(state, q, { chunk: 1 });
    scan.run(Infinity);
    expect(scan.ranges).toEqual(whole);
  });

  // 计数没数完时查找下一个走 regexpSearchFrom(跨行游标截断时):被拒匹配之后的空匹配与计数同口径(此前沿用打补丁前游标的「跳过」,
  // 计数里有的匹配找不到)
  it('全字匹配:计数封顶(走搜索)时的查找下一个与计数口径一致', () => {
    // `xaaa ` 在 /\w?\s*/ 全字下只有文末的空匹配(其前 4-5 的 ` ` 被拒);前面放 1100 个 `b ` 让计数超上限、查找下一个走搜索
    const tail = 'xaaa ';
    const small = new MatchScan(EditorState.create({ doc: tail }), new SearchQuery({ search: '\\w?[\\s\\n]*', regexp: true, wholeWord: true }));
    small.run(Infinity);
    expect(small.ranges).toEqual([5, 5]);
    const doc = 'b '.repeat(1100) + tail;
    const view = new EditorView({ state: EditorState.create({ doc, extensions: [codeEditorFind] }), parent: document.body });
    openFindPanel(view);
    view.dispatch({
      effects: setSearchQuery.of(new SearchQuery({ search: '\\w?[\\s\\n]*', regexp: true, wholeWord: true })),
      selection: EditorSelection.single(doc.length - tail.length),
    });
    findNextMatch(view);
    expect([view.state.selection.main.from, view.state.selection.main.to]).toEqual([doc.length, doc.length]);
  });

  it('补丁接线:renderer 构建、dev 预打包与 codemirror-patched vitest project 都包含它', async () => {
    const { readFile } = await import('node:fs/promises');
    const config = await readFile('electron.vite.config.ts', 'utf-8');
    const renderer = config.slice(config.indexOf('renderer:'));
    expect(renderer).toMatch(/codemirrorSearchPlugin\(\)/);
    expect(renderer).toMatch(/esbuildOptions:\s*\{\s*plugins:\s*\[[^\]]*codemirrorSearchEsbuildPlugin\(\)/);
    const workspace = await readFile('vitest.config.ts', 'utf-8');
    expect(workspace).toMatch(/plugins:\s*\[[^\]]*codemirrorSearchPlugin\(\)[^\]]*\][\s\S]*?name:\s*'codemirror-patched'/);
  });

  it('补丁锚点在当前 @codemirror/search 产物里各命中一次', async () => {
    const { readFile } = await import('node:fs/promises');
    const code = await readFile(require.resolve('@codemirror/search').replace(/index\.cjs$/, 'index.js'), 'utf-8');
    expect(() => patchMultilineRegExpCursor(code)).not.toThrow();
  });
});
