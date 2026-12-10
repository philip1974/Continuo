// CodeEditor(代码文件 + Markdown Source 模式)的外观。
//
// 编辑器外观(背景 / gutter / 当前行 / 选区 / 光标 / 字体)一套 EditorView.theme 同时用于亮 / 暗:全部取
// 设计 token(--md-* / 字体取 editor.fontFamily 的 --wm-editor-font-family,缺省 --wm-font-mono),随 <html class="dark"> 切换自动变色,与画布 / 终端 / Markdown
// 编辑器同底色。此前暗色直接用 oneDark(底色 #282c34 与 --md-surface #11131b 割裂),亮色用 CodeMirror
// 默认主题(标题粗体加下划线、gutter #f5f5f5)。
//
// 语法高亮:一套 HighlightStyle 取 theme.css 的 --md-syntax-* 槽位(暗色 = oneDark 原值,亮色 = One Light 色相
// 加深到 AA),标题只加粗不加下划线。
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { logTags } from './codemirror-log-tags';
import { diffTags } from './codemirror-diff-tags';
import { codeMirrorFind } from './codemirror-find';
import { replaceBasicSetupSelectionMatch } from './codemirror-selection-match';
import { replaceBasicSetupOccurrenceKeys } from './codemirror-occurrence-commands';
import { replaceBasicSetupWordKeys } from './codemirror-word-operations';
import { replaceBasicSetupCommentKeys } from './codemirror-comment-commands';
import { replaceBasicSetupTransposeKey } from './codemirror-transpose';
import { replaceBasicSetupLineKeys } from './codemirror-line-operations';
import { coreEditingKeys } from './codemirror-core-editing-keys';
import { codeBlockAutoClosing } from './codemirror-auto-closing';
import { foldedLineClasses } from './codemirror-fold-controls';
import { lintPanelFocus } from './codemirror-lint-panel';
import { isDarkTheme, type ResolvedTheme } from '../../../electron/shared/window-background';
import { FIND_MATCH_CSS } from '../../theme/find-match-colors';

/** 选区底:theme.css 的 --md-editor-selection(两主题各取值,保证注释 / 关键字等语法色叠选区后的对比度,见该 token 注释)。 */
const SELECTION = 'var(--md-editor-selection)';
/** 编辑器未获焦时的选区底(VSCode editor.inactiveSelectionBackground = selectionBackground 降透明度,见 theme.css 该槽位)。 */
const SELECTION_INACTIVE = 'var(--md-editor-selection-inactive)';
/** 当前行底色(VSCode editor.lineHighlightBackground)。 */
const ACTIVE_LINE = 'var(--md-state-hover)';
/** 在选区中查找的范围底色(VSCode editor.findRangeHighlightBackground)。 */
const FIND_SCOPE = 'color-mix(in srgb, var(--md-on-surface) 8%, transparent)';
/** 转到符号预览的整节底色(VSCode editor.rangeHighlightBackground:暗色 #ffffff0b 一类的淡底)。 */
const RANGE_HIGHLIGHT = 'color-mix(in srgb, var(--md-on-surface) 6%, transparent)';
/** 当前行底色的画出条件:非高对比度、所有选区为空、非 cm-noActiveLine(全在 :where 里,不抬优先级)。 */
const ACTIVE_LINE_GATE = ':where(:root:not(.hc-black):not(.hc-light)) &:where(:not(.cm-selectionNotEmpty):not(.cm-noActiveLine))';
/** 整行覆盖层:单色渐变画在 background-color 之上,与基底类整行装饰的底色叠加(见 chromeTheme 当前行注释)。 */
const layer = (color: string) => `linear-gradient(${color}, ${color})`;

