// @vitest-environment jsdom
// BDD: editor-find-widget / 正则模式的全字匹配词边界同非正则(VSCode wordSeparators):@codemirror/search 上游按光标处语言的
// charCategorizer 判(JS 的 `$`、CSS 的 `-` 是词字符),此前 JS / CSS 文件开着全字切到正则,计数 / 高亮 / 选中全部变了。
// 补丁见 scripts/vite-codemirror-search.ts(wordCategorizer;本规范跑 codemirror-patched project)。
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState, type Extension } from '@codemirror/state';
import { closeSearchPanel, getSearchQuery, setSearchQuery } from '@codemirror/search';
import { javascript } from '@codemirror/lang-javascript';
import { css } from '@codemirror/lang-css';
import { codeEditorFind, openFindPanel, replaceAllMatches, selectAllMatches, toggleSearchOption } from '../../panels/Editor/codemirror-find';
import { MatchScan } from '../../panels/Editor/find-match-scan';
import { LiteralSearchQuery, RegexpSearchQuery } from '../../panels/Editor/literal-search';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

function mount(doc: string, lang: Extension, search: string): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [lang, codeEditorFind, EditorState.allowMultipleSelections.of(true)] }),
    parent: document.body,
  });
  openFindPanel(view);
  view.dispatch({ effects: setSearchQuery.of(new LiteralSearchQuery({ search, wholeWord: true })) });
  return view;
}

const selected = (view: EditorView) => view.state.selection.ranges.map((r) => [r.from, r.to]);
const count = (view: EditorView) => {
  const scan = new MatchScan(view.state, getSearchQuery(view.state));
  scan.run(Infinity);
  return scan.ranges.length / 2;
};

describe('正则模式的全字匹配与非正则一致', () => {
  it.each([
    ['JS:`$` 是分隔符', '$foo foo foo$', javascript(), 'foo', 3],
    ['CSS:`-` 是分隔符', 'background-color color', css(), 'color', 2],
  ])('%s → 切到正则后计数 / 选中全部不变', (_name, doc, lang, search, n) => {
    const view = mount(doc, lang, search);
    expect(count(view)).toBe(n);
    selectAllMatches(view);
    const literal = selected(view);
    expect(literal).toHaveLength(n);
    toggleSearchOption('regexp')(view);
    expect(getSearchQuery(view.state).regexp).toBe(true);
    expect(count(view)).toBe(n);
    view.dispatch({ selection: { anchor: 0 } });
    selectAllMatches(view);
    expect(selected(view)).toEqual(literal);
  });

  // 上游 openSearchPanel 带选区时按 defaultQuery 新建普通 SearchQuery:此前形态检查只看 regexp,不换成 RegexpSearchQuery
  it('关掉面板、选中一个词再 ⌘F 重开:仍按同一套词边界', () => {
    const view = mount('$foo foo foo$', javascript(), 'foo');
    toggleSearchOption('regexp')(view);
    expect(count(view)).toBe(3);
    closeSearchPanel(view);
    view.dispatch({ selection: { anchor: 5, head: 8 } });
    openFindPanel(view);
    expect(getSearchQuery(view.state)).toBeInstanceOf(RegexpSearchQuery);
    expect(count(view)).toBe(3);
  });
});

// VSCode isValidMatch:空匹配只看前后字符,两侧都不是单词字符才算(此前空匹配一律算:`\b` 全字全部替换把 `ab cd` 写成 `#ab# #cd#`)
describe('全字 + 空匹配:夹在单词字符旁的不算', () => {
  it.each([
    ['ab cd', '\\b', 'ab cd', 0],
    ['foo\n\n bar', '^', 'foo\n#\n# bar', 2],
    ['foo\n\n bar', '^\\s*', 'foo\n#\n#bar', 2],
  ])('%j /%s/ 全字 → 全部替换 %j,计数 %i', (doc, search, want, n) => {
    const view = new EditorView({
      state: EditorState.create({ doc, extensions: [codeEditorFind, EditorState.allowMultipleSelections.of(true)] }),
      parent: document.body,
    });
    openFindPanel(view);
    view.dispatch({ effects: setSearchQuery.of(new RegexpSearchQuery({ search, replace: '#', regexp: true, wholeWord: true })) });
    expect(count(view)).toBe(n);
    replaceAllMatches(view);
    expect(view.state.doc.toString()).toBe(want);
  });
});
