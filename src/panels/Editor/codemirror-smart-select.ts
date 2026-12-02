// 扩展 / 收缩选区(VSCode editor.action.smartSelect.expand / shrink)的候选序列:照 VSCode provideSelectionRanges 合并
// - 单词提供者(总有,editor.smartSelect.selectSubwords 默认开):子词(camelCase / snake_case / kebab-case 的一段)→ 单词
//  (VSCode 默认 wordDefinition DEFAULT_WORD_REGEXP)→ 全是空白的行 → 整个文档;
// - 括号提供者(VSCode 无语言提供者时才加;这里总加,语言提供者的「括号内部」由它补上):包住光标的每对 () [] {} 先内部、再连括号;
//   多行括号再加「括号所在行行首非空白起 / 行首起」两级(左括号单独一行时取上一行);字符串 / 注释里的括号不算(光标在同一个字符串 /
//   注释里时照算);
// - 语言提供者(CodeMirror 语法树):包住光标的语法节点;字符串节点另加引号内部。叶子节点(标点 / 关键字 / 字符串 / 注释等记号)
//   只在光标严格在其内部时算(光标贴在 `(` 后不选中 `(`)。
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

const STRING_OR_COMMENT = /String|Comment/;

/** 字符串 / 注释节点(含 pos 所在字符)。 */
function stringOrCommentAt(state: EditorState, pos: number): SyntaxNode | null {
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (STRING_OR_COMMENT.test(n.name)) return n;
  }
  return null;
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

/** BracketSelectionRangeProvider:包住 pos 的每对括号,先内部再连括号(多行再加行首两级)。 */
function bracketRanges(state: EditorState, pos: number, out: Span[]): void {
  const { doc } = state;
  const leftStart = Math.max(0, pos - MAX_BRACKET_SCAN);
  const rightEnd = Math.min(doc.length, pos + MAX_BRACKET_SCAN);
  // 字符串 / 注释里的括号不算 —— 除非光标在同一个字符串 / 注释里(扫描范围内的字符串 / 注释节点一次收齐,按起点有序)
  const own = stringOrCommentAt(state, pos);
  const skipped: Span[] = [];
  syntaxTree(state).iterate({
    from: leftStart,
    to: rightEnd,
    enter: (n) => {
      if (!STRING_OR_COMMENT.test(n.name)) return undefined;
      if (!(own && n.from === own.from && n.to === own.to)) skipped.push({ from: n.from, to: n.to });
      return false;
    },
  });
  const counts = (i: number): boolean => {
    let lo = 0;
    let hi = skipped.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = skipped[mid]!;
      if (i < r.from) hi = mid - 1;
      else if (i >= r.to) lo = mid + 1;
      else return false;
    }
    return true;
  };
  // 向右:每类括号未配对的右括号,按出现顺序
  const closings = new Map<string, number[]>();
  const right = doc.sliceString(pos, rightEnd);
  const depth = new Map<string, number>();
  for (let k = 0; k < right.length; k++) {
    const ch = right[k]!;
    const isOpen = OPENING.includes(ch);
    const open = isOpen ? ch : OPEN_OF[ch];
    if (open === undefined || !counts(pos + k)) continue;
    const d = depth.get(open) ?? 0;
    if (isOpen) depth.set(open, d + 1);
    else if (d > 0) depth.set(open, d - 1);
    else {
      const list = closings.get(open) ?? [];
      list.push(pos + k);
      closings.set(open, list);
    }
  }
  // 向左:未配对的左括号与同类的下一个未配对右括号成对
  const left = doc.sliceString(leftStart, pos);
  depth.clear();
  for (let k = left.length - 1; k >= 0 && closings.size > 0; k--) {
    const ch = left[k]!;
    const isOpen = OPENING.includes(ch);
    const open = isOpen ? ch : OPEN_OF[ch];
    if (open === undefined || !counts(leftStart + k)) continue;
    const d = depth.get(open) ?? 0;
    if (!isOpen) depth.set(open, d + 1);
    else if (d > 0) depth.set(open, d - 1);
    else {
      const list = closings.get(open);
      const close = list?.shift();
      if (list && list.length === 0) closings.delete(open);
      if (close === undefined) continue;
      const from = leftStart + k;
      out.push({ from: from + 1, to: close });
      out.push({ from, to: close + 1 });
      addBracketLeading(doc, { from, to: close + 1 }, out);
    }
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
    // VSCode 比较的是列号:上一行首个非空白与左括号同列、且上一行不只一个字符
    if (
      aboveFirst !== null &&
      aboveFirst - doc.line(above).from === bracket.from - startLine.from &&
      aboveFirst + 1 !== lastNonWhitespaceEnd(doc, above)
    ) {
      out.push({ from: aboveFirst, to: bracket.to });
      out.push({ from: doc.line(above).from, to: bracket.to });
    }
  }
}

const QUOTES = `'"\``;

/** 语法树节点(语言提供者的替代):包住 pos 的各层节点;字符串另加引号内部。 */
function syntaxRanges(state: EditorState, pos: number, out: Span[]): void {
  const tree = syntaxTree(state);
  for (const side of [-1, 1] as const) {
    for (let n: SyntaxNode | null = tree.resolveInner(pos, side); n; n = n.parent) {
      const leaf = n.firstChild === null;
      if (leaf && !(n.from < pos && pos < n.to)) continue;
      out.push({ from: n.from, to: n.to });
      if (/String/.test(n.name) && n.to - n.from >= 2) {
        const open = state.sliceDoc(n.from, n.from + 1);
        if (QUOTES.includes(open) && state.sliceDoc(n.to - 1, n.to) === open) out.push({ from: n.from + 1, to: n.to - 1 });
      }
    }
  }
}

const contains = (outer: Span, inner: Span): boolean => outer.from <= inner.from && inner.to <= outer.to;
const equal = (a: Span, b: Span): boolean => a.from === b.from && a.to === b.to;

/** 光标 pos 处的候选序列(由小到大,逐层严格包含;含首尾空白整行两级)。 */
export function selectionRangesAt(state: EditorState, pos: number): Span[] {
  const raw: Span[] = [];
  syntaxRanges(state, pos, raw);
  bracketRanges(state, pos, raw);
  wordRanges(state.doc, pos, raw);
  const candidates = raw.filter((r) => r.from <= pos && pos <= r.to);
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

/** 一个选区的扩展链:[当前选区, …包含整个选区的候选](VSCode SmartSelectController.run)。 */
export function selectionChain(state: EditorState, range: SelectionRange): SelectionRange[] {
  const chain: SelectionRange[] = [range];
  for (const r of selectionRangesAt(state, range.head)) {
    if (r.from <= range.from && range.to <= r.to) chain.push(EditorSelection.range(r.from, r.to));
  }
  return chain;
}

/** SelectionRanges.mov:前进 / 后退一格,与当前相同的跳过;越界不动。 */
export function moveInChain(chain: readonly SelectionRange[], index: number, forward: boolean): number {
  const next = index + (forward ? 1 : -1);
  if (next < 0 || next >= chain.length) return index;
  const a = chain[next]!;
  const b = chain[index]!;
  return a.from === b.from && a.to === b.to ? moveInChain(chain, next, forward) : next;
}
