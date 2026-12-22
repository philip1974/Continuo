// 命令面板「真命中」判定:VSCode commandsQuickAccess 的 WORD_FILTER = or(matchesBaseContiguousSubString, matchesWords)。
// 只用于决定最近执行过的命令能否提前(历史排序只作用于真命中);过滤仍用宽松子序列 fuzzy。
//
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/base/common/filters.ts —— matchesBaseContiguousSubString、matchesWords / canMatchWords / _matchesWords / nextWord /
// isWordSeparator / charactersMatch。刻意差异:命中判定与高亮下标分开(wordFilterIndices 只在可见行上回溯);入参由调用方预小写,不做去变音归一
// (tryNormalizeToBase);不做韩文键位替代字符(getKoreanAltChars)。

function isLowerOrDigit(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
}

// '()[]{}<>`\'"-/;:,.?!' + 空白(VSCode isWordSeparator)
const WORD_SEPARATORS = new Set(Array.from('()[]{}<>`\'"-/;:,.?! \t\n\r', (c) => c.charCodeAt(0)));

function isWordSeparator(code: number): boolean {
  return WORD_SEPARATORS.has(code);
}

function charactersMatch(a: number, b: number): boolean {
  return a === b || (isWordSeparator(a) && isWordSeparator(b));
}

function nextWord(target: string, start: number): number {
  for (let i = start; i < target.length; i++) {
    if (isWordSeparator(target.charCodeAt(i)) || (i > 0 && isWordSeparator(target.charCodeAt(i - 1)))) return i;
  }
  return target.length;
}

/** 廉价预检:word 的每个小写字母 / 数字须按序出现在 target 里;其余字符各占一个 target 字符。 */
function canMatchWords(word: string, target: string): boolean {
  if (word.length > target.length) return false;
  let ti = 0;
  for (let wi = 0; wi < word.length; wi++) {
    const code = word.charCodeAt(wi);
    if (isLowerOrDigit(code)) {
      while (ti < target.length && target.charCodeAt(ti) !== code) ti++;
      if (ti >= target.length) return false;
    }
    ti++;
  }
  return true;
}

function matchesWordsFrom(word: string, target: string, wi: number, ti: number, memo: Map<number, boolean>): boolean {
  if (wi === word.length) return true;
  if (ti === target.length) return false;
  const key = wi * (target.length + 1) + ti;
  const cached = memo.get(key);
  if (cached !== undefined) return cached;
  let result = false;
  if (charactersMatch(word.charCodeAt(wi), target.charCodeAt(ti))) {
    let next = ti + 1;
    result = matchesWordsFrom(word, target, wi + 1, next, memo);
    while (!result && (next = nextWord(target, next)) < target.length) {
      result = matchesWordsFrom(word, target, wi + 1, next, memo);
      next++;
    }
  }
  memo.set(key, result);
  return result;
}

/** matchesWords(非 contiguous):query 各字符依次落在 target 的词首(可延续同一词),「gp」/「pul」→ Git: Pull。 */
function matchesWords(word: string, target: string): boolean {
  if (target.length === 0 || !canMatchWords(word, target)) return false;
  const memo = new Map<number, boolean>();
  for (let ti = 0; ti < target.length; ti = nextWord(target, ti + 1)) {
    if (matchesWordsFrom(word, target, 0, ti, memo)) return true;
  }
  return false;
}

/** 从 (0, ti) 起能命中时的 target 下标(与 matchesWordsFrom 同一顺序选下一个位置)。 */
function traceWords(word: string, target: string, ti: number, memo: Map<number, boolean>): number[] {
  const out: number[] = [];
  for (let wi = 0; wi < word.length; wi++) {
    out.push(ti);
    if (wi + 1 === word.length) break;
    let next = ti + 1;
    if (!matchesWordsFrom(word, target, wi + 1, next, memo)) {
      while ((next = nextWord(target, next)) < target.length) {
        if (matchesWordsFrom(word, target, wi + 1, next, memo)) break;
        next++;
      }
    }
    ti = next;
  }
  return out;
}

/**
 * WORD_FILTER 命中时 target 里的命中下标(高亮用;VSCode labelHighlights = WORD_FILTER(filter, label));未命中 → null。
 * 连续子串优先(同 or 的顺序)。
 */
export function wordFilterIndices(qLower: string, targetLower: string): number[] | null {
  if (qLower.length === 0 || qLower.length > targetLower.length) return null;
  const at = targetLower.indexOf(qLower);
  if (at >= 0) return Array.from({ length: qLower.length }, (_, i) => at + i);
  if (!canMatchWords(qLower, targetLower)) return null;
  const memo = new Map<number, boolean>();
  for (let ti = 0; ti < targetLower.length; ti = nextWord(targetLower, ti + 1)) {
    if (matchesWordsFrom(qLower, targetLower, 0, ti, memo)) return traceWords(qLower, targetLower, ti, memo);
  }
  return null;
}

/** 连续子串或按词首命中(VSCode WORD_FILTER);qLower / targetLower 均须已小写。 */
export function matchesWordFilter(qLower: string, targetLower: string): boolean {
  if (qLower.length === 0) return true;
  if (qLower.length > targetLower.length) return false;
  return targetLower.includes(qLower) || matchesWords(qLower, targetLower);
}
