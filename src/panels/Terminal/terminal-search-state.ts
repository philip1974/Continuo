// Continuo-local thin wrapper for @continuo-terminal/react-terminal search-state.
// Re-exports package types/reducer/effect with explicit named exports (not `export *`)
// to avoid leaking the package's 4-arg applyTerminalSearchEffect into Continuo call sites.
// host-specific bindings (decoration colors read from theme tokens) stay here.
//
// Migrated per dev-loop topic 25.

// Type re-exports
export type {
  TerminalSearchOptions,
  TerminalSearchResult,
  TerminalSearchState,
  TerminalSearchAction,
  SearchAddonLike,
} from '@continuo-terminal/react-terminal';

// Value re-exports
export {
  terminalSearchReducer,
  INITIAL_TERMINAL_SEARCH_STATE,
  DEFAULT_TERMINAL_SEARCH_OPTIONS,
} from '@continuo-terminal/react-terminal';

import {
  applyTerminalSearchEffect as packageApply,
  toSearchAddonOptions as packageToOpts,
  type TerminalSearchOptions,
  type SearchAddonLike,
  type TerminalSearchAction,
  type TerminalSearchState,
} from '@continuo-terminal/react-terminal';
import type { ISearchOptions } from '@xterm/addon-search';
import { readThemeTokens } from '@/theme/read-theme-tokens';
import {
  FIND_MATCH_BACKGROUND_ALPHA,
  FIND_MATCH_HIGHLIGHT_BACKGROUND_ALPHA,
  FIND_MATCH_HIGHLIGHT_BORDER_ALPHA,
  FIND_MATCH_HIGHLIGHT_TOKEN,
  FIND_MATCH_TOKEN,
} from '@/theme/find-match-colors';
import {
  colorFromFunction,
  colorFromHex,
  colorFromName,
  toHex6,
  type CssColor,
} from '@/panels/Editor/css-color';

type SearchDecorations = NonNullable<ISearchOptions['decorations']>;

/**
 * SearchAddon 收集 / 高亮结果的上限(显式传入 `new SearchAddon({ highlightLimit })`,即 0.16 默认值)。
 * 结果收集到此数即停:resultCount 达上限表示「至少这么多」,当前匹配不在前这么多个时 resultIndex = -1。
 */
export const TERMINAL_SEARCH_HIGHLIGHT_LIMIT = 1000;

// 搜索装饰色 ← 主题 token,与编辑器查找同源(find-match-colors:VSCode terminal.findMatch* 默认引用 editor.findMatch*)。
// xterm 装饰底色只收不透明 #RRGGBB(同 VSCode xtermTerminal._updateFindColors 把半透明色 blend 到终端底色),故运行时读 token
// 计算值、按透明度混合到终端底色(--md-surface,= 终端 ITheme.background,tokens.spec 守护),一律规范化为 #rrggbb。
// token 计算值可能是任意 CSS 颜色写法:生产构建把 #000000 / #ffffff 压成 #000 / #fff,也可能是 rgb() 等。
const BASE_TOKENS = {
  surface: '--md-surface',
  highlight: FIND_MATCH_HIGHLIGHT_TOKEN,
  current: FIND_MATCH_TOKEN,
} as const;
// 高对比度(VSCode terminal.findMatchBackground / findMatchHighlightBackground hcDark 为 null):不铺底,当前 / 其它匹配边框都是
// contrastActiveBorder(同 high-contrast.css 的编辑器查找;当前匹配另由 xterm 选区标出,同 VSCode)。
const HC_TOKENS = { border: '--md-contrast-active-border' } as const;

/** token 的计算值(任意 CSS 颜色写法)→ 颜色;解析不出 → null。 */
function parseTokenColor(value: string): CssColor | null {
  const text = value.trim();
  if (text.startsWith('#')) return colorFromHex(text);
  const fn = /^([a-z]+)(\(.*\))$/is.exec(text);
  return fn ? colorFromFunction(fn[1]!.toLowerCase(), fn[2]!) : colorFromName(text);
}