/** 编辑器外观(亮 / 暗共用,全部走 token)。`dark` 只影响 CodeMirror 内建样式选亮 / 暗变体。 */
function chromeTheme(dark: boolean): Extension {
  return EditorView.theme(
    {
      '&': { backgroundColor: 'var(--md-surface)', color: 'var(--md-on-surface)' },
      // CodeMirror 基础主题给聚焦编辑器画 1px dotted #212121 轮廓;VSCode 编辑器聚焦无边框(光标 / 当前行即焦点指示)。
      // Markdown 代码块(markdownCodeBlockTheme)同用本外观(底色 / gutter 底色除外,见该常量)。
      '&.cm-focused': { outline: 'none' },
      // 字体族 = 设置 editor.fontFamily(EditorFontFromSettings 写到 <html>;Markdown 代码块同用本外观,一并跟随)
      // 不用连字(VSCode editor.fontLigatures 默认 false → EditorFontLigatures.OFF;Continuo 无该设置,固定关闭)
      '.cm-scroller': {
        fontFamily: 'var(--wm-editor-font-family, var(--wm-font-mono))',
        fontFeatureSettings: '"liga" off, "calt" off',
      },
      '.cm-content': { caretColor: 'var(--md-on-surface)' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--md-on-surface)' },
      // 选区:获焦用 editor.selectionBackground,未获焦用更淡的 editor.inactiveSelectionBackground(VSCode selections.css:
      // `.focused .selected-text` 与 `.selected-text`)。原生 ::selection 被 drawSelection 隐去,只在获焦时可能出现。
      '.cm-selectionBackground': { backgroundColor: SELECTION_INACTIVE },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-content ::selection': { backgroundColor: SELECTION },
      // 当前行底色只在所有选区都为空时画(VSCode currentLineHighlight _shouldRenderInContent;条件见 activeLineSelectionGate),
      // Markdown 代码块另须获焦且可编辑(cm-noActiveLine,见 codeBlockActiveLineGate);高对比度不画底色、改画边框(high-contrast.css)。
      // 条件只决定画不画,不靠「有选区时刷成透明」(条件全包在 :where() 里)。
      // (选择器里不能写 `:not(.a, .b)`:style-mod 按逗号拆选择器)
      // 整行装饰分两层(VSCode 当前行、各整行装饰各画一层半透明块,叠加后都可见):基底类(合并冲突块、比较视图差异行、
      // 调试执行行)用 background-color;覆盖层类(当前行、在选区中查找的范围)用 background-image 的单色渐变,画在
      // background-color 之上 —— 同一行上两种颜色都可见,不再「只剩优先级高的一种」。当前行与查找范围同在一行时由组合规则
      // 一次画两层(查找范围在上:VSCode 装饰层在当前行层之上)。强制颜色模式下渐变被移除(css-color-adjust),当前行本就
      // 不画,查找范围另画虚线框(见下方 @media)。
      // 盖掉 CodeMirror 基础主题的默认当前行底色(#cceeff44 / #99eeff33,同优先级 0,2,0);基底类选择器均 ≥ 0,3,0,不被它刷掉。
      '.cm-activeLine': { backgroundColor: 'transparent' },
      [`${ACTIVE_LINE_GATE} .cm-activeLine`]: { backgroundImage: layer(ACTIVE_LINE) },
      [`${ACTIVE_LINE_GATE} .cm-activeLine.cm-findScope`]: { backgroundImage: `${layer(FIND_SCOPE)}, ${layer(ACTIVE_LINE)}` },
      [`${ACTIVE_LINE_GATE} .cm-activeLine.cm-rangeHighlight`]: { backgroundImage: `${layer(RANGE_HIGHLIGHT)}, ${layer(ACTIVE_LINE)}` },
      // 行号 / 折叠栏不参与文字选择(VSCode 同):在正文里拖选经过 gutter、或在行号上拖动选行时,行号数字不会被选中 / 复制
      '.cm-gutters': {
        backgroundColor: 'var(--md-surface)',
        color: 'var(--md-fg-dim)',
        border: 'none',
        userSelect: 'none',
      },
      // 行号栏不画当前行底色,只把当前行号换高亮色(VSCode editor.renderLineHighlight 默认 'line':margin 不画,
      // editorLineNumber.activeForeground);有选区时照旧高亮光标所在行号。
      '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--md-on-surface-variant)' },
      // 折叠控件(VSCode editor.showFoldingControls 默认 'mouseover',folding.css):展开态的只在鼠标停在行号栏时出现
      //(0.5s 渐显,减少动态效果时不渐变),已折叠的一直显示(cm-foldClosed 见 codemirror-fold-controls)。
      // 只是视觉隐藏:仍可点击,折叠 / 展开命令与读屏不受影响。
      '.cm-foldGutter .cm-gutterElement > span': { opacity: '0', transition: 'opacity 0.5s' },
      '.cm-gutters:hover .cm-foldGutter .cm-gutterElement > span, .cm-foldGutter .cm-gutterElement.cm-foldClosed > span': {
        opacity: '1',
      },
      '@media (prefers-reduced-motion: reduce)': { '.cm-foldGutter .cm-gutterElement > span': { transition: 'none' } },
      // 已折叠区域首行整行底(VSCode editor.foldingHighlight 默认开,editor.foldBackground;HC 为 null → token 透明)。
      // background-color(当前行 / 查找范围的覆盖层渐变叠在上面)。优先级 0,2,0:排在上方 `.cm-activeLine { transparent }`
      // 之后故不被它刷掉,又低于冲突块 / 差异行 / 执行行等基底类(≥ 0,3,0),同一行上那些底色照旧(codemirror-fold-controls 加类)
      '.cm-foldedLine': { backgroundColor: 'var(--md-editor-fold-background)' },
      '.cm-foldPlaceholder': {
        backgroundColor: 'var(--md-surface-container-high)',
        border: 'none',
        color: 'var(--md-on-surface-variant)',
      },
      // 查找匹配(find-match-colors,与 Markdown 编辑模式 / 终端查找同源):其它匹配警告色底 + 描边,当前匹配主色底 + 主色描边
      '.cm-searchMatch': { backgroundColor: FIND_MATCH_CSS.highlightBackground, outline: FIND_MATCH_CSS.highlightOutline },
      '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: FIND_MATCH_CSS.background, outline: FIND_MATCH_CSS.outline },
      // 在选区中查找的范围(codemirror-find 按整行加 .cm-findScope;VSCode editor.findRangeHighlightBackground:灰色半透明底)。
      // 覆盖层:画在冲突块 / 差异行 / 执行行底色之上(见上方当前行注释)
      '.cm-findScope': { backgroundImage: layer(FIND_SCOPE) },
      // 转到符号(⇧⌘O / `@`)预览的整节(codemirror-symbol-reveal 按整行加 .cm-rangeHighlight;同为覆盖层)
      '.cm-rangeHighlight': { backgroundImage: layer(RANGE_HIGHLIGHT) },
      // 强制颜色(Windows 高对比度):底色被抹成 Canvas、轮廓改 CanvasText,当前匹配与其它匹配、选区都不可辨。
      // 对齐 VSCode 高对比度主题:当前匹配 2px Highlight 实线(contrastActiveBorder),其它匹配 1px CanvasText 虚线,
      // 选区画 Highlight 轮廓(不改底色:选区层在文字下方,Highlight 底 + CanvasText 字在部分高对比度主题下对比不足)。
      '@media (forced-colors: active)': {
        '.cm-searchMatch': { outline: '1px dashed CanvasText' },
        '.cm-searchMatch.cm-searchMatch-selected': { outline: '2px solid Highlight' },
        '.cm-selectionBackground': { outline: '1px solid Highlight', outlineOffset: '-1px' },
        // 查找范围底色被抹掉 → 画虚线框(同 VSCode HC 的 findRangeHighlightBorder 思路)
        '.cm-findScope': { outline: '1px dotted CanvasText', outlineOffset: '-1px' },
        '.cm-rangeHighlight': { outline: '1px dotted CanvasText', outlineOffset: '-1px' },
        // 与选区相同的文本 / 光标处单词的其它出现处(VSCode HC editor.selectionHighlightBorder = contrastActiveBorder,
        // hc 主题 border-style: dotted)与匹配括号(editorBracketMatch.border = contrastBorder,实线):底色被抹掉后改画轮廓。
        '.cm-selectionMatch': { outline: '1px dotted CanvasText', outlineOffset: '-1px' },
        // (@media 块里不能写 &:EditorView.theme 会把 & 换成「@media …」,生成无效选择器)
        '.cm-matchingBracket': { outline: '1px solid CanvasText', outlineOffset: '-1px' },
        // 缩进参考线(codemirror-editor-guides 用 background 渐变 + 自定义属性画线):普通线 GrayText、当前块那一条 CanvasText
        //(VSCode HC editorIndentGuide.activeBackground1 比普通线更亮);forced-color-adjust: none 保住系统色渐变。颜色属性设在行
        // 元素本身(行内 --indent-markers 渐变在该元素上解析 var()),不与 baseTheme 在编辑器根上的取值比优先级。
        '.cm-indent-markers': { '--indent-marker-bg-color': 'GrayText', '--indent-marker-active-bg-color': 'CanvasText' },
        // 参考线 ::before 是 z-index:-1(画在行文字下);强制颜色下 Chromium 在行文字后垫一块 Canvas 底板(backplate),
        // 把负层级的参考线盖得只剩行间小点 → 提到 0(仍在缩进空白里,不压文字)。
        '.cm-indent-markers::before': { forcedColorAdjust: 'none', zIndex: '0' },
        // 查找选项 toggle 勾选态(同 forced-colors.css 的 [aria-pressed=true]:内嵌 2px Highlight 轮廓)
        '.cm-panel label.cm-search-option:has(input:checked)': { outline: '2px solid Highlight', outlineOffset: '-2px' },
      },
      '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--md-primary) 14%, transparent)' },
      // 只给配上的括号画底(VSCode bracketMatching.ts _updateBrackets 配不上不加装饰);配不上的透明,并盖掉 Markdown 代码块
      //(Crepe 原版 bracketMatching)baseTheme 的红底
      '&.cm-focused .cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--md-primary) 22%, transparent)' },
      '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'transparent' },
      '.cm-panels': { backgroundColor: 'var(--md-surface-container)', color: 'var(--md-on-surface)' },
      '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--md-outline-variant)' },
      '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--md-outline-variant)' },
      // ⌘F 查找 / 替换面板与跳转行面板:输入框、按钮、复选框与设计层(Input / Button)同一套 token,替代 CodeMirror
      // 默认的白底输入框 + 灰渐变按钮(亮色)/ 黑渐变按钮(暗色)。字号取界面字号而非 CodeMirror 默认的 70%。
      // color-scheme:原生复选框未勾选态按亮 / 暗绘制(否则暗色下是白方块);勾选态走 accent-color。
      // 字号 / 行高固定为界面值(不继承编辑器容器的 editor.fontSize 与缩放;VSCode findWidget.css 固定字号 / 行高 / 高度)。
      // 覆盖全部 CodeMirror 面板(查找 / 替换、⇧⌘M 诊断面板),关闭按钮(基础主题 font: inherit)随之固定。
      '.cm-panel': {
        fontFamily: 'var(--wm-font-sans)',
        fontSize: 'var(--wm-text-md)',
        lineHeight: 'var(--wm-leading-normal)',
        colorScheme: dark ? 'dark' : 'light',
      },
      '.cm-panel label': { color: 'var(--md-on-surface-variant)', fontSize: 'var(--wm-text-xs)' },
      '.cm-textfield': {
        backgroundColor: 'var(--md-surface-container-low)',
        color: 'var(--md-on-surface)',
        // 输入框描边同 design Input(--md-outline,控件边界 ≥ 3:1)
        border: '1px solid var(--md-outline)',
        borderRadius: '4px',
        padding: '2px 6px',
        fontFamily: 'var(--wm-font-sans)',
        fontSize: 'var(--wm-text-sm)',
        outline: 'none',
      },
      '.cm-textfield:focus': { borderColor: 'var(--md-focus-ring)', backgroundColor: 'var(--md-surface-container)' },
      // 占位文字同 design Input(--md-fg-dim:亮色 outline 在 container-low 上只有 4.14:1)
      '.cm-textfield::placeholder': { color: 'var(--md-fg-dim)' },
      // 查找无结果(codemirror-find.ts 置 aria-invalid):错误色描边,聚焦再加 1px 错误色环 —— 同 design Input 的校验失败态
      // (VSCode inputValidation.errorBorder)。
      '.cm-textfield[aria-invalid="true"], .cm-textfield[aria-invalid="true"]:focus': { borderColor: 'var(--md-error)' },
      '.cm-textfield[aria-invalid="true"]:focus': { boxShadow: '0 0 0 1px var(--md-error)' },
      // 匹配计数「3 / 154」(VSCode 查找框右侧的 matchesCount);「无结果」用错误色。
      '.cm-search-count': {
        display: 'inline-block',
        minWidth: '5em',
        margin: '.2em .6em .2em 0',
        color: 'var(--md-fg-dim)',
        fontSize: 'var(--wm-text-xs)',
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
      },
      '.cm-search-count[data-no-results]': { color: 'var(--md-error)' },
      '.cm-button': {
        backgroundImage: 'none',
        backgroundColor: 'var(--md-surface-container-high)',
        color: 'var(--md-on-surface)',
        border: '1px solid var(--md-outline-variant)',
        borderRadius: '4px',
        padding: '2px 8px',
        fontFamily: 'var(--wm-font-sans)',
        fontSize: 'var(--wm-text-xs)',
        cursor: 'pointer',
      },
      '.cm-button:hover, .cm-button:active': {
        backgroundImage: 'linear-gradient(var(--md-state-hover), var(--md-state-hover))',
      },
      '.cm-panel input[type=checkbox]': { accentColor: 'var(--md-primary)', cursor: 'pointer' },
      // 查找选项 toggle(codemirror-find 把复选框排成 Aa / ab / .*):外观同 design IconButton xs(20px 方块、按下态同
      // .wm-icon-button[aria-pressed=true]),原生复选框透明铺满 label(仍可点 / 空格 / Tab 聚焦),选项名视觉隐藏。
      '.cm-search-options': { display: 'inline-flex', alignItems: 'center', gap: '2px', margin: '0 .4em 0 0', verticalAlign: 'middle' },
      // 不在选项组里的 toggle(在选区中查找、保留大小写):与相邻按钮 / 输入框留同样的间距
      '.cm-panel > label.cm-search-option': { margin: '0 .4em 0 0', verticalAlign: 'middle' },
      '.cm-panel label.cm-search-option': {
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '20px',
        height: '20px',
        borderRadius: '4px',
        color: 'var(--md-on-surface-variant)',
        fontSize: '11px',
        lineHeight: '1',
        cursor: 'pointer',
      },
      '.cm-panel label.cm-search-option:hover': {
        backgroundColor: 'var(--md-state-hover)',
        color: 'var(--md-on-surface)',
      },
      '.cm-panel label.cm-search-option:has(input:checked)': {
        backgroundColor: 'color-mix(in srgb, var(--md-primary) 20%, transparent)',
        color: 'var(--md-on-surface)',
        boxShadow: 'inset 0 0 0 1px var(--md-primary)',
      },
      '.cm-panel label.cm-search-option input[type=checkbox]': {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        margin: '0',
        opacity: '0',
        cursor: 'pointer',
      },
      '.cm-panel label.cm-search-option:has(input:focus-visible)': {
        outline: '2px solid var(--md-focus-ring)',
        outlineOffset: '1px',
      },
      '.cm-search-option-name': {
        position: 'absolute',
        width: '1px',
        height: '1px',
        overflow: 'hidden',
        clip: 'rect(0 0 0 0)',
        whiteSpace: 'nowrap',
      },
      '.cm-panel button[name=close]': { color: 'var(--md-on-surface-variant)', cursor: 'pointer' },
      '.cm-panel button[name=close]:hover': { color: 'var(--md-on-surface)' },
      '.cm-button:focus-visible, .cm-panel input[type=checkbox]:focus-visible, .cm-panel button[name=close]:focus-visible': {
        outline: '2px solid var(--md-focus-ring)',
        outlineOffset: '1px',
      },
      // ⇧⌘M 诊断面板的列表(ul[role=listbox][tabindex=0]):获焦画焦点环(WCAG 2.4.7;VSCode 列表获焦 outline focusBorder,
      // 内嵌 -1px:列表 overflow 滚动,外扩会被面板裁掉)。用 :focus 而非 :focus-visible:⇧⌘M 打开时由 openLintPanel 程序化
      // 聚焦,:focus-visible 是否命中取决于浏览器启发式;列表是选择项的组合控件,获焦即需可见(同 VSCode .monaco-list:focus)。
      '.cm-panel.cm-panel-lint ul:focus': { outline: '1px solid var(--md-focus-ring)', outlineOffset: '-1px' },
      // info 诊断(含空状态「No diagnostics」行)竖条:CodeMirror 写死 #999 → 语义 info 色(VSCode editorInfo.foreground)
      '.cm-diagnostic-info': { borderLeftColor: 'var(--md-info)' },
      '.cm-tooltip': {
        border: '1px solid var(--md-outline-variant)',
        backgroundColor: 'var(--md-surface-container)',
        color: 'var(--md-on-surface)',
      },
      // 补全列表字体 / 行高同编辑器正文(VSCode suggestWidgetRenderer:列表 fontFamily / lineHeight 取编辑器 fontInfo,每项高 = 行高;
      // 字号从 .cm-editor 继承)。盖掉 @codemirror/autocomplete 自带的 monospace、行高 1.2 与上下 1px 内边距(同选择器、主题优先于 baseTheme)。
      // 行高与 CODE_EDITOR_LAYOUT_THEME 的 .cm-scroller 同一来源;Markdown 代码块正文不跟随 editor.lineHeight,见 markdownCodeBlockTheme。
      // 最大高度按项高算(VSCode suggestWidget:列表高 = 项数 × itemHeight),盖掉 baseTheme 按字号的 10em(行高变大时可见项锐减、末项截半)。
      // 取 7 项:默认行高下与原 10em(≈ 7.4 项)接近;行高缺省写 1.4em(= 项的 1.4,ul 与 li 同字号)。
      '.cm-tooltip.cm-tooltip-autocomplete > ul': {
        fontFamily: 'var(--wm-editor-font-family, var(--wm-font-mono))',
        maxHeight: 'calc(7 * var(--wm-editor-line-height, 1.4em))',
      },
      '.cm-tooltip.cm-tooltip-autocomplete > ul > li, .cm-tooltip.cm-tooltip-autocomplete > ul > completion-section': {
        lineHeight: 'var(--wm-editor-line-height, 1.4)',
        paddingTop: '0',
        paddingBottom: '0',
      },
      // 图标是 90% 字号的 inline-block,按基线对齐会把整行撑高约 0.5px(项高 ≠ 行高);顶对齐(高度即行高)
      '.cm-completionIcon': { verticalAlign: 'top' },
      '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: 'var(--md-surface-container-highest)',
        color: 'var(--md-on-surface)',
      },
      // 补全源重查期间列表停用:选中项底色不闪成 baseTheme 的 #777 / #444。选择器比 baseTheme 那条(作用域类 + 2 类 + 2 元素 + 属性)
      // 多一个类:多个编辑器共用的样式表里模块先后可能被重排,同权重时后插入的 baseTheme 规则会胜出
      '.cm-tooltip.cm-tooltip-autocomplete-disabled > ul > li[aria-selected]': {
        backgroundColor: 'var(--md-surface-container-highest)',
      },
      // 命中字符:加粗 + 列表命中色(VSCode suggest 的 .monaco-highlighted-label .highlight:font-weight bold、
      // editorSuggestWidget.highlightForeground ← list.highlightForeground;同命令面板 / Quick Open 的 --md-list-highlight),
      // 不用 baseTheme 的下划线
      '.cm-completionMatchedText': {
        textDecoration: 'none',
        fontWeight: 'bold',
        color: 'var(--md-list-highlight)',
      },
    },
    { dark },
  );
}

