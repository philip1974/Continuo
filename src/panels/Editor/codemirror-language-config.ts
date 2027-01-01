// VSCode 语言配置(vscode-language-config)接到 CodeMirror:
// - 注释符 / 自动闭合括号:按文件语言覆盖语言包的 commentTokens / closeBrackets(languageData,优先级高于语言包);包裹选区的
//   字符对(surroundingPairs)与自动闭合的「光标后字符」(autoCloseBefore)交给 codemirror-auto-closing;
// - 折叠:`#region` 一类标记成对折叠(与语法树折叠共存);语言没有语法树折叠(旧式模式 / 纯文本)时按缩进折叠 —— VSCode 无
//   折叠提供程序时同样用缩进 + 标记(indentRangeProvider);
// - YAML / Dockerfile:回车时光标前的文本匹配 increaseIndentPattern → 下一行多缩一级;
// - 语言给不出缩进时回车按括号缩进(VSCode OnEnterSupport 的 brackets 规则);
// - 行首(只有空白)键入右括号对齐到匹配左括号所在行的缩进(VSCode electric character)。
// 缩进层级与缩进 / 标记折叠的规则 Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/common/model/utils.ts(computeIndentLevel)、src/vs/editor/contrib/folding/browser/indentRangeProvider.ts(computeRanges)。
// BDD: src/__tests__/editor-language-config/

import { countColumn, EditorState, Facet, Prec, type Extension, type Line, type Text } from '@codemirror/state';
import {
  foldNodeProp,
  foldService,
  getIndentation,
  getIndentUnit,
  indentService,
  type IndentContext,
  indentString,
  language,
  LanguageSupport,
  LRLanguage,
  matchBrackets,
  StreamLanguage,
  syntaxTree,
  type Language,
} from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import { isNonCodeAt } from './codemirror-non-code';
import { languageIdentity } from './codemirror-long-line';
import { vscodeLanguageConfig, type FoldingRules } from './vscode-language-config';
import { autoCloseBefore, QUOTE_NOT_IN, SURROUNDING_PAIRS } from './codemirror-auto-closing';

/** 当前文件语言的折叠规则(随语言配置进语言 Compartment;未给 = 无标记、非 offSide)。 */
const foldingRules = Facet.define<FoldingRules, FoldingRules>({ combine: (values) => values[0] ?? {} });

/** 当前文件语言 VSCode brackets 里的单字符右括号(键入回缩只认这些;未给 = `)]}`)。 */
const electricBrackets = Facet.define<string, string>({ combine: (values) => values[0] ?? ')]}' });

/** 文档语言 brackets 里的右括号(不看嵌入语言)。 */
export function ownCloseBrackets(state: EditorState): string {
  return state.facet(electricBrackets);
}

/**
 * pos 处语言 brackets 里的右括号(`)]}` 的子集;VSCode 按光标处的语言取配置):html / xml 没有 `[]`、json 没有 `()`;嵌入的其它语言
 * 区间(HTML 里的 <script>)按默认 `)]}`。
 */
export function languageCloseBracketsAt(state: EditorState, pos: number): string {
  const own = ownCloseBrackets(state);
  if (own === ')]}') return own;
  const top = state.facet(language);
  return top && top.isActiveAt(state, pos, 1) ? own : ')]}';
}

/** 当前文件语言是否 offSide(Python / YAML 一类:块尾空行归下一块;缩进参考线的空行级数也按它)。 */
export function isOffSide(state: EditorState): boolean {
  return state.facet(foldingRules).offSide === true;
}

/** VSCode computeIndentLevel:空白行 → -1;tab 推进到下一个 tabSize 的整数倍。 */
export function indentLevel(text: string, tabSize: number): number {
  let indent = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 32) indent++;
    else if (ch === 9) indent = indent - (indent % tabSize) + tabSize;
    else return indent;
  }
  return -1;
}

/**
 * 折叠范围向下最多找这么多行:折叠 gutter 在每次按键 / 滚动时对视口里每一行各问一次,不设上限的话「其下整篇更深 / 全是空行」的行
 * 每次都扫到文档末尾(800 万行 ≈ 1.8 秒)。超过上限的块不可折叠。
 */