/** `color` 以 `alpha`(再乘其自身透明度)叠在不透明底色 `base` 上的结果(VSCode Color.blend)。 */
function blendOver(color: CssColor, alpha: number, base: CssColor): CssColor {
  const a = color.alpha * alpha;
  const mixChannel = (k: 'red' | 'green' | 'blue'): number => color[k] * a + base[k] * (1 - a);
  return { red: mixChannel('red'), green: mixChannel('green'), blue: mixChannel('blue'), alpha: 1 };
}

function decorationsFrom(surface: CssColor, highlight: CssColor, current: CssColor): SearchDecorations {
  return {
    matchBackground: toHex6(blendOver(highlight, FIND_MATCH_HIGHLIGHT_BACKGROUND_ALPHA, surface)),
    matchBorder: toHex6(blendOver(highlight, FIND_MATCH_HIGHLIGHT_BORDER_ALPHA, surface)),
    matchOverviewRuler: toHex6(highlight),
    activeMatchBackground: toHex6(blendOver(current, FIND_MATCH_BACKGROUND_ALPHA, surface)),
    activeMatchBorder: toHex6(blendOver(current, 1, surface)),
    activeMatchColorOverviewRuler: toHex6(current),
  };
}

/** token 读不到或解析不出时的兜底:暗色色板(design-tokens.css `.dark` 的 surface / warning / primary)按同一规则算出。 */
export const FALLBACK_TERMINAL_SEARCH_DECORATIONS: SearchDecorations = decorationsFrom(
  colorFromHex('#11131b')!,
  colorFromHex('#efc15e')!,
  colorFromHex('#b4c5ff')!,
);

function readDecorations(highContrast: boolean): SearchDecorations | null {
  if (highContrast) {
    const hc = readThemeTokens(HC_TOKENS);
    const border = hc === null ? null : parseTokenColor(hc.border);
    if (border === null) return null;
    const hex = toHex6(border);
    return { matchBorder: hex, matchOverviewRuler: hex, activeMatchBorder: hex, activeMatchColorOverviewRuler: hex };
  }
  const tokens = readThemeTokens(BASE_TOKENS);
  if (tokens === null) return null;
  const surface = parseTokenColor(tokens.surface);
  const highlight = parseTokenColor(tokens.highlight);
  const current = parseTokenColor(tokens.current);
  return surface && highlight && current ? decorationsFrom(surface, highlight, current) : null;
}

// 缓存按取色时的主题(<html> 的 dark / hc-black / hc-light class)做键:主题切换时即使没有任何终端挂载(无人调
// invalidate),下一次取色也会因键不符而重读 token,不沿用旧主题色板(暗色 → 高对比度深同为 dark,只看 dark 会沿用)。
let cachedDecorations: { readonly theme: string; readonly values: SearchDecorations } | null = null;

function currentThemeKey(): string {
  if (typeof document === 'undefined') return '';
  const cl = document.documentElement.classList;
  return ['dark', 'hc-black', 'hc-light'].filter((c) => cl.contains(c)).join(' ');
}

/**
 * 当前主题下的搜索装饰色。读 token 并按主题缓存(读不到不缓存,下次重试)。
 * 惰性读取而非在主题 effect 里读:子组件 effect 先于 ThemeProvider 切 <html class> 执行。
 */
export function getTerminalSearchDecorations(): SearchDecorations {
  const theme = currentThemeKey();
  if (cachedDecorations && cachedDecorations.theme === theme) return cachedDecorations.values;
  const values = readDecorations(theme.includes('hc-'));
  if (values === null) return FALLBACK_TERMINAL_SEARCH_DECORATIONS;
  cachedDecorations = { theme, values };
  return values;
}

export function invalidateTerminalSearchDecorations(): void {
  cachedDecorations = null;
}

