// Markdown 源码模式的 Enter / Backspace(代替 lang-markdown 自带的 markdownKeymap;BDD: src/__tests__/markdown-source-continue-markup/)。
// - Enter:lang-markdown insertNewlineContinueMarkup 续写列表 / 引用标记;光标所在的列表项 / 引用在 GFM 脚注定义(markdown-fragment
//   的 FootnoteDefinition 容器)里时不续写,回退普通回车(insertNewlineAndIndent,沿用本行缩进)。lang-markdown 的续写只认引用 / 列表项
//   容器,补不出脚注定义的 4 列续行缩进(`[^1]: - a` 续出第 0 列的 `- `,micromark 里那是脚注之外的新列表);VSCode 内置 Markdown 回车
//   也不续写标记(markdown-basics language-configuration.json 无 onEnterRules)。脚注定义本身(段落)在列表 / 引用里时照常续写外层。
// - Backspace:lang-markdown deleteMarkupBackward 原样(删一层标记时保留脚注的续行缩进,脚注里也正确)。

import { deleteMarkupBackward, insertNewlineContinueMarkup } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { EditorSelection, Prec, type EditorState } from '@codemirror/state';
import { keymap, type Command } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';

/** pos 处的列表项 / 引用是否在脚注定义里(同 lang-markdown getContext 自内向外找容器,代码围栏里不续写)。 */
function containerInFootnote(state: EditorState, pos: number): boolean {
  let container = false;
  for (let cur: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); cur; cur = cur.parent) {
    if (cur.name === 'FencedCode') return false;
    if (cur.name === 'ListItem' || cur.name === 'Blockquote') container = true;
    else if (cur.name === 'FootnoteDefinition' && container) return true;
  }
  return false;
}

/**
 * 列表项标记行上标记(含其后的空白与任务框)的宽度:`- ` 2、`10. ` 4、`- [ ] ` 6;认不出 → null。
 * 照抄 lang-markdown getContext 算 Context.to 的两条正则与「标记后空白过多减 4」(那之后是缩进代码)。
 */
function itemMarkerWidth(text: string, ordered: boolean): number | null {
  if (ordered) {
    const m = /^( *)\d+([.)])( *)/.exec(text);
    return m ? m[0].length - (m[3]!.length >= 4 ? 4 : 0) : null;
  }
  const m = /^( *)([-+*])( {1,4}\[[ xX]\])?( +)/.exec(text);
  return m ? m[0].length - (m[4]!.length > 4 ? 4 : 0) : null;
}

/**
 * pos 所在行是某列表项的续行(不是它的标记行)、有文字、且行首的缩进 / 标记字符不到该项正文的列 → 该行的缩进与引用标记
 *(新行沿用);否则 null。lang-markdown 6.5.0 在这种行上出错:行比标记短 → 当成空列表项,行首到光标整段删掉(`- a\nb|` 回车
 * 删掉 b);稍长 → 当成「已降级」,新行什么都不带(任务项的 2 列续行丢缩进、引用里的续行丢 `>`)。
 */
function lazyContinuationPrefix(state: EditorState, pos: number): string | null {
  const line = state.doc.lineAt(pos);
  if (!/\S/.test(line.text)) return null;
  for (let cur: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); cur; cur = cur.parent) {
    if (cur.name === 'FencedCode') return null;
    if (cur.name !== 'ListItem') continue;
    const first = state.doc.lineAt(cur.from);
    if (first.number === line.number) return null;
    const column = cur.from - first.from;
    const width = itemMarkerWidth(first.text.slice(column), cur.parent?.name === 'OrderedList');
    // 标记行认不出(标记后是制表符 / 只有标记):lang-markdown 的上下文里也没有这一项,它按外层项判断 → 接着看外层
    if (width === null) continue;
    const contentColumn = column + width;
    // 同 lang-markdown 的「未降级」判断:行首这些字符够到正文列的续行由它照常处理 —— 除非正文列之后没有字(只由数字 / 标点
    // 组成的续行 `- a` 下一行 `42`):那会被它当成空列表项删掉
    if (/\S/.test(line.text.slice(contentColumn)) && /^[\s\d.)\-+*>]*/.exec(line.text)![0].length >= contentColumn) return null;
    return /^[\s>]*/.exec(line.text)![0];
  }
  return null;
}

/** 续写列表 / 引用标记;任一光标处的列表 / 引用在脚注定义里 → 不处理(交给普通回车)。 */
export const insertNewlineContinueMarkupOutsideFootnotes: Command = (view) => {
  const { state } = view;
  if (state.selection.ranges.some((r) => containerInFootnote(state, r.from))) return false;
  const prefixes = state.selection.ranges.map((r) => (r.empty ? lazyContinuationPrefix(state, r.from) : null));
  if (prefixes.every((p) => p === null)) return insertNewlineContinueMarkup(view);
  if (state.readOnly) return false;
  // 有光标在这种续行上:各光标都按「换行 + 本行的缩进 / 引用标记」(其余光标不续写标记;多光标混在两种行上很少见)
  let i = 0;
  view.dispatch(
    state.update(
      state.changeByRange((r) => {
        const prefix = prefixes[i++] ?? /^[\s>]*/.exec(state.doc.lineAt(r.from).text)![0];
        const insert = state.lineBreak + prefix.slice(0, Math.max(0, Math.min(prefix.length, r.from - state.doc.lineAt(r.from).from)));
        return { changes: { from: r.from, to: r.to, insert }, range: EditorSelection.cursor(r.from + insert.length) };
      }),
      { scrollIntoView: true, userEvent: 'input' },
    ),
  );
  return true;
};

/** 同 lang-markdown markdownKeymap 的装配(Prec.high),Enter 换成上面的命令。 */
export const markdownContinueMarkupKeymap = Prec.high(
  keymap.of([
    { key: 'Enter', run: insertNewlineContinueMarkupOutsideFootnotes },
    { key: 'Backspace', run: deleteMarkupBackward },
  ]),
);
