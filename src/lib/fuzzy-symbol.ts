// 符号类选择器(`@` 转到符号、`#` 工作区符号、大纲过滤)的模糊打分与高亮:取最高分的匹配路径(VSCode gotoSymbolQuickAccess /
// symbolsQuickAccess 用 scoreFuzzy2、大纲用 fuzzyScore,都在全部对齐里选最优),而不是贪心取每个字符最早出现的位置 —— 后者把
// 「tti」在 Troubleshooting 里凑出的零散命中排在 Settings 的连续命中前面,高亮也落在零散字符上。
// 打分用 VSCode scoreFuzzy 的移植(fuzzy-scorer),与 Quick Open 文件搜索同一套。BDD: src/__tests__/markdown-outline/
import { scoreFuzzy, toLowerSameLength } from './fuzzy-scorer';

/** 分数(越大越好);不命中 → null;空 query → 0。targetLower:预小写的 target(长度与原串不符时现算)。 */
export function symbolFuzzyScore(query: string, target: string, targetLower?: string): number | null {
  if (!query) return 0;
  const [score] = scoreFuzzy(target, query, toLowerSameLength(query), true, targetLower);
  return score > 0 ? score : null;
}

/** 最高分匹配路径上命中字符的下标(升序,按原文);不命中 → null;空 query → []。 */
export function symbolFuzzyIndices(query: string, target: string, targetLower?: string): number[] | null {
  if (!query) return [];
  const [score, positions] = scoreFuzzy(target, query, toLowerSameLength(query), true, targetLower);
  return score > 0 ? [...positions].sort((a, b) => a - b) : null;
}

/** 按分数降序过滤(同分保持原顺序);空 query → 原样。 */
export function symbolFuzzyFilter<T>(
  items: readonly T[],
  query: string,
  target: (item: T) => string,
  targetLower?: (item: T) => string,
): readonly T[] {
  if (!query || items.length === 0) return items;
  const scored: { item: T; score: number; index: number }[] = [];
  items.forEach((item, index) => {
    const score = symbolFuzzyScore(query, target(item), targetLower?.(item));
    if (score !== null) scored.push({ item, score, index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((s) => s.item);
}