// 语法高亮:一套 HighlightStyle,颜色全取 theme.css 的 --md-syntax-*(light / dark 各一套值),切主题靠
// <html class="dark"> 即时生效。tag 分组沿用 oneDark;标题只加粗不加下划线。
const codeHighlightStyle = HighlightStyle.define([
  { tag: t.keyword, color: 'var(--md-syntax-keyword)' },
  { tag: [t.name, t.deleted, t.character, t.propertyName, t.macroName], color: 'var(--md-syntax-name)' },
  { tag: [t.function(t.variableName), t.labelName], color: 'var(--md-syntax-function)' },
  { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: 'var(--md-syntax-constant)' },
  { tag: [t.definition(t.name), t.separator], color: 'var(--md-syntax-definition)' },
  {
    tag: [t.typeName, t.className, t.number, t.changed, t.annotation, t.modifier, t.self, t.namespace],
    color: 'var(--md-syntax-type)',
  },
  {
    tag: [t.operator, t.operatorKeyword, t.url, t.escape, t.regexp, t.special(t.string)],
    color: 'var(--md-syntax-operator)',
  },
  { tag: [t.meta, t.comment], color: 'var(--md-syntax-comment)', fontStyle: 'italic' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.link, color: 'var(--md-syntax-link)', textDecoration: 'underline' },
  { tag: t.heading, fontWeight: 'bold', color: 'var(--md-syntax-heading)' },
  { tag: [t.atom, t.bool, t.special(t.variableName)], color: 'var(--md-syntax-constant)' },
  { tag: [t.processingInstruction, t.string, t.inserted], color: 'var(--md-syntax-string)' },
  { tag: t.invalid, color: 'var(--md-syntax-invalid)' },
  // 日志(Log 语言;VSCode 默认主题对 log.tmLanguage 的 scope:级别 / 日期 / 常量 / 字符串 / 异常)。父 tag 的颜色不贴日志语义的在此细分。
  { tag: logTags.verbose, color: 'var(--md-syntax-comment)' },
  { tag: logTags.debug, color: 'var(--md-syntax-function)' },
  { tag: logTags.info, color: 'var(--md-syntax-string)' },
  { tag: logTags.warning, color: 'var(--md-syntax-type)' },
  { tag: logTags.error, color: 'var(--md-syntax-name)', fontWeight: 'bold' },
  { tag: logTags.date, color: 'var(--md-syntax-comment)' },
  { tag: logTags.exceptionType, color: 'var(--md-syntax-name)', fontStyle: 'italic' },
  { tag: logTags.stackFrame, color: 'var(--md-syntax-comment)', fontStyle: 'italic' },
  // Diff / Patch(VSCode 默认主题:meta.diff.header 蓝色系 dark #569cd6 / light #000080;markup.changed 同为蓝色系)。
  // 新增 / 删除行沿用 t.inserted / t.deleted。
  { tag: [diffTags.header, diffTags.changed], color: 'var(--md-syntax-diff-header)' },
]);

