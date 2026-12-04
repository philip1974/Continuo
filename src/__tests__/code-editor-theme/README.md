# code-editor-theme

行为契约:**代码编辑器(代码文件 + Markdown Source 模式)与应用同一套设计 token,亮 / 暗都成立;Markdown 的 YAML frontmatter 不被误当标题。**

## 行为

- 编辑器正文不用连字:`.cm-scroller` 上 `font-feature-settings: "liga" off, "calt" off`(VSCode `editor.fontLigatures` 默认 false,
  `editorOptions.ts` `EditorFontLigatures.OFF`;Continuo 无该设置,固定关闭)。代码编辑器 / Markdown 源码 / 冲突比较 / 搜索编辑器 /
  Markdown 代码块同(第 213 轮 B 组 2;e2e `font-settings.spec.ts` 计算样式)。终端 xterm 未装连字插件,本就不连字。
- 编辑器背景、gutter、当前行、选区、光标、面板 / 提示框取自 `--md-*` token,字体取设置 `editor.fontFamily` 的 `--wm-editor-font-family`(缺省 `--wm-font-mono`,见 font-settings);一套样式同时适配
  `:root`(亮)与 `.dark`(暗),底色与画布 / 终端 / Markdown 编辑器一致(不再是 oneDark 的 `#282c34`)。
- 补全列表字体 / 字号 / 行高同编辑器正文(VSCode `suggestWidgetRenderer.ts`:列表取编辑器 fontInfo,每项高 = 行高):`ul` 字体取
  `--wm-editor-font-family`、项行高取 `--wm-editor-line-height`(缺省 1.4,与 `.cm-scroller` 同一来源)、无上下内边距、图标顶对齐
  (90% 字号的 inline-block 按基线对齐会把项撑高约 0.5px);字号从 `.cm-editor` 继承(含字体缩放),popout 同。盖掉
  `@codemirror/autocomplete` 自带的 `monospace` / 行高 1.2 / 上下 1px 内边距(第 172 轮 B 组)。Markdown 代码块的补全列表字体同,
  行高 = 代码块正文的 1.4(代码块不跟随 `editor.lineHeight`)。补全详情(`.cm-completionInfo`)仍用界面字体(VSCode 文档区同)。
- 补全列表命中字符加粗 + 列表命中色 `--md-list-highlight`(VSCode suggest `.monaco-highlighted-label .highlight` bold +
  `editorSuggestWidget.highlightForeground` ← `list.highlightForeground`;同命令面板 / Quick Open),不用 baseTheme 的下划线;
  HC / 强制颜色下另加下划线(同 picker 的 `<mark>`)(第 210 轮 B 组 4)。补全源重查期间列表停用时,选中项底色仍是
  `--md-surface-container-highest`,不闪成 baseTheme 硬编码的 `#444` / `#777`(选择器比 baseTheme 那条多一个类,共用样式表里模块
  先后被重排也不输;第 210 轮 B 组 1)。
- 补全列表最大高度按项高算 = 7 × 项行高(`calc(7 * var(--wm-editor-line-height, 1.4em))`,Markdown 代码块 `calc(7 * 1.4em)`),
  任意行高下都恰好 7 项、不截半;盖掉 baseTheme 按字号的 `10em`(行高变大时可见项锐减、末项截半,第 173 轮 A1)。VSCode
  `suggestWidget.ts` 列表高 = 项数 × itemHeight(默认 12 项);此处取 7 项,保持默认行高下与原 `10em`(≈ 7.4 项)外观接近。
- 语法高亮:一套 HighlightStyle,颜色只引用 `theme.css` 的 Continuo 自有槽位 `--md-syntax-*`(keyword / name / function /
  constant / definition / type / operator / comment / string / heading / link / invalid),`:root` 与 `.dark` 各一套值:
  暗色 = oneDark 原值,亮色 = One Light 同色相加深;两主题每个语法色对编辑器底色 `--md-surface` ≥ 4.5(原亮色 One Light
  注释 2.51 / 字符串 3.13 / 类型 3.12 / 属性 3.58)。组件里不写字面 hex;标题只加粗、不加下划线。切主题靠 `<html class="dark">`
  即时换色(亮 / 暗挂的是同一个 HighlightStyle)。
- 聚焦时不画 CodeMirror 基础主题的 `1px dotted` 轮廓(`&.cm-focused { outline: none }`;VSCode 编辑器聚焦无边框,光标 / 当前行即焦点指示),
  Markdown 代码块的 CodeMirror 同样。