export const FOLD_SCAN_MAX_LINES = 50_000;
/**
 * 长扫描按 FOLD_CHUNK_LINES 行一段做摘要并按文档(Text 对象;每次编辑换新)缓存:视口里上百行都是超大块的祖先(逐级嵌套的阶梯)时,
 * 每行各扫 5 万行合计是数秒;有了摘要,同一段只逐行看一次,之后每次询问整段跳过。结果与逐行扫描完全一致(不设「预算」:
 * 预算用完后缩短扫描会让找得到块尾的大块也不可折叠)。
 */
const FOLD_CHUNK_LINES = 1000;
/** 一段里非空行的最小缩进(没有非空行 = Infinity)与最后一个非空行的行号(没有 = -1)。 */
type IndentChunk = { min: number; last: number };
const indentChunks = new WeakMap<Text, { tabSize: number; chunks: Map<number, IndentChunk> }>();
function indentChunkOf(doc: Text, first: number, tabSize: number): IndentChunk {
  let cache = indentChunks.get(doc);
  if (!cache || cache.tabSize !== tabSize) indentChunks.set(doc, (cache = { tabSize, chunks: new Map() }));
  let c = cache.chunks.get(first);
  if (c) return c;
  c = { min: Infinity, last: -1 };
  for (let n = first; n < first + FOLD_CHUNK_LINES; n++) {
    const level = indentLevel(doc.line(n).text, tabSize);
    if (level < 0) continue;
    if (level < c.min) c.min = level;
    c.last = n;
  }
  cache.chunks.set(first, c);
  return c;
}
/** 一段里标记深度的净变化与途中的最低点(相对段首)。 */
type MarkerChunk = { delta: number; low: number };
const markerChunks = new WeakMap<Text, WeakMap<object, Map<number, MarkerChunk>>>();
function markerChunkOf(doc: Text, first: number, m: NonNullable<FoldingRules['markers']>): MarkerChunk {
  let byRule = markerChunks.get(doc);
  if (!byRule) markerChunks.set(doc, (byRule = new WeakMap()));
  let chunks = byRule.get(m);
  if (!chunks) byRule.set(m, (chunks = new Map()));
  let c = chunks.get(first);
  if (c) return c;
  c = { delta: 0, low: 0 };
  for (let n = first; n < first + FOLD_CHUNK_LINES; n++) {
    const text = doc.line(n).text;
    if (m.start.test(text)) c.delta++;
    else if (m.end.test(text) && --c.delta < c.low) c.low = c.delta;
  }
  chunks.set(first, c);
  return c;
}
/** 第 n 行起是不是一整段(段按行号对齐)且整段都在 stop 之内。 */
function wholeChunkAt(n: number, stop: number): boolean {
  return (n - 1) % FOLD_CHUNK_LINES === 0 && n + FOLD_CHUNK_LINES - 1 <= stop;
}

/** 标记折叠:起始标记行 → 同层配对的结束标记行(含结束行;嵌套按层配对,配不上 → null,当普通行)。 */
function markerRange(doc: Text, line: Line, m: NonNullable<FoldingRules['markers']>): { from: number; to: number } | null {
  if (!m.start.test(line.text)) return null;
  let depth = 1;
  const stop = Math.min(doc.lines, line.number + FOLD_SCAN_MAX_LINES);
  for (let n = line.number + 1; n <= stop; n++) {
    if (wholeChunkAt(n, stop)) {
      const c = markerChunkOf(doc, n, m);
      if (depth + c.low > 0) {
        depth += c.delta;
        n += FOLD_CHUNK_LINES - 1;
        continue;
      }
    }
    const text = doc.line(n).text;
    if (m.start.test(text)) depth++;
    else if (m.end.test(text) && --depth === 0) return { from: line.to, to: doc.line(n).to };
  }
  return null;
}

/**
 * 缩进折叠(与 VSCode computeRanges 的结果一致):本行之后、遇到第一个缩进不大于本行的非空行之前的各行;其间至少有一行更深。
 * 非 offSide:块尾空行算进块里(到那一行的上一行);offSide(Python / YAML 一类):块尾空行归下一块,块止于最后一个更深的行。
 */
