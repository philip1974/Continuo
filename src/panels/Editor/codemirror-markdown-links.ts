// Markdown 源码模式(CodeMirror):Cmd/Ctrl+click 链接跳转(VSCode Markdown 文档链接同;编辑 / 预览模式见 MilkdownEditor)。
// 按 lang-markdown 语法树取链接地址:`[文字](地址)`、`![alt](地址)`、`<地址>` 自动链接、裸 URL;引用式链接等无地址的不处理。
// 地址去掉尖括号与反斜杠转义(CommonMark;`./a\(b.md` → `./a(b.md`,与编辑 / 预览模式、查找文件引用同一结果)。尖括号地址里有转义的
// `\<` `\>`(路径补全插入的 `<./a\<b\>.md>`)lezer 认不出链接 → 按所在行的 `[…](<…>)` 文字兜底(代码里的不算)。
// 命中链接时吞掉这次按下(不移动光标;添加光标是 ⌥ 单击,见 editor-mouse-multicursor),地址交给 onLink(EditorPanel 的 resolveLink 路由)。
// BDD: src/__tests__/markdown-anchor-links/

import { posAtCoordsOnText } from './codemirror-pos-on-text';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import type { EditorState, Extension } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { ANGLE_LINK, ANGLE_LINK_MAX_WORK, angleLinkWork, leadingDefinitions, unescapeDestination } from './markdown-document-links';
import { isLinkDestination, markdownSourceParser } from './markdown-fragment';
import { isLinkActivationModifier } from '@/lib/link-activation';

/** pos 处的 Markdown 链接地址;不在链接上 → null。 */
export function markdownLinkHrefAt(state: EditorState, pos: number): string | null {
  const tree = syntaxTree(state);
  const charAt = (i: number) => state.sliceDoc(i, i + 1);
  for (const side of [1, -1] as const) {
    let textUrl: SyntaxNode | null = null;
    for (let node: SyntaxNode | null = tree.resolveInner(pos, side); node; node = node.parent) {
      if (node.name === 'URL' && LINK_OR_IMAGE.has(node.parent?.name ?? '') && !isLinkDestination(node, charAt)) textUrl = node;
      if (node.name === 'Link' || node.name === 'Image') {
        // 取 `(` 之后的地址:链接文字里的裸链接(`[https://a.com](./b.md)`)也是 Link 下的 URL,getChild 会先拿到它
        const url = node.getChildren('URL').find((u) => isLinkDestination(u, charAt));
        // 没有地址:标签有定义 → 引用式链接(不处理,文字不是可点的网址);没有定义(`[https://a.com]` 单独出现)→ remark-gfm 当作
        // `[` + 裸链接 + `]`,点中的文字裸链接照常打开(编辑模式同样可点)
        if (!url) {
          if (textUrl && !referenceDefined(state, node)) return bareAutolinkHref(unwrap(state.sliceDoc(textUrl.from, textUrl.to), false));
          return angleLinkHrefAt(state, pos) ?? (referenceDefined(state, node) ? null : gfmBareUrlAt(state, pos));
        }
        return unwrap(state.sliceDoc(url.from, url.to), true);
      }
      if (node.name === 'Autolink') {
        const url = node.getChild('URL');
        const href = url ? unwrap(state.sliceDoc(url.from, url.to), false) : null;
        // 邮箱自动链接 `<foo@bar.com>`(CommonMark):地址是 mailto:(同编辑 / 预览模式),此前当作相对路径去打开名叫它的文件
        return href !== null && EMAIL_AUTOLINK.test(href) ? `mailto:${href}` : href;
      }
      // 引用定义 `[r]: 目标` 的目标与行内链接目标同一语法(CommonMark 4.7):去反斜杠转义、解字符引用(同行内链接、查找文件引用)
      if (node.name === 'URL' && node.parent?.name === 'LinkReference') return unwrap(state.sliceDoc(node.from, node.to), true);
      // 裸 URL(GFM 自动链接);链接 / 图片 / 自动链接里的 URL 交给上一级
      if (node.name === 'URL' && !LINK_PARENTS.has(node.parent?.name ?? '')) return bareAutolinkHref(unwrap(state.sliceDoc(node.from, node.to), false));
      if (CODE.has(node.name)) return null;
      if (node.name === 'Paragraph' || node.name === 'Document') break;
    }
  }
  return angleLinkHrefAt(state, pos) ?? gfmBareUrlAt(state, pos);
}