// satisfies ISearchOptions 锁 return type；若 satisfies typecheck 红
// → 修包侧 SearchDecorations/TerminalSearchAddonOptions 字段名/可选性匹配 ISearchOptions
// 禁用 `as ISearchOptions` 兜底（plan-v4 P1-3 决议）
export function toSearchAddonOptions(options: TerminalSearchOptions): ISearchOptions {
  return packageToOpts(options, getTerminalSearchDecorations()) satisfies ISearchOptions;
}

/** 本次 action 会以 regex 模式搜索、且搜索词不是合法正则 → true。 */
function searchesInvalidRegex(
  state: TerminalSearchState,
  action: TerminalSearchAction,
): boolean {
  let term: string;
  let options: TerminalSearchOptions;
  if (action.type === 'setTerm') {
    term = action.term;
    options = state.options;
  } else if (action.type === 'setOptions') {
    term = state.term;
    options = action.options;
  } else if (action.type === 'next' || action.type === 'prev') {
    term = state.term;
    options = state.options;
  } else {
    return false;
  }
  if (!options.regex || term.length === 0) return false;
  try {
    // 与 xterm SearchEngine 同款构造(flags 不影响语法合法性)
    new RegExp(term);
    return false;
  } catch {
    return true;
  }
}

// 本地 API(addon, state, action):内部注入当前主题的装饰色(包版第 4 参是 decorations);与包同名版本通过
// `as packageApply` 别名隔离
// 返回 false = 搜索词是非法正则、未交给 addon:xterm SearchEngine 内直接 RegExp(term) 无 try/catch,
// 非法正则(`[` / `(` / `\`)会抛 SyntaxError 穿透事件处理器,且 addon 记下的搜索选项会让其
// 输出触发的防抖重搜在 setTimeout 里再抛。这里预校验并清高亮(连带清 addon 缓存词),
// 调用方据此把结果置为「无匹配」。xterm 选区不动(同 VSCode:带高亮装饰的 findPrevious / findNext 先在
// _highlightAllMatches 里 RegExp 抛错,走不到清选区;⌘F 用选区预填的非法正则也就不会清掉用户的选区)。
export function applyTerminalSearchEffect(
  addon: SearchAddonLike | null,
  state: TerminalSearchState,
  action: TerminalSearchAction,
): boolean {
  if (searchesInvalidRegex(state, action)) {
    addon?.clearDecorations();
    return false;
  }
  // 输入搜索词 / 切换选项(VSCode TerminalFindWidget._onInputChanged:findPrevious + incremental):从底部(最近输出)
  // 向上增量搜索,先落最近的匹配;当前匹配仍符合新词时原地保留(incremental),不跳走。包内实现是 findNext
  //(从缓冲顶部往下 → 先落回滚区最旧的匹配,视口被拉到顶部),兄弟仓库不改,在本层覆盖这两种动作。
  const incrementalTerm =
    action.type === 'setTerm' ? action.term : action.type === 'setOptions' ? state.term : '';
  if (addon && incrementalTerm.length > 0) {
    // 只切选项:@xterm/addon-search 0.16.0 findNext / findPrevious 先写 lastSearchOptions 再判 shouldUpdateHighlighting,
    // didOptionsChange 新比新恒为 false → 搜索词没变就不重建高亮,计数停在旧选项的结果上,且缓存词与搜索词相同时
    // 从当前匹配移到上一个(非增量)。先清高亮连带清 addon 缓存词:下一次 find 按新选项重建全部高亮,并从当前选中处
    // 增量重搜(xterm 选区不动,仍符合新选项的当前匹配原地保留)。上游 master / 0.17 beta 仍是同样顺序。
    if (action.type === 'setOptions') addon.clearDecorations();
    const options = action.type === 'setOptions' ? action.options : state.options;
    const incremental: ISearchOptions = { ...toSearchAddonOptions(options), incremental: true };
    addon.findPrevious(incrementalTerm, incremental);
    return true;
  }
  packageApply(addon, state, action, getTerminalSearchDecorations());
  return true;
}