function indentRange(doc: Text, line: Line, tabSize: number, offSide: boolean): { from: number; to: number } | null {
  const indent = indentLevel(line.text, tabSize);
  if (indent < 0) return null;
  let lastDeeper = -1;
  let end = doc.lines;
  if (doc.lines - line.number > FOLD_SCAN_MAX_LINES) end = -1; // 上限内没找到块尾 → 不可折叠
  const stop = Math.min(doc.lines, line.number + FOLD_SCAN_MAX_LINES);
  for (let n = line.number + 1; n <= stop; n++) {
    if (wholeChunkAt(n, stop)) {
      const c = indentChunkOf(doc, n, tabSize);
      if (c.min > indent) {
        if (c.last > 0) lastDeeper = c.last;
        n += FOLD_CHUNK_LINES - 1;
        continue;
      }
    }
    const level = indentLevel(doc.line(n).text, tabSize);
    if (level < 0) continue;
    if (level <= indent) {
      end = n - 1;
      break;
    }
    lastDeeper = n;
  }
  if (lastDeeper < 0 || end < 0) return null;
  return { from: line.to, to: doc.line(offSide ? lastDeeper : end).to };
}

const indentedSass = new WeakMap<Language, boolean>();

/**
 * 缩进语法 Sass(.sass;@codemirror/lang-sass 的 indented 方言,与 SCSS 同名 sass)。只能按解析结果区分:缩进语法把更深一层的行
 * 解析成 Block,SCSS 的 Block 要花括号。每个语言对象只探测一次。
 */
function isIndentedSass(lang: Language): boolean {
  if (lang.name !== 'sass') return false;
  let hit = indentedSass.get(lang);
  if (hit === undefined) {
    hit = false;
    lang.parser.parse('a\n  b: c\n').iterate({
      enter: (node) => {
        if (node.name === 'Block') hit = true;
        return !hit;
      },
    });
    indentedSass.set(lang, hit);
  }
  return hit;
}

/**
 * 有语法树折叠的语言(Lezer 语法:JS / Python / YAML / Rust / Go …)不按缩进折叠;旧式模式与纯文本没有,按缩进。
 * 缩进语法 Sass 也按缩进:VSCode 无内置 Sass(.sass 按缩进折叠),lang-sass 的 Block 折叠终点落在下一条规则的行首,
 * 折叠后下一条规则的选择器会接到折叠行上。
 */
function hasSyntaxFolding(state: EditorState): boolean {
  const lang = state.facet(language);
  if (lang === null || lang instanceof StreamLanguage || isIndentedSass(lang)) return false;
  return !INDENT_FOLDED_SYNTAX.has(lang.name);
}

/**
 * 有 lezer 语法树、但 VSCode 没有内置语法折叠而按缩进(indentRangeProvider,offSide)折叠的语言:Python / YAML。lezer 的块节点
 * 止于最后一条语句(块尾同级缩进的注释露在折叠行下)、文件末尾的块连结尾换行一起折(末尾空行被藏)。
 */
const INDENT_FOLDED_SYNTAX: ReadonlySet<string> = new Set(['python', 'yaml']);

/**
 * marked 起点所在的语法树折叠(包住起点、比它先开始)止于 marked 终点之前。语法树还没解析到 marked 终点(大文件后台解析停在前面)
 * → 不判断(未完成的外层节点被截在解析前沿,看着像先结束;VSCode 按整篇算);省略结束标签的 HTML 元素(`<li>a`)不算区域(VSCode
 * htmlFolding 只给有匹配结束标签的元素)。
 */
function crossesEnclosingSyntaxFold(state: EditorState, marked: { from: number; to: number }): boolean {
  const tree = syntaxTree(state);
  if (tree.length < marked.to) return false;
  for (let node: SyntaxNode | null = tree.resolveInner(marked.from, 1); node; node = node.parent) {
    if (node.name === 'Element' && node.lastChild?.name !== 'CloseTag') continue;
    const prop = node.type.prop(foldNodeProp);
    const r: { from: number; to: number } | null = prop ? prop(node, state) : null;
    if (r && r.from < marked.from && r.to > marked.from && r.to < marked.to) return true;
  }
  return false;
}

const indentFoldedLanguages = new WeakMap<LRLanguage, LRLanguage>();