const HIGHLIGHT: Extension = syntaxHighlighting(codeHighlightStyle);

/**
 * 任一选区非空时编辑器根带 cm-selectionNotEmpty:内容区不画当前行(底色,高对比度下的边框同,见 high-contrast.css),
 * 行号栏的当前行号色照旧(VSCode currentLineHighlight _shouldRenderInContent 要求所有选区为空;行号栏不受选区影响)。
 */
const activeLineSelectionGate: Extension = EditorView.editorAttributes.of((view) =>
  view.state.selection.ranges.some((r) => !r.empty) ? { class: 'cm-selectionNotEmpty' } : null,
);

const SHARED: Extension = [HIGHLIGHT, activeLineSelectionGate, foldedLineClasses];
const DARK: Extension = [chromeTheme(true), SHARED];
const LIGHT: Extension = [chromeTheme(false), SHARED];

/** 高对比度两套按明暗取变体;HC 专有的边框(当前行 / 选区 / 匹配等)在 src/styles/high-contrast.css。 */
export function codeEditorTheme(resolved: ResolvedTheme): Extension {
  return isDarkTheme(resolved) ? DARK : LIGHT;
}

/**
 * Markdown 代码块(每个代码块一个 CodeMirror,各有自己的「当前行」):只在该代码块获焦且可编辑时画当前行(底色 / 当前行号色;
 * 高对比度下的边框同,见 high-contrast.css),否则每个代码块的第 1 行都带当前行底;只读预览不画(VSCode Markdown 预览没有当前行)。
 * 条件经编辑器根上的 cm-noActiveLine 类表达(焦点变化 / 只读切换都会重算编辑器属性),主题与 high-contrast.css 共用这一个条件。
 * 普通代码编辑器不挂本扩展:失焦也画(VSCode editor.renderLineHighlightOnlyWhenFocus 默认 false)。
 */
