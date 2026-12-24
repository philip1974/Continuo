// 扩展 / 收缩选区(VSCode editor.action.smartSelect.expand / shrink)的候选序列:照 VSCode provideSelectionRanges 合并
// - 单词提供者(总有,editor.smartSelect.selectSubwords 默认开):子词(camelCase / snake_case / kebab-case 的一段)→ 单词
//  (VSCode 默认 wordDefinition DEFAULT_WORD_REGEXP)→ 全是空白的行 → 整个文档;
// - 括号提供者(VSCode 无语言提供者时才加;这里总加,语言提供者的「括号内部」由它补上):包住光标的每对 () [] {} 先内部、再连括号;
//   多行括号再加「括号所在行行首非空白起 / 行首起」两级(左括号单独一行时取上一行);非代码区间(字符串 / 注释 / 正则 / 带引号的
//   键 / Markdown 行内代码,见 codemirror-non-code;旧式模式也认得;模板 / 格式化字符串的插值是代码)里的括号一律不算(含光标
//   所在的);多光标共享一次扫描;
// - 语言提供者(CodeMirror 语法树):包住光标的语法节点;字符串类节点(含 JSON 键、HTML 属性值)首尾同为引号时另加引号内部。
//   叶子节点(标点 / 关键字 / 字符串 / 注释等记号)只在光标严格在其内部时算(光标贴在 `(` 后不选中 `(`)。
// 全部候选只留包含光标的,按起点降序、终点升序排好后只取逐层严格包含的;跨行时补「去首尾空白的整行 / 整行」两级
//(editor.smartSelect.selectLeadingAndTrailingWhitespace 默认开)。扩展从当前选区出发,只取包含整个选区的候选。
// 刻意差异:单词按 VSCode 默认 wordDefinition(各语言自己的 wordPattern 未移植);括号只认 () [] {};语法树节点代替各语言的
// SelectionRangeProvider(TS 语言服务等),层级随 CodeMirror 语法树。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/contrib/smartSelect/browser/smartSelect.ts(provideSelectionRanges、SelectionRanges.mov)、
// wordSelections.ts(WordSelectionRangeProvider)、bracketSelections.ts(BracketSelectionRangeProvider)、
// src/vs/editor/common/core/wordHelper.ts(DEFAULT_WORD_REGEXP / getWordAtText 的命中规则)。
// BDD: src/__tests__/editor-language-commands/

import { EditorSelection, type EditorState, type SelectionRange, type Text } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import { USUAL_WORD_SEPARATORS } from './codemirror-word-operations';
import { isStringLikeNode, nonCodeRanges } from './codemirror-non-code';

interface Span {
  from: number;
  to: number;
}

/** VSCode DEFAULT_WORD_REGEXP:`(-?\d*\.\d\w*)|([^<分隔符>\s]+)`。 */
const DEFAULT_WORD_REGEXP = new RegExp(
  `(-?\\d*\\.\\d\\w*)|([^${Array.from(USUAL_WORD_SEPARATORS, (c) => `\\${c}`).join('')}\\s]+)`,
  'g',
);

/** 光标(行内 0 起下标 col)所在的词(getWordAtText:第一个首尾含光标的匹配)。 */
function wordAtColumn(line: string, col: number): Span | null {
  DEFAULT_WORD_REGEXP.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DEFAULT_WORD_REGEXP.exec(line))) {
    if (m.index <= col && DEFAULT_WORD_REGEXP.lastIndex >= col) return { from: m.index, to: DEFAULT_WORD_REGEXP.lastIndex };
    if (m.index > col) return null;
  }
  return null;
}

const isLower = (c: number): boolean => c >= 97 && c <= 122;
const isUpper = (c: number): boolean => c >= 65 && c <= 90;
const UNDERLINE = 95;
const DASH = 45;

/** WordSelectionRangeProvider:子词、单词、空白行、整个文档。 */
function wordRanges(doc: Text, pos: number, out: Span[]): void {
  const line = doc.lineAt(pos);
  const word = wordAtColumn(line.text, pos - line.from);
  if (word) {
    // _addInWordRanges
    const text = line.text.slice(word.from, word.to);
    const offset = pos - line.from - word.from;
    let start = offset;
    let end = offset;
    let lastCh = 0;
    for (; start >= 0; start--) {
      const ch = text.charCodeAt(start);
      if (start !== offset && (ch === UNDERLINE || ch === DASH)) break;
      else if (isLower(ch) && isUpper(lastCh)) break;
      lastCh = ch;
    }
    start += 1;
    for (; end < text.length; end++) {
      const ch = text.charCodeAt(end);
      if (isUpper(ch) && isLower(lastCh)) break;
      else if (ch === UNDERLINE || ch === DASH) break;
      lastCh = ch;
    }
    if (start < end) out.push({ from: line.from + word.from + start, to: line.from + word.from + end });
    out.push({ from: line.from + word.from, to: line.from + word.to });
  }
  if (line.length > 0 && /^[ \t]*$/.test(line.text)) out.push({ from: line.from, to: line.to });
  out.push({ from: 0, to: doc.length });
}