/**
 * Python / YAML(INDENT_FOLDED_SYNTAX)的语言包换成不提供语法树折叠的版本:缩进给不出区域时 CodeMirror foldable 会退到语法树
 *(括号 / 三引号字符串 / 流式序列),绕过只按缩进折叠的口径,还会与缩进折叠交叉(VSCode 这两种语言只有 indentRangeProvider)。
 */
export function withIndentOnlyFolding(support: LanguageSupport): LanguageSupport {
  const lang = support.language;
  if (!(lang instanceof LRLanguage) || !INDENT_FOLDED_SYNTAX.has(lang.name)) return support;
  let out = indentFoldedLanguages.get(lang);
  if (out === undefined) {
    out = lang.configure({ props: [foldNodeProp.add(() => () => null)] });
    indentFoldedLanguages.set(lang, out);
  }
  return new LanguageSupport(out, support.support);
}

/** 标记 / 缩进折叠(CodeEditor 常驻;foldService 先于语法树折叠求值,标记行之外交回语法树)。 */
export const markerAndIndentFolding: Extension = foldService.of((state, lineStart) => {
  const rules = state.facet(foldingRules);
  const line = state.doc.lineAt(lineStart);
  const marked = rules.markers ? markerRange(state.doc, line, rules.markers) : null;
  const syntax = hasSyntaxFolding(state);
  // 起点在某个语法树折叠里、终点越过它:与先开始的那个交叉 → 不算区域(VSCode sanitizeAndMerge 丢掉起点在栈顶区域内、终点越过的)
  if (marked && !(syntax && crossesEnclosingSyntaxFold(state, marked))) return marked;
  if (syntax) return null;
  return indentRange(state.doc, line, state.tabSize, rules.offSide === true);
});

/**
 * text 行的缩进再多一级:缩进只认空格 / tab(行首的全角空格是内容),多缩的一级对齐到下一个缩进位(VSCode
 * normalizeIndentation(indentation + '\t'):本行缩进不是缩进宽度整数倍时不多出零头)。
 */
function nextIndentStop(cx: IndentContext, text: string): number {
  const unit = getIndentUnit(cx.state);
  return Math.floor(cx.countColumn(text, text.search(/[^ \t]|$/)) / unit) * unit + unit;
}

/** 回车(光标处模拟换行)时按 increaseIndentPattern 加一级;其它情况交回语言包。 */
function increaseIndentService(pattern: RegExp): Extension {
  return indentService.of((cx, pos) => {
    if (cx.simulatedBreak !== pos) return undefined;
    const before = cx.lineAt(pos, -1);
    // 字符串 / 注释(YAML 标量、`#` 注释)里的括号不算(VSCode IndentationContextProcessor 测 indentationRules 前先去掉它们)
    let text = '';
    for (let i = 0; i < before.text.length; i++) {
      const ch = before.text[i]!;
      const at = before.from + i;
      if ('()[]{}'.includes(ch) && (isNonCodeAt(cx.state, at) || inYamlScalar(cx.state, at))) continue;
      text += ch;
    }
    if (!pattern.test(text)) return undefined;
    return nextIndentStop(cx, before.text);
  });
}

let probing = false;

/**
 * 回车时语言给不出缩进(旧式模式无 indent、Markdown、纯文本 → null)→ 光标前(去掉尾部空白)以左括号结尾时新行多缩一级;
 * 光标在 `{}` / `[]` / `()` 之间时右括号由 insertNewlineAndIndent 移到下一行、保持本行缩进。非代码区间(字符串 / 注释 / 正则 /
 * Markdown 行内代码,codemirror-non-code 同一口径)里的括号不算。
 * 语言自有缩进(JS / Lua …)或 YAML 的 increaseIndentPattern 给出结果时不改;超长行保护模式(不挂解析器,认不出注释 / 字符串)不用。
 * Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
 * src/vs/editor/common/languages/supports/onEnter.ts(OnEnterSupport 默认 brackets 的 IndentOutdent / Indent)、
 * supports/indentationLineProcessor.ts(去掉 string / comment / regex 记号里的括号)。
 */
