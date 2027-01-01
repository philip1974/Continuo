// @vitest-environment jsdom
// BDD: editor-find-widget / 正则逐行还是整篇匹配同 VSCode isMultilineRegexSource:只有含换行、`\n`、`\r`、`\W` 才整篇匹配(可跨行),
// 其余逐行 —— `\s` / `[^,]` / `\D` 匹配不到换行。此前随 @codemirror/search 把 `\s` `\D` `[^` 也算跨行:`\s+` 全部替换成空格把行
// 合并掉。补丁见 scripts/vite-codemirror-search.ts(本规范跑 codemirror-patched project)。
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { SearchQuery, setSearchQuery } from '@codemirror/search';
import { history } from '@codemirror/commands';
import { codeEditorFind, findNextMatch, openFindPanel, replaceAllMatches } from '../../panels/Editor/codemirror-find';
import { MatchScan } from '../../panels/Editor/find-match-scan';
import { isMultilineRegexSource } from '../../panels/Editor/regex-multiline';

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

function count(doc: string, search: string): number {
  const scan = new MatchScan(EditorState.create({ doc }), new SearchQuery({ search, regexp: true }));
  scan.run(Infinity);
  return scan.ranges.length / 2;
}

describe('逐行匹配的正则(\\s / [^…] / \\D)不跨行', () => {
  it.each([
    ['a  b\nc   d\n', '\\s+', ' ', 'a b\nc d\n', 2],
    ['a,b\nc,d', '[^,]+', 'X', 'X,X\nX,X', 4],
    ['x = 1\ny = 2', '=\\s*(\\S+)\\s*', '<$1>', 'x <1>\ny <2>', 2],
    ['1a\nb2', '\\D+', '-', '1-\n-2', 2],
  ])('%j /%s/ → %j:全部替换不合并行,计数逐行', (doc, search, replace, want, n) => {
    const view = mount(doc, search, replace);
    replaceAllMatches(view);
    expect(view.state.doc.toString()).toBe(want);
    expect(count(doc, search)).toBe(n);
  });

  it('查找下一个:\\s+ 在 "a \\n b" 里是两处([1,2) 与 [3,4)),不选中跨行的 " \\n "', () => {
    const view = mount('a \n b', '\\s+');
    view.dispatch({ selection: EditorSelection.single(0) });
    findNextMatch(view);
    expect([view.state.selection.main.from, view.state.selection.main.to]).toEqual([1, 2]);
    findNextMatch(view);
    expect([view.state.selection.main.from, view.state.selection.main.to]).toEqual([3, 4]);
  });

  it('含换行 / \\n / \\r / \\W 的仍整篇匹配(可跨行)', () => {
    expect(count('a \n b', '\\s+\\n?')).toBe(1);
    expect(count('a \n b', '\\W+')).toBe(1);
    expect(isMultilineRegexSource('a\nb')).toBe(true);
    expect(isMultilineRegexSource('\\r')).toBe(true);
    // 转义的反斜杠后的 n 不是 \n
    expect(isMultilineRegexSource('\\\\n')).toBe(false);
    expect(isMultilineRegexSource('[^a]\\s\\D')).toBe(false);
  });
});
