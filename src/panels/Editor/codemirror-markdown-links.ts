// Markdown 源码模式(CodeMirror):Cmd/Ctrl+click 链接跳转(VSCode Markdown 文档链接同;编辑 / 预览模式见 MilkdownEditor)。
// 按 lang-markdown 语法树取链接地址:`[文字](地址)`、`![alt](地址)`、`<地址>` 自动链接、裸 URL;引用式链接等无地址的不处理。
// 地址去掉尖括号与反斜杠转义(CommonMark;`./a\(b.md` → `./a(b.md`,与编辑 / 预览模式、查找文件引用同一结果)。尖括号地址里有转义的
// `\<` `\>`(路径补全插入的 `<./a\<b\>.md>`)lezer 认不出链接 → 按所在行的 `[…](<…>)` 文字兜底(代码里的不算)。
// 命中链接时吞掉这次按下(不移动光标;添加光标是 ⌥ 单击,见 editor-mouse-multicursor),地址交给 onLink(EditorPanel 的 resolveLink 路由)。
// BDD: src/__tests__/markdown-anchor-links/

import { syntaxTree } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import type { EditorState, Extension } from '@codemirror/state';
import { unescapeDestination } from './markdown-document-links';
import { isLinkActivationModifier } from '@/lib/link-activation';

/** pos 处的 Markdown 链接地址;不在链接上 → null。 */
export function markdownLinkHrefAt(state: EditorState, pos: number): string | null {
  const tree = syntaxTree(state);
  for (const side of [1, -1] as const) {
    for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, side); node; node = node.parent) {
      if (node.name === 'Link' || node.name === 'Image') {
        const url = node.getChild('URL');
        if (!url) return angleLinkHrefAt(state, pos);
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
      if (node.name === 'URL' && !LINK_PARENTS.has(node.parent?.name ?? '')) return unwrap(state.sliceDoc(node.from, node.to), false);
      if (CODE.has(node.name)) return null;
      if (node.name === 'Paragraph' || node.name === 'Document') break;
    }
  }
  return angleLinkHrefAt(state, pos);
}

/** CommonMark 邮箱自动链接的地址形状(spec 6.5 email autolink)。 */
const EMAIL_AUTOLINK =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

const LINK_PARENTS: ReadonlySet<string> = new Set(['Link', 'Image', 'Autolink']);
const CODE: ReadonlySet<string> = new Set(['InlineCode', 'CodeText', 'FencedCode', 'CodeBlock', 'HTMLBlock', 'CommentBlock']);

/** 链接文字 + 尖括号目标(可带标题),目标里允许转义(CommonMark link destination)。 */
const ANGLE_LINK = /!?\[(?:[^[\]\\]|\\.|\[[^[\]]*\])*\]\(\s*<((?:[^<>\n\\]|\\.)*)>(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)/g;

/**
 * lezer 认不出的尖括号链接:pos 所在行里覆盖 pos 的 `[…](<…>)`(起点在代码里的不算)。`[` 前有奇数个反斜杠 = 转义的方括号,
 * 不是链接(CommonMark / Milkdown 渲染成文字),从下一个字符起再找。
 */
function angleLinkHrefAt(state: EditorState, pos: number): string | null {
  const line = state.doc.lineAt(pos);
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
  // 引用定义 `[r]: <…>`:尖括号里有转义的 `\<` / `\>` 时 lezer 认不出它是定义(路径补全会插入这种写法),当成段落 → 兜底。
  // 只认从这一行起头的段落(定义不能打断段落,上一行是段落文字时这行只是续行;引用块 / 列表里段落从标记之后起),
  // 目标后只能跟标题(CommonMark 4.7):此前按行首文字匹配,段落续行、目标后跟着文字的也当链接打开
  let para: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(pos, 1);
  while (para && para.name !== 'Paragraph') para = para.parent;
  if (!para || para.from < line.from) return null;
  const def = ANGLE_REFERENCE_DEFINITION.exec(state.sliceDoc(para.from, line.to));
  if (!def || pos > para.from + def[1]!.length) return null;
  const href = unescapeDestination(def[2]!);
  return href === '' ? null : href;
}

/** 段落开头的引用定义,目标写在尖括号里,后面只能跟标题(脚注定义 `[^x]:` 不算)。组 1 = 到 `>` 为止,组 2 = 尖括号里的目标。 */
const ANGLE_REFERENCE_DEFINITION =
  /^(\[(?!\^)(?:[^[\]\\]|\\.)+\]:[ \t]*<((?:[^<>\n\\]|\\.)*)>)(?:[ \t]+(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?[ \t]*$/;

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
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos === null) return false;
      const href = markdownLinkHrefAt(view.state, pos);
      if (href === null) return false;
      e.preventDefault();
      onLink(href);
      return true;
    },
  });
}
