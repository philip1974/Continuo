// @vitest-environment jsdom
// BDD: editor-text-commands / 转到括号(⇧⌘\)只认当前语言的括号:VSCode extensions/html/language-configuration.json 的 brackets 是
// ["<!--", "-->"]、["{", "}"]、["(", ")"],没有 `[]`(与本仓 ELECTRIC_CLOSE_BRACKETS「html / xml 没有 `[]`」同一来源)。
// BracketMatchingController.jumpToBracket 在 HTML 正文里贴着 `]` 时 matchBracket 取不到括号对 → findEnclosingBrackets 取包住它的
// `( )` → 落在 `)` 起点;不在任何括号里 → findNextBracket 也找不到 `[` → 光标不动。<script> 里按内嵌 JavaScript 的括号(含 `[]`)照常跳。(边界审计第 323 轮)
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { html } from '@codemirror/lang-html';
import { jumpToBracket } from '../../panels/Editor/codemirror-text-commands';
import { languageConfigExtension } from '../../panels/Editor/codemirror-language-config';

/** 在 `|` 处放光标,执行转到括号,返回带 `|` 的结果文本。 */
function jump(marked: string): string {
  const pos = marked.indexOf('|');
  const doc = marked.slice(0, pos) + marked.slice(pos + 1);
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.single(pos), extensions: [html(), languageConfigExtension('html')] }),
    parent: document.body,
  });
  forceParsing(view, doc.length, 5000);
  jumpToBracket(view);
  const head = view.state.selection.main.head;
  view.destroy();
  return doc.slice(0, head) + '|' + doc.slice(head);
}

describe('转到括号:HTML 正文里的 `[ ]` 不是括号(VSCode html brackets 无 `[]`)', () => {
  it('贴着 `]`、外面有 `( )` → 落在 `)` 起点,不跳到 `[`', () => {
    expect(jump('<p>(a [b|] c)</p>')).toBe('<p>(a [b] c|)</p>');
  });

  it('不在任何括号里 → 其后第一个括号不算 `[`,光标不动', () => {
    expect(jump('<p>x</p>|<p>[y]</p>')).toBe('<p>x</p>|<p>[y]</p>');
  });

  it('<script> 里按内嵌 JavaScript 的括号照常跳 `[ ]`', () => {
    expect(jump('<script>a[1|]</script>')).toBe('<script>a|[1]</script>');
  });
});