/** 括号扫描的最大距离(VSCode 按耗时限制,这里按字符数)。 */
const MAX_BRACKET_SCAN = 100_000;
const OPEN_OF: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };
const OPENING = '([{';

/** 行首第一个非空白(空格 / tab)的偏移;整行空白 → null。 */
function firstNonWhitespace(doc: Text, lineNumber: number): number | null {
  const line = doc.line(lineNumber);
  const i = line.text.search(/[^ \t]/);
  return i < 0 ? null : line.from + i;
}
function lastNonWhitespaceEnd(doc: Text, lineNumber: number): number | null {
  const line = doc.line(lineNumber);
  const m = /[^ \t][ \t]*$/.exec(line.text);
  return m ? line.from + m.index + 1 : null;
}

/** 未配对左括号的栈(不可变链表:光标处记下栈顶即快照)。 */
interface Opener {
  readonly at: number;
  readonly next: Opener | null;
}

/**
 * 包住各光标的括号对 [左括号, 右括号](左括号在光标前、右括号不在光标前;每类括号各自配对,字符串 / 注释里的一律不算)。
 * 多光标共享扫描:各光标前后 MAX_BRACKET_SCAN 的窗口重叠的合成一段,每段只从左到右扫一遍。
 */
function enclosingBrackets(state: EditorState, positions: readonly number[]): Map<number, Span[]> {
  const sorted = [...new Set(positions)].sort((a, b) => a - b);
  const result = new Map<number, Span[]>();
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1]! - sorted[j]! <= 2 * MAX_BRACKET_SCAN) j++;
    const from = Math.max(0, sorted[i]! - MAX_BRACKET_SCAN);
    const to = Math.min(state.doc.length, sorted[j]! + MAX_BRACKET_SCAN);
    scanBrackets(state, from, to, sorted.slice(i, j + 1), result);
    i = j + 1;
  }
  return result;
}

function scanBrackets(state: EditorState, from: number, to: number, cursors: readonly number[], result: Map<number, Span[]>): void {
  const nonCode = nonCodeRanges(state, from, to);
  const stacks: Record<string, Opener | null> = { '(': null, '[': null, '{': null };
  const match = new Map<number, number>();
  const snapshots: [number, (Opener | null)[]][] = [];
  const text = state.doc.sliceString(from, to);
  let s = 0;
  let c = 0;
  for (let k = 0; ; k++) {
    const at = from + k;
    for (; c < cursors.length && cursors[c] === at; c++) snapshots.push([at, Object.values(stacks)]);
    if (k >= text.length) break;
    const ch = text[k]!;
    const isOpen = OPENING.includes(ch);
    const open = isOpen ? ch : OPEN_OF[ch];
    if (open === undefined) continue;
    while (s < nonCode.length && nonCode[s + 1]! <= at) s += 2;
    if (s < nonCode.length && nonCode[s]! <= at) continue;
    const top = stacks[open] ?? null;
    if (isOpen) stacks[open] = { at, next: top };
    else if (top) {
      match.set(top.at, at);
      stacks[open] = top.next;
    }
  }
  for (const [pos, tops] of snapshots) {
    const pairs: Span[] = [];
    for (const top of tops) {
      for (let o = top; o; o = o.next) {
        const close = match.get(o.at);
        if (close === undefined) break;
        pairs.push({ from: o.at, to: close });
      }
    }
    result.set(pos, pairs);
  }
}

/** BracketSelectionRangeProvider:包住光标的每对括号,先内部再连括号(多行再加行首两级)。 */
function bracketRanges(doc: Text, pairs: readonly Span[], out: Span[]): void {
  for (const { from, to: close } of pairs) {
    out.push({ from: from + 1, to: close });
    out.push({ from, to: close + 1 });
    addBracketLeading(doc, { from, to: close + 1 }, out);
  }
}

/** _addBracketLeading:多行括号补「行首非空白起 / 行首起」;左括号独占一行时取上一行。 */
function addBracketLeading(doc: Text, bracket: Span, out: Span[]): void {
  const startLine = doc.lineAt(bracket.from);
  if (startLine.number === doc.lineAt(bracket.to).number) return;
  const first = firstNonWhitespace(doc, startLine.number);
  if (first !== null && first !== bracket.from) {
    out.push({ from: first, to: bracket.to });
    out.push({ from: startLine.from, to: bracket.to });
  }
  if (startLine.number > 1) {
    const above = startLine.number - 1;
    const aboveFirst = firstNonWhitespace(doc, above);
    // VSCode 比较的是列号:上一行首个非空白与左括号同列(它另比「首个非空白列 ≠ 末个非空白之后的列」,非空行恒成立)
    if (aboveFirst !== null && aboveFirst - doc.line(above).from === bracket.from - startLine.from) {
      out.push({ from: aboveFirst, to: bracket.to });
      out.push({ from: doc.line(above).from, to: bracket.to });
    }
  }
}

const QUOTES = `'"\``;

/**
 * 语法树节点(语言提供者的替代):包住 pos 的各层节点;字符串类节点(含 JSON 键、HTML 属性值,见 codemirror-non-code;
 * 不含首尾碰巧是引号的普通文字)首尾同为引号时另加引号内部。
 */