/** 只按所在行解析找裸链接的行长上限(超长行不找:GFM 裸链接识别对行内片段回扫,按平方增长)。 */
const BARE_URL_LINE_MAX = 4_000;
const BARE_URL_TEXT_PARENTS: ReadonlySet<string> = new Set(['Paragraph', 'ATXHeading1', 'ATXHeading2', 'ATXHeading3', 'ATXHeading4', 'ATXHeading5', 'ATXHeading6', 'SetextHeading1', 'SetextHeading2', 'TableCell', 'Link', 'Emphasis', 'StrongEmphasis', 'Strikethrough']);

/**
 * 源码模式的解析器基底是 CommonMark(高亮 / 折叠;整篇加 GFM 裸链接识别会让多网址的长段落解析按平方变慢),语法树里没有裸链接:
 * 点在正文文字上时只按所在行用 GFM 解析器(markdownSourceParser,同大纲 / 文档链接)找裸链接 —— `https://…` / `www.…` / 裸邮箱,
 * 同编辑 / 预览模式的 remark-gfm、VSCode 编辑器的网址可点。代码 / HTML 里的不算(语法树先判)。
 */
function gfmBareUrlAt(state: EditorState, pos: number): string | null {
  const inner = syntaxTree(state).resolveInner(pos, 1);
  let inText = false;
  for (let node: SyntaxNode | null = inner; node; node = node.parent) {
    if (CODE.has(node.name) || node.name === 'HTMLTag' || node.name === 'Comment' || node.name === 'URL') return null;
    if (BARE_URL_TEXT_PARENTS.has(node.name)) inText = true;
  }
  if (!inText) return null;
  const line = state.doc.lineAt(pos);
  if (line.length > BARE_URL_LINE_MAX) return null;
  // 单独解析丢了上下文:主树已判定这里是段落文字,去掉行首引用标记、前面垫一行段落文字 —— 段落续行单独看会成缩进代码
  //(`hello\n    https://…`)或引用定义(`para\n[y]: www.a.com`),垫行后它们都是续行(缩进 ≥ 4 不能打断段落)。缩进本身不剥:剥掉后
  // `    <div> https://…` 会成能打断段落的 HTML 块 / 围栏
  const indent = /^(?:[ \t]{0,3}>[ \t]?)*/.exec(line.text)![0].length;
  if (pos - line.from < indent) return null;
  const text = `x\n${line.text.slice(indent)}`;
  const tree = markdownSourceParser.parse(text);
  const offset = pos - line.from - indent + 2;
  const charAt = (i: number) => text.slice(i, i + 1);
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(offset, side); node; node = node.parent) {
      if (node.name !== 'URL') continue;
      const parent = node.parent?.name ?? '';
      // 单独解析这一行时成了引用定义 / 自动链接 / 链接地址:不是裸链接(在全文里它是段落续行等,也不该按裸链接打开)
      if (parent === 'Autolink' || parent === 'LinkReference' || ((parent === 'Link' || parent === 'Image') && isLinkDestination(node, charAt))) return null;
      return bareAutolinkHref(unwrap(text.slice(node.from, node.to), false));
    }
  }
  return null;
}

/** CommonMark 邮箱自动链接的地址形状(spec 6.5 email autolink)。 */
const EMAIL_AUTOLINK =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

const LINK_PARENTS: ReadonlySet<string> = new Set(['Link', 'Image', 'Autolink']);

/**
 * GFM 裸链接(文字里识别出的网址)补协议,同 remark-gfm(编辑 / 预览模式):`www.` 开头 → `http://`,裸邮箱 → `mailto:`。
 * 此前原样返回,⌘ 单击被当成工作区相对路径打开同名本地文件。只用于裸链接,不碰 `[x](www.notes.md)` 这类显式地址。
 */
function bareAutolinkHref(text: string | null): string | null {
  if (text === null) return null;
  // lezer 的 GFM 裸链接不剥结尾的引号(`"https://a.com/x"` 收进 `"`):同 remark-gfm / cmark-gfm 去掉
  text = text.replace(/["']+$/, '');
  if (/^www\./i.test(text)) return `http://${text}`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text) && /^[^\s/@:]+@[^\s/@:]+\.[^\s/@:]+$/.test(text)) return `mailto:${text}`;
  return text;
}
const LINK_OR_IMAGE: ReadonlySet<string> = new Set(['Link', 'Image']);

/** 引用标签规范化(CommonMark:去两端空白、内部空白折成一个、Unicode 大小写折叠;同 micromark normalizeIdentifier 先小写再大写,ẞ ≡ ss)。 */
// 只折叠 ASCII 空白(micromark 原样:NBSP / 全角空格是标签内容)
const normalizeLabel = (label: string): string =>
  label.replace(/[\t\n\r ]+/g, ' ').replace(/^ | $/g, '').toLowerCase().toUpperCase();

