# code-editor-theme

行为契约:**代码编辑器(代码文件 + Markdown Source 模式)与应用同一套设计 token,亮 / 暗都成立;Markdown 的 YAML frontmatter 不被误当标题。**

## 行为

- 编辑器背景、gutter、当前行、选区、光标、面板 / 提示框取自 `--md-*` token,字体取设置 `editor.fontFamily` 的 `--wm-editor-font-family`(缺省 `--wm-font-mono`,见 font-settings);一套样式同时适配
  `:root`(亮)与 `.dark`(暗),底色与画布 / 终端 / Markdown 编辑器一致(不再是 oneDark 的 `#282c34`)。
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
  条件只决定画不画当前行这一层,不把当前行刷成透明:底色规则的条件全在 `:where()` 里,优先级与整行装饰同级,光标行上的
  查找范围(`.cm-findScope`)、合并冲突块(`.cm-merge-*-content / header`)、比较视图差异行、调试执行行底色在有无选区时都照旧
  (VSCode 当前行是独立一层;第 155 轮:曾用 0,4,0 的透明规则把它们一并刷掉)。高对比度下当前行不画底色(规则本身排除
  `.hc-black / .hc-light`),high-contrast.css 不再另刷透明底;
  行号栏不画当前行底色,只把光标所在行号换成高亮色(有选区时照旧)。代码编辑器、Markdown 源码与 Markdown 代码块一致
  (代码块另按获焦 / 只读,见 markdown-editor-style)。
- 折叠控件(VSCode `editor.showFoldingControls` 默认 `'mouseover'`,folding.css):展开态的折叠标记平时透明,鼠标停在行号栏
  (`.cm-gutters:hover`)时显示(0.5s 渐显,减少动态效果时不渐变);已折叠行的标记一直显示(该行 gutter 元素带 `cm-foldClosed`)。
  只是视觉隐藏:透明时仍可点击,折叠 / 展开命令与键盘、读屏不受影响;强制颜色 / 高对比度下同样按悬停显示(同 VSCode)。
- Markdown(`forceLanguage='markdown'` 或 `.md` / `.markdown` 文件):文首 `---` 包起来的 frontmatter 按 YAML 解析高亮;
  不在文首的 `---` 等照常按 Markdown 解析。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/code-editor-theme.ts` | token 化的编辑器外观 + 亮 / 暗语法高亮;`markdownCodeBlockTheme` 供 Crepe 代码块 |
| `src/panels/Editor/CodeEditor.tsx` | 按主题热切 `codeEditorTheme`;Markdown 用 `yamlFrontmatter({ content: markdown() })` |
| `src/panels/Editor/codemirror-fold-controls.ts` | 已折叠行的 gutter 元素加 `cm-foldClosed`(折叠控件常显) |
| `src/styles/high-contrast.css` | 高对比度当前行边框同样要求所有选区为空(不另刷透明底) |

## Specs

| File | 覆盖 |
|---|---|
| `code-editor-theme.spec.tsx` | frontmatter 解析树、注入样式取 token、dark facet、亮色标题无下划线、`--md-syntax-*` 两主题对偶 + ≥ 4.5 + 无字面 hex + 亮暗同一 HighlightStyle;Markdown 代码块主题同 HighlightStyle、不声明 dark、语法色对 `--crepe-color-surface`(surface-container)四套主题 ≥ 4.5、编辑区 / gutter 计算底色 = `var(--crepe-color-surface)` |
| `current-line-fold-controls.spec.ts` | 选区非空(含多光标之一)→ `cm-selectionNotEmpty`,三种编辑器一致、当前行号照旧;当前行底色只在无选区 / 非 cm-noActiveLine / 非 HC 时画、行号栏无底色;当前行底色规则(含 high-contrast.css)优先级不高于 `.cm-findScope`、低于合并冲突块底色;折叠行 `cm-foldClosed` 随折叠 / 展开 / 编辑更新,大量嵌套折叠一次倒序加入(全部折叠)时逐行标出;折叠标记透明 / 悬停或已折叠显示 / 减少动态效果规则 |
| `tests/e2e/editor-current-line-fold-controls.spec.ts` | 真实计算样式:选中文字后当前行底透明、清除后恢复;有选区时光标行上的查找范围(在选区中查找)/ 合并冲突内容行与标记行底色照旧;行号栏无底色;折叠标记悬停行号栏才显示,已折叠的常显 |
