// JSX / TSX 输入 `>` 时补结束标签(VSCode javascript / typescript.autoClosingTags,默认开;判定同 TypeScript
// getJsxClosingTagAtPosition / isUnclosedTag)。上游 @codemirror/lang-javascript 的 autoCloseTags 在光标后是 `</` 时一律不补:
// `<main>|</main>` 里新写 `<p>` 不补 `</p>`;光标后是别的内容时又一律补:`<p>|foo</p>` 改出第二个 `</p>`。这里在它之前接管 `>`:
// 新开的元素(或片段 `<>`)没有自己的结束标签才补 —— 语法树把其后第一个结束标签归给最内层元素、不看名字,故按名字配对:
// 结束标签与开始标签同名才算自己的;同名嵌套(`<div><div>|</div>`)看外层是否也未闭合。自闭合标签不补。输入 `/` 补全
// `</name>` 仍交给上游。.tsx 里 `<T,` / `<T =` / `<T extends X` 是泛型参数(TypeScript 的判定,见 isTsxTypeParams),不补。
// BDD: src/__tests__/editor-jsx-auto-close/

import { javascriptLanguage, tsxLanguage } from '@codemirror/lang-javascript';
import { language, syntaxTree } from '@codemirror/language';
import { Prec, type EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { unmaskedLanguage } from './codemirror-conflict-mask';

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>;

const NAME_NODES = new Set(['JSXIdentifier', 'JSXBuiltin', 'JSXNamespacedName', 'JSXMemberExpression']);

/** 开始 / 结束标签里的名字;片段(`<>` / `</>`)→ 空串。 */
function tagName(state: EditorState, tag: SyntaxNode): string {
  for (let ch = tag.firstChild; ch; ch = ch.nextSibling) {
    if (NAME_NODES.has(ch.name)) return state.doc.sliceString(ch.from, ch.to);
  }
  return '';
}

/** 元素的开始标签名(JSXOpenTag / 片段);自闭合 → null。 */
function openName(state: EditorState, element: SyntaxNode): string | null {
  const open = element.firstChild;
  return open && (open.name === 'JSXOpenTag' || open.name === 'JSXFragmentTag') ? tagName(state, open) : null;
}

/** TypeScript isUnclosedTag:没有同名的结束标签,或同名的外层元素也未闭合。 */
function isUnclosed(state: EditorState, element: SyntaxNode, name: string): boolean {
  const close = element.lastChild;
  if (!close || close.name !== 'JSXCloseTag' || tagName(state, close) !== name) return true;
  const parent = element.parent;
  return parent?.name === 'JSXElement' && openName(state, parent) === name && isUnclosed(state, parent, name);
}

/*
 * .tsx 里开始标签样的 `<…` 其实是箭头函数的泛型参数:同 TypeScript isParenthesizedArrowFunctionExpressionWorker 的 JSX 分支 ——
 * `<` 后(可选 `const`)标识符之后是 `,` / `=`,或是 `extends` 且其后不是 `=` / `>` / `/`(那是名为 extends 的属性)。lezer
 * 把 `<T,>`、`<T extends X>` 解析成 TypeParamList(本就不补),`<T = string>`、`<const T,>` 却解析成 JSX 开始标签,按文本补判。
 */
const TSX_TYPE_PARAMS = /^<\s*(?:const\s+)?[A-Za-z_$][\w$]*\s*(?:[,=]|extends(?![\w$])\s*[^\s=>/])/;

function isTsxTypeParams(state: EditorState, tag: SyntaxNode): boolean {
  return unmaskedLanguage(state.facet(language)) === tsxLanguage && TSX_TYPE_PARAMS.test(state.doc.sliceString(tag.from, tag.to));
}

const android = typeof navigator === 'object' && /Android\b/.test(navigator.userAgent);

const handler = EditorView.inputHandler.of((view, from, to, text, defaultInsert) => {
  if (
    text !== '>' ||
    from !== to ||
    (android ? view.composing : view.compositionStarted) ||
    view.state.readOnly ||
    !javascriptLanguage.isActiveAt(view.state, from, -1)
  ) {
    return false;
  }
  const base = defaultInsert();
  const { state } = base;
  const tree = syntaxTree(state);
  let atTag = false;
  const closeTags = state.changeByRange((range) => {
    const { head } = range;
    if (state.doc.sliceString(head - 1, head) !== '>') return { range };
    const end = tree.resolveInner(head, -1); // 刚输入的 `>`(开始标签 / 片段的 JSXEndTag)
    const open = end.name === 'JSXEndTag' ? end.parent : null;
    const tag = open && (open.name === 'JSXOpenTag' || open.name === 'JSXFragmentTag') ? open : null;
    const element = tag?.parent;
    if (!tag || tag.to !== head || element?.name !== 'JSXElement') return { range };
    atTag = true;
    if (/^\/?>/.test(state.doc.sliceString(head, head + 2))) return { range };
    const name = tagName(state, tag);
    if (tag.name === 'JSXOpenTag' && (name === '' || isTsxTypeParams(state, tag))) return { range };
    if (!isUnclosed(state, element, name)) return { range };
    return { range, changes: { from: head, insert: `</${name}>` } };
  });
  if (!atTag) return false;
  // 在标签末尾时不补也接管(返回 true):否则上游 autoCloseTags 会在光标后有内容时照补
  view.dispatch(closeTags.changes.empty ? [base] : [base, state.update(closeTags, { userEvent: 'input.complete', scrollIntoView: true })]);
  return true;
});

/** 放在 javascript({ jsx: true }) 之后也先于其 autoCloseTags 生效。 */
export const jsxAutoCloseTags: Extension = Prec.high(handler);