/** 无地址的链接 / 图片(`[x][r]` / `[x][]` / `[x]`)的标签在文档里有引用定义(`[r]: …`)。 */
function referenceDefined(state: EditorState, link: SyntaxNode): boolean {
  const marks = link.getChildren('LinkMark');
  const label = link.getChild('LinkLabel');
  const explicit = label ? state.sliceDoc(label.from + 1, label.to - 1) : '';
  const name = normalizeLabel(explicit !== '' ? explicit : marks.length >= 2 ? state.sliceDoc(marks[0]!.to, marks[1]!.from) : '');
  if (name === '') return false;
  let found = false;
  // 定义可在文档任何位置(常在末尾):解析到文档末尾再找(点击时一次,有时间预算;此前只看已解析的部分,长文档末尾的定义找不到)
  (ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state)).iterate({
    enter: (n) => {
      if (found) return false;
      if (n.name !== 'LinkReference') return undefined;
      const l = n.node.getChild('LinkLabel');
      if (l && normalizeLabel(state.sliceDoc(l.from + 1, l.to - 1)) === name) found = true;
      return false;
    },
  });
  return found;
}
const CODE: ReadonlySet<string> = new Set(['InlineCode', 'CodeText', 'FencedCode', 'CodeBlock', 'HTMLBlock', 'CommentBlock']);


/**
 * lezer 认不出的尖括号链接:pos 所在行里覆盖 pos 的 `[…](<…>)`(起点在代码里的不算)。`[` 前有奇数个反斜杠 = 转义的方括号,
 * 不是链接(CommonMark / Milkdown 渲染成文字),从下一个字符起再找。
 */
function angleLinkHrefAt(state: EditorState, pos: number): string | null {
  const line = state.doc.lineAt(pos);
  if (angleLinkWork(line.text) > ANGLE_LINK_MAX_WORK) return null;
  const re = new RegExp(ANGLE_LINK.source, 'g');
  for (let m = re.exec(line.text); m !== null; m = re.exec(line.text)) {
    const bracket = m.index + (m[0].startsWith('!') ? 1 : 0);
    let slashes = 0;
    while (bracket - slashes > 0 && line.text[bracket - slashes - 1] === '\\') slashes += 1;
    if (slashes % 2 === 1) {
      re.lastIndex = m.index + 1;
      continue;
    }
    const from = line.from + m.index;
    if (pos < from || pos > from + m[0].length) continue;
    for (let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(from, 1); node; node = node.parent) {
      if (CODE.has(node.name)) return null;
    }
    const href = unescapeDestination(m[1]!);
    return href === '' ? null : href;
  }
  // 引用定义 `[r]: <…>`:尖括号里有转义的 `\<` / `\>` 时 lezer 认不出它是定义(路径补全会插入这种写法),连同其后的定义整段当成段落
  // → 按段落开头连着的定义兜底(leadingDefinitions:段落续行、目标后跟着文字的不算)。点在行尾(`>` 之后)时 pos 右侧已出段落,再看左侧
  const tree = syntaxTree(state);
  for (const side of [1, -1] as const) {
    let para: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, side);
    while (para && para.name !== 'Paragraph' && para.name !== 'SetextHeading1' && para.name !== 'SetextHeading2') para = para.parent;
    if (!para) continue;
    for (const d of leadingDefinitions(state.sliceDoc(para.from, para.to))) {
      if (pos < para.from + d.from || pos > para.from + d.to) continue;
      const href = unescapeDestination(d.raw);
      return href === '' ? null : href;
    }
    return null;
  }
  return null;
}


/** 去尖括号;链接 / 图片的目标再去反斜杠转义(自动链接没有转义)。 */
function unwrap(url: string, destination: boolean): string | null {
  const inner = url.startsWith('<') && url.endsWith('>') ? url.slice(1, -1) : url;
  const s = destination ? unescapeDestination(inner) : inner;
  return s === '' ? null : s;
}

/** 修饰键单击链接(mac ⌘ / 其它 Ctrl)→ onLink(href)。getOnLink 每次取最新回调(未给 → 不处理)。 */
export function markdownLinkClickExtension(getOnLink: () => ((href: string) => void) | undefined): Extension {
  return EditorView.domEventHandlers({
    mousedown: (e, view) => {
      if (e.button !== 0 || !isLinkActivationModifier(e) || e.altKey || e.shiftKey) return false;
      const onLink = getOnLink();
      if (!onLink) return false;
      const pos = posAtCoordsOnText(view, e.clientX, e.clientY);
      if (pos === null) return false;
      const href = markdownLinkHrefAt(view.state, pos);
      if (href === null) return false;
      e.preventDefault();
      onLink(href);
      return true;
    },
  });
}