export const bracketEnterIndent: Extension = [
  // @codemirror/commands 补丁(scripts/vite-codemirror-commands.ts nonCodeAt)回车拆括号对 / 并进光标后空白时问的「是不是字符串 / 注释 / 正则」
  EditorState.languageData.of(() => [
    {
      continuoNonCodeAt: (state: EditorState, pos: number) =>
        isNonCodeAt(state, pos) || inYamlScalar(state, pos) || inQuotedLegacyValue(state, pos),
    },
  ]),
  Prec.high(
    indentService.of((cx, pos) => {
      if (probing) return undefined;
      // 没有解析器(空语法树)时文档位置 0:getIndentation 判成「语法树覆盖到此处」给 0 列,首行行首回车丢掉本行缩进(其它行给 null
      // 沿用本行缩进)→ 同样给 null(IndentContext.simulatedBreak 对位置 0 的断点报 null,这里不看它)
      if (pos === 0 && syntaxTree(cx.state).length === 0) return null;
      if (cx.simulatedBreak !== pos) return undefined;
      let own: number | null;
      probing = true;
      try {
        own = getIndentation(cx, pos);
      } finally {
        probing = false;
      }
      if (own !== null) return own;
      // 超长行保护模式(有语言但不挂解析器):认不出注释 / 字符串,不按括号,沿用本行缩进
      if (cx.state.facet(language) === null && languageIdentity(cx.state) !== null) return null;
      // 不用 cx.lineAt:拆括号对(simulateDoubleBreak)时它对断点处返回空行
      const line = cx.state.doc.lineAt(pos);
      const before = line.text.slice(0, pos - line.from);
      const end = before.trimEnd().length - 1;
      if (end < 0 || !'([{'.includes(before[end]!) || isNonCodeAt(cx.state, line.from + end)) return null;
      return nextIndentStop(cx, before);
    }),
  ),
];

/**
 * 旧式模式(INI 等)的值记号 `quote` 里,位置是否在引号字符串里:按行首到该位置的引号配对扫描(VSCode ini.tmLanguage 的
 * string.quoted.double / single.ini 是行内任意位置 begin/end 配对,单引号认 `\\.` 转义,未闭合延续到行尾)。
 * 不带引号的值(`k = ( x )`)同记号,不是字符串;记号在 `=` / `:` 处断开,不能看整段首尾。
 */
function inQuotedLegacyValue(state: EditorState, pos: number): boolean {
  // 只认 INI / properties 模式:shell 等旧式模式也出 `quote` 记号,引号规则(转义、$( ) 不同
  if (state.facet(language)?.name !== 'properties') return false;
  if (syntaxTree(state).resolveInner(pos, 1).name !== 'quote') return false;
  const line = state.doc.lineAt(pos);
  const text = line.text.slice(0, pos - line.from);
  let open = '';
  // 第 0 列起的节头 `[...]` 整段是节名,里面的引号不开字符串(ini.tmLanguage `^(\[)(.*?)(\])`)
  for (let i = /^\[.*?\]/.exec(text)?.[0].length ?? 0; i < text.length; i++) {
    const ch = text[i]!;
    if (!open) {
      if (ch === '"' || ch === "'") open = ch;
    } else if (open === "'" && ch === '\\') i++;
    else if (ch === open) open = '';
  }
  return open !== '';
}

/**
 * YAML 普通 / 块标量(lezer YAML 的 Literal / BlockLiteralContent,高亮为 content,codemirror-non-code 不当字符串):VSCode 的记号是
 * string.unquoted.*(String),值里的括号不回缩。只用于键入回缩,不改括号配对口径。
 */
function inYamlScalar(state: EditorState, pos: number): boolean {
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (n.name === 'Literal' || n.name === 'BlockLiteralContent') return true;
  }
  return false;
}

/**
 * 键入右括号回缩(VSCode electric character):单光标、无选区、行上括号前只有空白时键入 `)` / `]` / `}`,把本行缩进对齐到匹配左括号
 * 所在行的缩进(左括号在同一行 / 配不上 → 不变);只认语言 VSCode brackets 里的右括号(html / xml 无 `]`);非代码区间与 YAML 标量
 * 里的括号、IME 组字、没有语言(纯文本 / 超长行保护模式)不做。
 * 语言包 indentOnInput 认得这一行时(JS / Java / CSS 的 `}` 等)交给语言自己的缩进(VSCode 同样先走 AutoIndentOperation)。
 * 与键入同一事务(同 indentOnInput;撤销不另断,已登记)。
 * Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
 * src/vs/editor/common/cursor/cursorTypeEditOperations.ts(InterceptorElectricCharOperation)、
 * src/vs/editor/common/languages/supports/electricCharacter.ts(BracketElectricCharacterSupport.onElectricCharacter)。
 */
