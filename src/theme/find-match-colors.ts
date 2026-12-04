// 查找匹配配色的单一来源:代码编辑器(code-editor-theme.ts)、Markdown 编辑模式(milkdown-font-override.css 的 .co-find-match,
// 纯 CSS 写同值,由 design-system/style-contracts 规范钉住)、终端(terminal-search-state.ts:同一 token 按同一透明度混合到终端底色,
// xterm 装饰底色只收不透明 #RRGGBB)。VSCode terminal.findMatchBackground / findMatchHighlightBackground 默认即引用
// editor.findMatchBackground / findMatchHighlightBackground(terminalColorRegistry.ts),终端与编辑器同色。
// 高对比度(high-contrast.css / 终端 HC 映射)不铺底,只画 contrastActiveBorder 轮廓。

/** 其它匹配(VSCode editor.findMatchHighlightBackground):警告色。 */
export const FIND_MATCH_HIGHLIGHT_TOKEN = '--md-warning';
/** 当前匹配(VSCode editor.findMatchBackground):主色。 */
export const FIND_MATCH_TOKEN = '--md-primary';
/** 其它匹配底色透明度。 */
export const FIND_MATCH_HIGHLIGHT_BACKGROUND_ALPHA = 0.3;
/** 其它匹配描边透明度。 */
export const FIND_MATCH_HIGHLIGHT_BORDER_ALPHA = 0.6;
/** 当前匹配底色透明度(当前匹配描边为主色本身,不透明)。 */
export const FIND_MATCH_BACKGROUND_ALPHA = 0.28;

const mix = (token: string, alpha: number): string =>
  `color-mix(in srgb, var(${token}) ${Math.round(alpha * 100)}%, transparent)`;

/**
 * CSS 写法。当前匹配有自己的描边(VSCode editor.findMatchBorder:专属于当前匹配、与其它匹配的 findMatchHighlightBorder 分开),
 * 取主色实线;其它匹配描边取警告色 60%。
 */
export const FIND_MATCH_CSS = {
  highlightBackground: mix(FIND_MATCH_HIGHLIGHT_TOKEN, FIND_MATCH_HIGHLIGHT_BACKGROUND_ALPHA),
  highlightOutline: `1px solid ${mix(FIND_MATCH_HIGHLIGHT_TOKEN, FIND_MATCH_HIGHLIGHT_BORDER_ALPHA)}`,
  background: mix(FIND_MATCH_TOKEN, FIND_MATCH_BACKGROUND_ALPHA),
  outline: `1px solid var(${FIND_MATCH_TOKEN})`,
} as const;
