// 正则查询是否跨行匹配:同 VSCode isMultilineRegexSource(textModelSearch.ts)—— 只有含换行、`\n`、`\r`、`\W` 才整篇匹配(可跨行),
// 其余逐行匹配:`\s` / `[^,]` / `\D` 匹配不到换行(`\s+` 全部替换成空格不合并行)。@codemirror/search 另把 `\s` `\D` `[^` 也算跨行
//(构建期补丁改成同一判定,见 scripts/vite-codemirror-search.ts 的 multilineSource;两处须一致)。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md)。
// BDD: src/__tests__/editor-find-widget/

export function isMultilineRegexSource(source: string): boolean {
  for (let i = 0; i < source.length; i++) {
    const ch = source.charCodeAt(i);
    if (ch === 10) return true;
    if (ch === 92) {
      i++;
      if (i >= source.length) break;
      const next = source[i];
      if (next === 'n' || next === 'r' || next === 'W') return true;
    }
  }
  return false;
}
