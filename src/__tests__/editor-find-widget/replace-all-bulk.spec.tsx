// BDD: editor-find-widget / 处数很多的全部替换合成一条改动,不冻结界面(边界审计第 157 轮)
// @vitest-environment jsdom
// BDD: editor-find-widget / 「全部替换」在大文档上不冻结界面:替换把行合并(查找含换行)的 10 万行文档、单行 20 万字符的文档(压缩过的
// JSON / JS)上逐字符替换,都应在 2 秒内完成(VSCode 即时)。现状:replaceAllStep 把每个匹配作为一条 change 交给 CodeMirror,
// ChangeSet.apply 对每条 change 各做一次 Text.replace —— 所在叶子 / 行越长越慢,行被越并越长或本来就是一条超长行时是平方级。
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { SearchQuery, setSearchQuery } from '@codemirror/search';
import { history } from '@codemirror/commands';
import { codeEditorFind, openFindPanel, replaceAllMatches } from '../../panels/Editor/codemirror-find';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

function mount(doc: string, search: string, replace: string, regexp: boolean): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [history(), codeEditorFind] }),
    parent: document.body,
  });
  openFindPanel(view);
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search, replace, regexp })) });
  return view;
}

function timedReplaceAll(view: EditorView): number {
  const t = performance.now();
  expect(replaceAllMatches(view)).toBe(true);
  return performance.now() - t;
}

describe('全部替换:大文档不冻结界面', () => {
  it('10 万行,正则 r\\nf → X(把所有行并成一行):2 秒内完成', () => {
    const doc = 'foo bar\n'.repeat(100_000);
    const view = mount(doc, 'r\\nf', 'X', true);
    const ms = timedReplaceAll(view);
    expect(view.state.doc.lines).toBe(2);
    expect(view.state.doc.length).toBe(doc.length - 2 * 99_999);
    view.destroy();
    expect(ms).toBeLessThan(2000);
  }, 120_000);

  it('单行 20 万字符,普通文本 "," → ", "(10 万处):2 秒内完成', () => {
    const doc = 'a,'.repeat(100_000);
    const view = mount(doc, ',', ', ', false);
    const ms = timedReplaceAll(view);
    expect(view.state.doc.length).toBe(300_000);
    view.destroy();
    expect(ms).toBeLessThan(2000);
  }, 120_000);
});
