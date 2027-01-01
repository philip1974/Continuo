// @vitest-environment jsdom
// BDD: editor-text-commands / 转到括号(⇧⌘\)把 JS / TS 模板字符串插值的 `${` 当作一个两字符括号:VSCode javascript / typescript-basics
// 的 language-configuration.json `brackets` 首项是 ["${", "}"],BracketMatchingController.jumpToBracket 经 bracketPairs.matchBracket
// 取到 `${`(Range.containsPosition 含两端)→ 贴着 `}` 落在 `${` 的起点(`$` 前,不是 `$` 与 `{` 之间);光标在 `$` 前也算贴着 `${`
// → 落在 `}` 起点(不是跳到 `{`、也不是外层括号)。与括号着色 / 匹配高亮把 `${` 整体当括号同一口径。(边界审计第 305 轮)
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { jumpToBracket } from '../../panels/Editor/codemirror-text-commands';

/** 在 `|` 处放光标,执行转到括号,返回带 `|` 的结果文本。 */
function jump(marked: string): string {
  const pos = marked.indexOf('|');
  const doc = marked.slice(0, pos) + marked.slice(pos + 1);
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.single(pos), extensions: [javascript()] }),
    parent: document.body,
  });
  forceParsing(view, doc.length, 5000);
  jumpToBracket(view);
  const head = view.state.selection.main.head;
  view.destroy();
  return doc.slice(0, head) + '|' + doc.slice(head);
}

describe('转到括号:模板字符串插值 `${` 是一个括号(VSCode brackets ["${", "}"])', () => {
  it('贴着插值的 `}`(右侧 / 左侧)→ 落在 `${` 的起点', () => {
    expect(jump('x = `a${b}|c`;')).toBe('x = `a|${b}c`;');
    expect(jump('x = `a${b|}c`;')).toBe('x = `a|${b}c`;');
  });

  it('光标在 `$` 前(贴着 `${`)→ 落在 `}` 的起点', () => {
    expect(jump('x = `a|${b}c`;')).toBe('x = `a${b|}c`;');
    expect(jump('f(`|${b}`)')).toBe('f(`${b|}`)');
  });
});
