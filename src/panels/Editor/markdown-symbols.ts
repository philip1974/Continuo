// Markdown 文档符号(标题)—— 转到符号(⇧⌘O / Quick Open `@`)与侧栏「大纲」视图的数据源。
// 对齐 VSCode markdown-language-features 的 documentSymbolProvider(vscode-markdown-languageservice
// tableOfContents + documentSymbols):
//   - 收集全文所有标题(复用锚点链接同一份源码解析 markdownHeadings:lezer,ATX / setext,含引用 / 列表项里的;代码块里的 `#`
//     不是标题;文首 frontmatter 抹成空白、行号不变;文字为渲染后的纯文本);空标题也收(与渲染出的标题节点按序号一一对应);
//   - 名称 = `'#'.repeat(级别) + ' ' + 纯文本`;
//   - 节范围:从标题行到下一个级别 ≤ 它的标题的前一行(没有则到文末);
//   - 嵌套:更深的标题挂到前面最近的更浅标题下。
// 本模块经 markdown-fragment 静态引入 lezer 解析器:调用方经 markdown-outline-model 的 markdownOutlineOf 动态加载,不进启动包。
// BDD: src/__tests__/markdown-outline/

import { headingsOf, parseMarkdownSource, type ParsedMarkdown } from './markdown-fragment';
import { EMPTY_OUTLINE, type MarkdownOutline } from './markdown-outline-model';
import { markdownParseWorkExceeds } from './markdown-parse-budget';

interface MutableSymbol {
  name: string;
  text: string;
  level: number;
  line: number;
  endLine: number;
  ordinal: number;
  children: MutableSymbol[];
}

/** 源码的行数(\n / \r\n / \r 都算换行,同 CodeMirror;末尾换行后的空行也算)。 */
function lineCount(text: string): number {
  let n = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) n++;
    else if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) i++;
      n++;
    }
  }
  return n;
}

/** 没有新的解析这么久后放下保留的语法树(之后第一次重解析整篇来过)。 */
export const RETAINED_PARSE_IDLE_MS = 30_000;

/**
 * 当前文档上次的解析结果(下次增量重解析的基础:大纲在编辑中每次停顿都要重解析,大文档整篇重解析会冻结界面近 1 秒)。
 * 语法树约为文档大小的 20–90 倍(9 MB 文档约 430 MB),所以只为一个文档保留一份:换文档、释放(大纲收起 / 卸载 / 离开该文档)、
 * 空闲 RETAINED_PARSE_IDLE_MS 后都放下。
 */
let retained: { readonly key: string; readonly parsed: ParsedMarkdown } | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

/** 放下保留的语法树(documentKey 给出时只在保留的正是该文档时放下)。 */
export function releaseMarkdownParse(documentKey?: string): void {
  if (documentKey !== undefined && retained?.key !== documentKey) return;
  retained = undefined;
  if (idleTimer !== undefined) clearTimeout(idleTimer);
  idleTimer = undefined;
}

/** 当前保留着语法树的文档(测试观察用)。 */
export function retainedMarkdownParseKey(): string | undefined {
  return retained?.key;
}

/**
 * 源码文本 → 标题符号(树 + 文档顺序)。documentKey = 文档身份(路径):给出时以该文档上次的结果增量重解析并保留这次的结果;
 * 不给(一次性解析)则整篇解析、不保留。
 */
export function parseMarkdownSymbols(source: string, documentKey?: string): MarkdownOutline {
  if (!source.includes('#') && !source.includes('=') && !source.includes('-')) return EMPTY_OUTLINE;
  // 与索引同口径:解析工作量超限的文档(病态嵌套 / 行内回扫,整篇同步解析要数秒)当它没有标题
  if (markdownParseWorkExceeds(source)) return EMPTY_OUTLINE;
  let parsed: ParsedMarkdown;
  if (documentKey === undefined) parsed = parseMarkdownSource(source);
  else {
    const previous = retained?.key === documentKey ? retained.parsed : undefined;
    // 先放下保留的再解析:别的文档的树此后不再被引用(峰值不叠两棵),同一文档的经 previous 复用
    releaseMarkdownParse();
    parsed = parseMarkdownSource(source, previous);
    retained = { key: documentKey, parsed };
    idleTimer = setTimeout(releaseMarkdownParse, RETAINED_PARSE_IDLE_MS);
  }
  const flat: MutableSymbol[] = headingsOf(parsed, { keepEmpty: true }).map((h, ordinal) => {
    const text = h.text.replace(/\s+/g, ' ');
    return { name: `${'#'.repeat(h.level)} ${text}`, text, level: h.level, line: h.line, endLine: 0, ordinal, children: [] };
  });
  if (flat.length === 0) return EMPTY_OUTLINE;
  // 没有 \r 时行数就是解析时已算好的行首数(不再逐字符数一遍)
  const lastLine = source.includes('\r') ? lineCount(source) : parsed.lineStarts.length;
  const roots: MutableSymbol[] = [];
  const stack: MutableSymbol[] = [];
  for (const sym of flat) {
    // 出栈的(级别 ≥ 当前)节到当前标题的前一行结束;仍在栈里的到文末
    while (stack.length > 0 && stack[stack.length - 1]!.level >= sym.level) {
      const done = stack.pop()!;
      done.endLine = Math.max(done.line, sym.line - 1);
    }
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(sym);
    else roots.push(sym);
    stack.push(sym);
  }
  for (const open of stack) open.endLine = lastLine;
  return { roots, flat };
}
