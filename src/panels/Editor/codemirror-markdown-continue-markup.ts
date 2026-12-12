// Markdown 源码模式的 Enter / Backspace(代替 lang-markdown 自带的 markdownKeymap;BDD: src/__tests__/markdown-source-continue-markup/)。
// - Enter:lang-markdown insertNewlineContinueMarkup 续写列表 / 引用标记;光标所在的列表项 / 引用在 GFM 脚注定义(markdown-fragment
//   的 FootnoteDefinition 容器)里时不续写,回退普通回车(insertNewlineAndIndent,沿用本行缩进)。lang-markdown 的续写只认引用 / 列表项
//   容器,补不出脚注定义的 4 列续行缩进(`[^1]: - a` 续出第 0 列的 `- `,micromark 里那是脚注之外的新列表);VSCode 内置 Markdown 回车
//   也不续写标记(markdown-basics language-configuration.json 无 onEnterRules)。脚注定义本身(段落)在列表 / 引用里时照常续写外层。
// - Backspace:lang-markdown deleteMarkupBackward 原样(删一层标记时保留脚注的续行缩进,脚注里也正确)。

import { deleteMarkupBackward, insertNewlineContinueMarkup } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { Prec, type EditorState } from '@codemirror/state';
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

/** 续写列表 / 引用标记;任一光标处的列表 / 引用在脚注定义里 → 不处理(交给普通回车)。 */
export const insertNewlineContinueMarkupOutsideFootnotes: Command = (view) =>
  view.state.selection.ranges.some((r) => containerInFootnote(view.state, r.from)) ? false : insertNewlineContinueMarkup(view);

/** 同 lang-markdown markdownKeymap 的装配(Prec.high),Enter 换成上面的命令。 */
export const markdownContinueMarkupKeymap = Prec.high(
  keymap.of([
    { key: 'Enter', run: insertNewlineContinueMarkupOutsideFootnotes },
    { key: 'Backspace', run: deleteMarkupBackward },
  ]),
);
