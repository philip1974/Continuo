// 命令面板模糊搜索(M-Plugin v1.6,纯函数)。
// 子序列匹配 + 词边界 / 连续匹配加分,大小写不敏感。

import { toLowerSameLength } from '@/lib/fuzzy-scorer';

const EMPTY_FUZZY_RESULTS: readonly never[] = [];

function isBoundaryChar(ch: string): boolean {
  return ch === ' ' || ch === '.' || ch === '_' || ch === '-' || ch === '/';
}

/**
 * q[qi] 能否在 t[ti] 命中:代理对整体匹配(高位代理须连同其低位代理一起在 t 的同一码点命中;孤立低位代理不单独命中)——
 * 否则逐码元贪心会拿一个 emoji 的高位 + 另一个 emoji 的低位拼出用户没输入过的字符(VSCode 不跨码点匹配)。
 * 命中时返回消耗的码元数(1 或 2),不命中 0。
 */
function unitsMatchedAt(q: string, qi: number, t: string, ti: number): 0 | 1 | 2 {
  const c = q.charCodeAt(qi);
  if (c !== t.charCodeAt(ti)) return 0;
  if (c >= 0xd800 && c <= 0xdbff) {
    const lo = q.charCodeAt(qi + 1);
    if (lo >= 0xdc00 && lo <= 0xdfff) return t.charCodeAt(ti + 1) === lo ? 2 : 0;
    return 1;
  }
  if (c >= 0xdc00 && c <= 0xdfff) {
    const hi = t.charCodeAt(ti - 1);
    if (hi >= 0xd800 && hi <= 0xdbff) return 0; // t 里是某码点的后半,不单独命中
  }
  return 1;
}

/**
 * 内部打分:q 与 t **都必须已 lowercase**。空 q 返 0(子序列空集匹配)。
 * 性能 P16:把 target 的 lowercase 也抽出,让调用方可传预 lowercase 的 target
 * (Quick Open 每按键对 ≤5000 条稳定 relPath 重复 lowercasing 的来源)。
 */
export function fuzzyScoreBothLower(q: string, t: string): number | null {
  if (q.length > t.length) return null;
  let qi = 0;
  let score = 0;
  let prevMatchedAt = -1;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    const n = unitsMatchedAt(q, qi, t, ti);
    if (n !== 0) {
      // 词边界加分:首字符 / 前一字符是空 . _ - /
      const isBoundary = ti === 0 || isBoundaryChar(t[ti - 1]!);
      score += isBoundary ? 10 : 1;
      // 连续匹配加分
      if (prevMatchedAt === ti - 1) score += 5;
      if (n === 2) {
        // 代理对后半:与逐码元时同分(连续 +1+5)
        score += 6;
        ti++;
      }
      prevMatchedAt = ti;
      qi += n;
    }
  }
  if (qi < q.length) return null;
  return score;
}

/** 单条打分(大小写不敏感);不匹配 → null。批量过滤用 fuzzyFilter(target 预小写,不逐条 lowercase)。 */
export function fuzzyScore(query: string, target: string): number | null {
  if (!query) return 0;
  if (query.length > target.length) return null;
  return fuzzyScoreBothLower(toLowerSameLength(query), toLowerSameLength(target));
}

/**
 * 命中字符在 target 里的下标(大小写不敏感),供列表行高亮(VSCode Quick Input 的 highlights);与 fuzzyScore 同一
 * 贪心子序列(有分 ⇔ 有下标)。不参与排序:只为渲染的可见行调用。不命中 → null;空 query → []。
 * targetLower:调用方已有的预小写 target(命令面板 / Quick Open 的匹配源),省掉每行每按键的 lowercasing(P16)。
 * 下标按原文:小写用 toLowerSameLength(逐码元对齐);传入的 targetLower 因 'İ' 这类字符变长时重算。
 */
export function fuzzyMatchIndices(
  query: string,
  target: string,
  targetLower: string = toLowerSameLength(target),
): number[] | null {
  if (!query) return [];
  const q = toLowerSameLength(query);
  const t = targetLower.length === target.length ? targetLower : toLowerSameLength(target);
  if (q.length > t.length) return null;
  const indices: number[] = [];
  for (let ti = 0; ti < t.length && indices.length < q.length; ti++) {
    const n = unitsMatchedAt(q, indices.length, t, ti);
    if (n === 0) continue;
    indices.push(ti);
    if (n === 2) indices.push(++ti);
  }
  return indices.length === q.length ? indices : null;
}

export function fuzzyFilter<T>(
  items: readonly T[],
  query: string,
  /**
   * 性能 P16:返回**已 lowercase** 的 target(调用方在数据变化时预计算、跨按键稳定),
   * 避免每 item 每按键 `target.toLowerCase()`。
   */
  getStrLower: (t: T) => string,
): readonly T[] {
  if (items.length === 0) return items;
  if (!query) return items;
  // 整批一次(打磨 R51),循环内复用。'İ' 小写成单个 'i'(toLowerSameLength):预小写 target 无论是整串 toLowerCase('i' + U+0307)
  // 还是逐码元对齐('i')都能命中
  const q = toLowerSameLength(query);
  if (items.length === 1) {
    const item = items[0]!;
    const score = fuzzyScoreBothLower(q, getStrLower(item));
    return score === null ? EMPTY_FUZZY_RESULTS : items;
  }
  let matched: T[] | null = null;
  let scores: number[] | null = null;
  let count = 0;
  let prevScore = Infinity;
  let scoresSorted = true;
  for (const item of items) {
    const s = fuzzyScoreBothLower(q, getStrLower(item));
    if (s !== null) {
      if (matched === null) {
        matched = new Array<T>(items.length);
        scores = new Array<number>(items.length);
      }
      if (s > prevScore) scoresSorted = false;
      prevScore = s;
      matched[count] = item;
      scores![count] = s;
      count++;
    }
  }
  if (matched === null || scores === null) return EMPTY_FUZZY_RESULTS;
  matched.length = count;
  scores.length = count;
  if (count < 2) return matched;
  if (scoresSorted) return matched;

  const order = new Array<number>(count);
  for (let i = 0; i < count; i++) order[i] = i;
  order.sort((a, b) => scores[b]! - scores[a]! || a - b);

  const result: T[] = new Array(count);
  for (let i = 0; i < count; i++) {
    result[i] = matched[order[i]!]!;
  }
  return result;
}