const codeBlockActiveLineGate: Extension = [
  EditorView.editorAttributes.of((view) => (!view.hasFocus || view.state.readOnly ? { class: 'cm-noActiveLine' } : null)),
  // 当前行底色的条件已含 cm-noActiveLine(chromeTheme);这里只管当前行号色
  EditorView.theme({ '&.cm-noActiveLine .cm-activeLineGutter': { color: 'inherit' } }),
];

/**
 * Markdown 编辑模式(Crepe)代码块的 CodeMirror 主题。Crepe 不传 theme 时默认 oneDark,亮色主题下仍是深色配色。
 * 同一套 token 外观(光标 / 选区 / 当前行 / 面板)+ --md-syntax-* 语法色 —— 全部随 <html class="dark"> 变色,与 resolved
 * 无关,故亮 / 暗共用这一个扩展,切主题不必重挂编辑器。不声明 dark:内建样式的亮 / 暗变体都被上面的 token 规则覆盖。
 * 编辑区与 gutter 底色 = 代码块外框的 --crepe-color-surface(Milkdown 7.23.1 起 Crepe CSS 不再给 .cm-editor / .cm-gutters
 * 上色,交给 CodeMirror 主题 —— Milkdown/milkdown#2549;chromeTheme 的 --md-surface 会让编辑区与外框两种底色),放在最前
 *(优先级最高)压过 chromeTheme。
 * 代码块同样带 basicSetup 的 ⌘F 面板:一并挂上查找补强(计数 / 无结果 / 快捷键 / 历史,与 CodeEditor 同一个扩展常量)。
 */