function syntaxRanges(state: EditorState, pos: number, out: Span[]): void {
  const tree = syntaxTree(state);
  for (const side of [-1, 1] as const) {
    for (let n: SyntaxNode | null = tree.resolveInner(pos, side); n; n = n.parent) {
      const leaf = n.firstChild === null;
      if (leaf && !(n.from < pos && pos < n.to)) continue;
      out.push({ from: n.from, to: n.to });
      if (n.to - n.from >= 2 && isStringLikeNode(state.doc, n)) {
        const open = state.sliceDoc(n.from, n.from + 1);
        if (QUOTES.includes(open) && state.sliceDoc(n.to - 1, n.to) === open) out.push({ from: n.from + 1, to: n.to - 1 });
      }
    }
  }
}

const contains = (outer: Span, inner: Span): boolean => outer.from <= inner.from && inner.to <= outer.to;
const equal = (a: Span, b: Span): boolean => a.from === b.from && a.to === b.to;

/** 光标 pos 处的候选序列(由小到大,逐层严格包含;含首尾空白整行两级)。brackets:包住 pos 的括号对。 */
function selectionRangesAt(state: EditorState, pos: number, brackets: readonly Span[], selection: Span = { from: pos, to: pos }): Span[] {
  const raw: Span[] = [];
  syntaxRanges(state, pos, raw);
  bracketRanges(state.doc, brackets, raw);
  wordRanges(state.doc, pos, raw);
  // 第一步总是光标处的(子)单词:与它交叉、互不包含的候选不要 —— 光标贴在标识符末尾时,起点正好在光标处的语法节点(`foo|(a)` 的
  // 参数列表、`else|{…}` 的块)排在单词前面,单词的两级就被嵌套过滤丢掉(VSCode 的括号提供者不把光标右侧的左括号算作包围)
  const line = state.doc.lineAt(pos);
  const at = wordAtColumn(line.text, pos - line.from);
  // 只在选区还在这个单词里时(空光标是特例):选区已伸出单词,单词两级本来就不在链上,再丢交叉候选只会少一级
  const found = at ? { from: line.from + at.from, to: line.from + at.to } : null;
  const word = found && contains(found, selection) ? found : null;
  const candidates = raw.filter((r) => r.from <= pos && pos <= r.to && (!word || contains(r, word) || contains(word, r)));
  candidates.sort((a, b) => b.from - a.from || a.to - b.to);
  const nested: Span[] = [];
  for (const r of candidates) {
    const last = nested[nested.length - 1];
    if (!last || (contains(r, last) && !equal(r, last))) nested.push(r);
  }
  if (nested.length === 0) return nested;
  // selectLeadingAndTrailingWhitespace
  const { doc } = state;
  const result: Span[] = [nested[0]!];
  for (let i = 1; i < nested.length; i++) {
    const prev = nested[i - 1]!;
    const cur = nested[i]!;
    const prevStart = doc.lineAt(prev.from).number;
    const prevEnd = doc.lineAt(prev.to).number;
    if (prevStart !== doc.lineAt(cur.from).number || prevEnd !== doc.lineAt(cur.to).number) {
      const from = firstNonWhitespace(doc, prevStart);
      const to = lastNonWhitespaceEnd(doc, prevEnd);
      const noWhitespace = from !== null && to !== null && from <= to ? { from, to } : null;
      if (noWhitespace && contains(noWhitespace, prev) && !equal(noWhitespace, prev) && contains(cur, noWhitespace) && !equal(cur, noWhitespace)) {
        result.push(noWhitespace);
      }
      const full = { from: doc.line(prevStart).from, to: doc.line(prevEnd).to };
      if (
        contains(full, prev) &&
        !(noWhitespace && equal(full, noWhitespace)) &&
        contains(cur, full) &&
        !equal(cur, full)
      ) {
        result.push(full);
      }
    }
    result.push(cur);
  }
  return result;
}

/** 各选区的扩展链:[当前选区, …包含整个选区的候选](VSCode SmartSelectController.run);括号扫描各选区共享。 */
export function selectionChains(state: EditorState, ranges: readonly SelectionRange[]): SelectionRange[][] {
  const brackets = enclosingBrackets(state, ranges.map((r) => r.head));
  return ranges.map((range) => {
    const chain: SelectionRange[] = [range];
    for (const r of selectionRangesAt(state, range.head, brackets.get(range.head) ?? [], range)) {
      if (r.from <= range.from && range.to <= r.to) chain.push(EditorSelection.range(r.from, r.to));
    }
    return chain;
  });
}

/** SelectionRanges.mov:前进 / 后退一格,与当前相同的跳过;越界不动。 */
export function moveInChain(chain: readonly SelectionRange[], index: number, forward: boolean): number {
  const next = index + (forward ? 1 : -1);
  if (next < 0 || next >= chain.length) return index;
  const a = chain[next]!;
  const b = chain[index]!;
  return a.from === b.from && a.to === b.to ? moveInChain(chain, next, forward) : next;
}