export const electricCloseBracket: Extension = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent('input.type') || tr.isUserEvent('input.type.compose')) return tr;
  const start = tr.startState;
  if (start.selection.ranges.length !== 1 || !start.selection.main.empty || start.facet(language) === null) return tr;
  let at = -1;
  let changes = 0;
  tr.changes.iterChanges((fromA, toA, fromB, _toB, text) => {
    changes++;
    if (fromA === toA && text.length === 1 && ')]}'.includes(text.toString())) at = fromB;
  });
  if (changes !== 1 || at < 0) return tr;
  const { state } = tr;
  const line = state.doc.lineAt(at);
  const before = line.text.slice(0, at - line.from);
  if (/\S/.test(before)) return tr;
  if (start.languageDataAt<RegExp>('indentOnInput', start.selection.main.head).some((r) => r.test(before + state.sliceDoc(at, at + 1)))) {
    return tr;
  }
  // 只认语言 brackets 里的右括号(嵌入的其它语言区间按默认 `)]}`;VSCode 按光标处的语言取配置)
  const brackets = languageCloseBracketsAt(state, at);
  if (!brackets.includes(state.sliceDoc(at, at + 1))) return tr;
  if (isNonCodeAt(state, at) || inYamlScalar(state, at)) return tr;
  const match = matchBrackets(state, at + 1, -1);
  if (!match?.matched || !match.end) return tr;
  const open = state.doc.lineAt(match.end.from);
  if (open.number === line.number) return tr;
  // 缩进只认空格 / tab(VSCode getLeadingWhitespace;触发条件「光标前全是空白」仍按 \s):左括号行的全角空格 / NBSP 不算缩进,
  // 本行缩进之后、光标之前的全角空格 / NBSP 保留(VSCode 保留首个非空白列到光标之间的文字)
  const indent = indentString(state, countColumn(/^[ \t]*/.exec(open.text)![0], state.tabSize));
  const own = /^[ \t]*/.exec(before)![0];
  if (indent === own) return tr;
  return [tr, { changes: { from: line.from, to: line.from + own.length, insert: indent }, sequential: true }];
});

const EMPTY: Extension = [];
const cache = new Map<string, Extension>();

/** VSCode 语言 id 的配置扩展(同一 id 复用同一实例:重配置语言时不因扩展换新而重算);没有要补的 → 空。 */
export function languageConfigExtension(id: string | undefined): Extension {
  if (id === undefined) return EMPTY;
  const hit = cache.get(id);
  if (hit) return hit;
  const cfg = vscodeLanguageConfig(id);
  const parts: Extension[] = [];
  if (cfg?.folding) parts.push(foldingRules.of(cfg.folding));
  const data: Record<string, unknown> = {};
  if (cfg?.comments) data.commentTokens = cfg.comments;
  if (cfg?.closeBrackets) data.closeBrackets = cfg.closeBrackets;
  if (cfg?.surroundingPairs) data[SURROUNDING_PAIRS] = cfg.surroundingPairs;
  if (cfg?.quoteNotIn) data[QUOTE_NOT_IN] = cfg.quoteNotIn;
  // 语言包的 languageData 取第一个提供者的值:高优先级排在语言包之前
  if (Object.keys(data).length > 0) parts.push(Prec.high(EditorState.languageData.of(() => [data])));
  if (cfg?.autoCloseBefore) parts.push(autoCloseBefore.of(cfg.autoCloseBefore));
  if (cfg?.increaseIndent) parts.push(increaseIndentService(cfg.increaseIndent));
  if (cfg?.electricCloseBrackets !== undefined) parts.push(electricBrackets.of(cfg.electricCloseBrackets));
  const ext = parts.length > 0 ? parts : EMPTY;
  cache.set(id, ext);
  return ext;
}