- 暗色向 CodeMirror 声明 dark 主题(内建样式选暗色变体),亮色不声明。切换主题热替换,不重建编辑器。
- Markdown 编辑模式(Crepe)的代码块用同一套 token 外观 + `--md-syntax-*` 高亮(`markdownCodeBlockTheme`),不再是 Crepe
  默认的 oneDark(亮色主题下仍是深色配色);亮 / 暗共用一个扩展(不声明 dark),切主题不重挂编辑器。代码块(含 `$$` 公式块)
  外框、编辑区与 gutter 同一底色 `--crepe-color-surface`(= `--md-surface-container`),每个语法色对它四套主题(亮 / 暗 /
  高对比度深 / 浅)均 ≥ 4.5。Milkdown 7.23.1 起 Crepe CSS 不再给 `.cm-editor` / `.cm-gutters` 上色(交给 CodeMirror 主题,
  Milkdown/milkdown#2549),编辑区曾取了代码编辑器外观的 `--md-surface`、与外框两种底色(第九十六轮审计 A 组 2)——
  `markdownCodeBlockTheme` 以最高优先级把两者设回 `--crepe-color-surface`(e2e `markdown-editor-style.spec.ts` 四套主题计算样式核对)。
- 当前行(VSCode `editor.renderLineHighlight` 默认 `'line'`,`currentLineHighlight.ts`):内容区当前行底色只在**所有选区都为空**时画
  (`_shouldRenderInContent`;任一选区非空时编辑器根带 `cm-selectionNotEmpty`,高对比度下的当前行边框同样不画,调试执行行底色不受影响);
  条件只决定画不画当前行这一层,不把当前行刷成透明(条件全在 `:where()` 里;第 155 轮:曾用 0,4,0 的透明规则把光标行上的
  其它整行底色一并刷掉)。高对比度下当前行不画底色(规则本身排除 `.hc-black / .hc-light`),high-contrast.css 不另刷透明底;
- 整行装饰分两层(VSCode 当前行与各整行装饰各画一层半透明块,叠加后都可见):**基底**类 —— 合并冲突块
  (`.cm-merge-*-content / header`)、比较视图差异行(`.cm-changedLine`)、调试执行行 —— 用 `background-color`(选择器 ≥ 0,3,0,
  高于编辑器主题盖 CodeMirror 默认当前行色的 `.cm-activeLine { background-color: transparent }`);**覆盖层**类 —— 当前行、在选区中
  查找的范围(`.cm-findScope`)—— 只用 `background-image` 单色渐变,画在底色之上;两者同在一行时组合规则一次画两层(查找范围在上)。
  所以冲突块里的查找范围、光标所在的冲突 / 差异 / 执行行,两种颜色都可见(第 156 轮:冲突底色抬到 `.cm-line` 优先级后曾把查找
  范围底色整个盖掉)。高对比度下查找范围去掉渐变(`background-image: none`)只画边框,不动底色;强制颜色下渐变被系统移除
  (css-color-adjust),查找范围改画 CanvasText 虚线框;
  行号栏不画当前行底色,只把光标所在行号换成高亮色(有选区时照旧)。代码编辑器、Markdown 源码与 Markdown 代码块一致
  (代码块另按获焦 / 只读,见 markdown-editor-style)。多光标时只高亮**主光标**所在行的行号(VSCode `lineNumbers.ts`
  `onCursorStateChanged` 只取主光标;`codemirror-active-line-gutter.ts` 替换 basicSetup 的 `highlightActiveLineGutter`,
  代码编辑器 / Markdown 源码 / 冲突比较 / 搜索编辑器;Markdown 代码块仍是 Crepe 自带的按所有光标),内容区当前行底色仍按所有光标(第 199 轮)。
- 行号栏至少 5 位数字宽(VSCode `editor.lineNumbersMinChars` 默认 5,`editorOptions.ts` 宽 = max(位数, 5) × 数字宽):行号元素
  `min-width: calc(5ch + 8px)`(8px = CodeMirror 行号内边距),按 `ch` 随字体 / 字号 / 缩放;行数 9 → 10、99 → 100 时正文不横移
  (第 199 轮前行号栏随位数变宽)。代码编辑器(含 Markdown 源码)与冲突比较 / 搜索编辑器的共享行布局主题同一规则。
- 未获焦选区(VSCode `selections.css` + `editor.inactiveSelectionBackground`):编辑器获焦时选区取 `--md-editor-selection`,失焦后取
  `--md-editor-selection-inactive` = 同色、透明度 × 0.5(高对比度深 × 0.7,同 VSCode 默认;高对比度的选区边框照旧),Markdown 代码块同。
- 折叠控件(VSCode `editor.showFoldingControls` 默认 `'mouseover'`,folding.css):展开态的折叠标记平时透明,鼠标停在行号栏
  (`.cm-gutters:hover`)时显示(0.5s 渐显,减少动态效果时不渐变);已折叠行的标记一直显示(该行 gutter 元素带 `cm-foldClosed`)。
  只是视觉隐藏:透明时仍可点击,折叠 / 展开命令与键盘、读屏不受影响;强制颜色 / 高对比度下同样按悬停显示(同 VSCode)。
- 已折叠区域首行整行底(VSCode `editor.foldingHighlight` 默认开,`foldingDecorations.ts` 的 `folded-background` 整行装饰 +
  `editor.foldBackground`):该行内容区 `.cm-line` 带 `cm-foldedLine`,底色 `--md-editor-fold-background` = 选区色透明度 × 0.3
  (高对比度两套透明,VSCode hcDark / hcLight 为 null)。background-color:当前行 / 查找范围的覆盖层叠在上面,选区照常可见;
  优先级低于冲突块 / 差异行 / 执行行等基底类,同一行上以它们的底色为准(VSCode 两层叠画,半透明叠色略异)。
- Markdown(`forceLanguage='markdown'` 或 `.md` / `.markdown` 文件):文首 `---` 包起来的 frontmatter 按 YAML 解析高亮;
  不在文首的 `---` 等照常按 Markdown 解析。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/code-editor-theme.ts` | token 化的编辑器外观 + 亮 / 暗语法高亮;`markdownCodeBlockTheme` 供 Crepe 代码块 |
| `src/panels/Editor/CodeEditor.tsx` | 按主题热切 `codeEditorTheme`;Markdown 用 `yamlFrontmatter({ content: markdown() })` |
| `src/panels/Editor/codemirror-fold-controls.ts` | 已折叠行的 gutter 元素加 `cm-foldClosed`(折叠控件常显)、内容区整行加 `cm-foldedLine`(折叠首行底色) |
| `src/panels/Editor/codemirror-active-line-gutter.ts` | 当前行号只标主光标行(替换 basicSetup 的 `highlightActiveLineGutter`) |
| `src/panels/Editor/editor-line-layout.ts` | `LINE_NUMBERS_MIN_WIDTH` 行号栏最小 5 位数字宽 |
| `src/styles/theme.css` | `--md-editor-selection-inactive`、`--md-editor-fold-background` 四套主题 |
| `src/styles/high-contrast.css` | 高对比度当前行边框同样要求所有选区为空(不另刷透明底) |

## Specs

| File | 覆盖 |
|---|---|
| `code-editor-theme.spec.tsx` | frontmatter 解析树、注入样式取 token、dark facet、亮色标题无下划线、`--md-syntax-*` 两主题对偶 + ≥ 4.5 + 无字面 hex + 亮暗同一 HighlightStyle;Markdown 代码块主题同 HighlightStyle、不声明 dark、语法色对 `--crepe-color-surface`(surface-container)四套主题 ≥ 4.5、编辑区 / gutter 计算底色 = `var(--crepe-color-surface)`;补全列表(代码编辑器 / Markdown 代码块)计算字体、行高、内边距、图标对齐、最大高度 = 7 × 项行高、命中字符加粗 + 命中色无下划线、停用时选中底色仍取 token;行号元素最小宽 `calc(5ch + 8px)`(代码编辑器 / Markdown 源码 / 共享行布局主题);获焦 / 未获焦选区规则取各自 token,四套主题未获焦 = 同色 × 0.5(HC 深 × 0.7) |
| `tests/e2e/editor-gutter-selection-cursor.spec.ts` | 行号元素宽 ≥「99999」、9 → 10 / 99 → 100 行正文左缘不变;失焦后选区透明度为获焦的一半;underline / block-outline 光标宽 = 光标后字宽 |
| `tests/e2e/font-settings.spec.ts`(补全列表用例) | 真实补全列表与代码行的计算字体 / 字号 / 行高一致、项高 = 行高;改 `editor.fontFamily` / `editor.lineHeight` 后即时跟随;默认 / 24 / 30 行高下最大高度都恰好容纳 7 项 |
| `current-line-fold-controls.spec.ts` | 选区非空(含多光标之一)→ `cm-selectionNotEmpty`,三种编辑器一致、当前行号照旧;多光标只高亮主光标行号、内容区当前行按所有光标;当前行底色只在无选区 / 非 cm-noActiveLine / 非 HC 时画、行号栏无底色;整行装饰两层:覆盖层(当前行 / 查找范围,含 high-contrast.css)只用 background-image、组合规则查找范围在上,基底(合并冲突 / 差异行 / 调试执行行)只用 background-color 且优先级高于覆盖层上所有 background-color 规则(冲突 × 查找范围、冲突 × 当前行、差异行 × 当前行、执行行 × 当前行等);折叠行 `cm-foldClosed` 随折叠 / 展开 / 编辑更新,大量嵌套折叠一次倒序加入(全部折叠)时逐行标出;折叠首行内容区 `cm-foldedLine` 随折叠 / 展开出现与消失,样式取 `--md-editor-fold-background`(background-color,排在当前行 transparent 规则之后);折叠标记透明 / 悬停或已折叠显示 / 减少动态效果规则 |
| `tests/e2e/editor-current-line-fold-controls.spec.ts` | 真实计算样式:选中文字后当前行底透明、清除后恢复;有选区时光标行上的查找范围(在选区中查找)/ 合并冲突内容行与标记行底色照旧;冲突块里在选区中查找:冲突底色(background-color)与范围底色(background-image)同时在,光标收回范围内时再叠当前行(两层渐变),强制颜色下范围画虚线框;行号栏无底色;折叠标记悬停行号栏才显示,已折叠的常显(每次读数前重新悬停并断言悬停态、关过渡,不受真实鼠标事件与 0.5s 渐变影响) |
