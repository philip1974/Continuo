// 查找替换「保留大小写」(VSCode 替换框的 AB 按钮,editor.action.togglePreserveCase ⌥⌘P):替换文本按被替换匹配的大小写形态改写 ——
// 全大写 → 全大写、全小写 → 全小写、首字母大写 → 首字母大写、首字母小写 → 首字母小写;匹配与替换文本含同样段数的连字符 / 下划线
// (只含其一)时逐段套用。引擎无关,CodeMirror 查找面板(codemirror-find.ts)使用。
// BDD: src/__tests__/editor-find-widget/
//
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// buildReplaceStringWithCasePreserved / validateSpecificSpecialCharacter / buildReplaceStringForSpecificSpecialCharacter
// 照抄自 src/vs/base/common/search.ts;containsUppercaseCharacter 取自 src/vs/base/common/strings.ts。

function containsUppercaseCharacter(target: string): boolean {
  return !!target && target.toLowerCase() !== target;
}

/** matches[0] 是被替换的匹配文本;pattern 是替换文本。matches 为空 / 匹配为空串 → 原样返回 pattern。 */
export function buildReplaceStringWithCasePreserved(matches: readonly string[] | null, pattern: string): string {
  const match = matches?.[0];
  if (!match) return pattern;
  const containsHyphens = validateSpecificSpecialCharacter(match, pattern, '-');
  const containsUnderscores = validateSpecificSpecialCharacter(match, pattern, '_');
  if (containsHyphens && !containsUnderscores) return buildReplaceStringForSpecificSpecialCharacter(match, pattern, '-');
  if (!containsHyphens && containsUnderscores) return buildReplaceStringForSpecificSpecialCharacter(match, pattern, '_');
  if (match.toUpperCase() === match) return pattern.toUpperCase();
  if (match.toLowerCase() === match) return pattern.toLowerCase();
  const first = match[0]!;
  if (containsUppercaseCharacter(first) && pattern.length > 0) return pattern[0]!.toUpperCase() + pattern.slice(1);
  if (first.toUpperCase() !== first && pattern.length > 0) return pattern[0]!.toLowerCase() + pattern.slice(1);
  // 认不出的形态
  return pattern;
}

function validateSpecificSpecialCharacter(match: string, pattern: string, specialCharacter: string): boolean {
  const doesContainSpecialCharacter = match.includes(specialCharacter) && pattern.includes(specialCharacter);
  return doesContainSpecialCharacter && match.split(specialCharacter).length === pattern.split(specialCharacter).length;
}

function buildReplaceStringForSpecificSpecialCharacter(match: string, pattern: string, specialCharacter: string): string {
  const splitMatch = match.split(specialCharacter);
  return pattern
    .split(specialCharacter)
    .map((part, i) => buildReplaceStringWithCasePreserved([splitMatch[i] ?? ''], part))
    .join(specialCharacter);
}