export const markdownCodeBlockTheme: Extension = [
  EditorView.theme({
    '&': { backgroundColor: 'var(--crepe-color-surface)' },
    '.cm-gutters': { backgroundColor: 'var(--crepe-color-surface)' },
    // 代码块正文行高是 CodeMirror 默认 1.4(不跟随 editor.lineHeight),补全列表同之(最大高度同为 7 项)
    '.cm-tooltip.cm-tooltip-autocomplete > ul': { maxHeight: 'calc(7 * 1.4em)' },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li, .cm-tooltip.cm-tooltip-autocomplete > ul > completion-section': { lineHeight: '1.4' },
  }),
  LIGHT,
  codeBlockActiveLineGate,
  codeMirrorFind,
  // Crepe 自带的 basicSetup 里的选区高亮按 NFKD 匹配:换成按原文匹配的同款(同 CodeEditor 的 codeEditorBasicSetup)
  replaceBasicSetupSelectionMatch,
  // 同理 ⌘D / ⇧⌘L 换成 CodeEditor 经命令注册表分发的同一组命令
  replaceBasicSetupOccurrenceKeys,
  // ⌘/ / ⇧⌥A 逐选区切换注释、mac ⌃T 照 VSCode transposeLetters(同 CodeEditor)
  replaceBasicSetupCommentKeys,
  replaceBasicSetupTransposeKey,
  // ⌥↑ / ⌥↓ 移动行(边界选区原地保留)、⇧⌥↑ / ⇧⌥↓ 逐选区复制行、mac ⌘⌫ / ⌘⌦ deleteAllLeft / Right(同 CodeEditor)
  replaceBasicSetupLineKeys,
  // ⇧⌫ / mac ⌃H / ⌃⌫ 同 ⌫ 成对删除、mac ⌃O 同回车自动缩进(同 CodeEditor)
  coreEditingKeys,
  // 自动闭合的「光标后字符」与有选区时包裹,按代码块语言(同 CodeEditor 的 autoClosing + 语言配置)
  codeBlockAutoClosing,
  // ⌥← / ⌥→ / ⌥⌫ / ⌥⌦ 等按词移动 / 删除换成 VSCode 规则(同 CodeEditor)
  replaceBasicSetupWordKeys,
  // Crepe 的 basicSetup 同样带 ⇧⌘M 诊断面板:关闭后焦点回代码块(同 CodeEditor)
  lintPanelFocus,
];
