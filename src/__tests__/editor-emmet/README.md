# 编辑器 Emmet(对齐 VSCode 内置 emmet 扩展)

行为契约:**在 HTML / CSS / JSX(.jsx / .tsx)等文件里键入 Emmet 缩写(`ul>li*3`、`div.a`、`m10`),补全列表出现一项
「Emmet 缩写」,回车接受后展开成带跳转位的片段;默认 Tab 照常缩进、不展开;「Emmet: 展开缩写」命令展开光标前的缩写。**
注释 / 字符串 / 属性值 / 标签内部不弹。

## VSCode 参照

- `extensions/emmet/package.json`:`emmet.showExpandedAbbreviation`(`never` / `always` / `inMarkupAndStylesheetFilesOnly`,
  默认 `always`)、`emmet.showAbbreviationSuggestions`(默认 true)、`emmet.triggerExpansionOnTab`(默认 false)、
  `emmet.includeLanguages`(默认 `{}`)、`emmet.excludeLanguages`(默认 `["markdown"]`)、`emmet.syntaxProfiles`。
- 命令 `editor.emmet.action.expandAbbreviation`「Emmet: Expand Abbreviation」(`src/vs/workbench/contrib/emmet/browser/actions/expandAbbreviation.ts`):
  默认键 Tab,仅当 `config.emmet.triggerExpansionOnTab && editorTextFocus && !tabMovesFocus`。zh「Emmet: 展开缩写」,ko「Emmet: 약어 확장」(Continuo ko 里「확장」专指插件,改用「약어 펼치기」)。
- 语言(`extensions/emmet/src/util.ts` `getEmmetMode` / `getMappingForIncludedLanguages`):html、xml、xsl、jade / pug、slim、haml、
  css、scss、sass、less、stylus、`javascriptreact` / `typescriptreact` → jsx;`php` / `handlebars` 映射到 html。`.js` 是
  `javascript`,不给 Emmet;vue 需 Vue 扩展,内置不含。
- 补全(`extensions/emmet/src/defaultCompletionProvider.ts` + `vscode-emmet-helper` `doComplete`):行首 `//` 不给;
  jsx 与映射语言只在 `always` 时给;html 里 `<style>` / `style=""` 按 css、`<script>` 不给;js / ts / jsx / tsx 里
  `this.` 开头、`[…]` 里无 `=` 的、等于文档符号的不给;不展开正在输入的开始标签 `<div`;`isAbbreviationValid` /
  `isExpandedTextNoise`(认不出的单词 `abc` 不给 `<abc></abc>`);样式表长于 4 个字符且是 CSS 属性前缀的不给、缩写须按序出现在
  展开结果里。补全项:标记语言标题 = 缩写,样式表标题 = 展开后的文本;说明「Emmet Abbreviation」;插入为片段(跳转位)。
- 展开选项(`getExpandOptions`):jsx 的 `class` → `className`、`for` → `htmlFor`,自闭合 `<img />`;css 整数 px、小数 em。

## 行为

1. **补全**:支持 Emmet 的文件里,光标前是有效缩写 → 补全列表出现一项(说明「Emmet 缩写」/ `Emmet Abbreviation` /
   `Emmet 약어`,信息为展开预览;预览保留行首 tab / 空格(`white-space: pre-wrap`,tab 宽度 = 编辑器 tabSize;VSCode suggest.css
   `.docs { white-space: pre-wrap }`;第 172 轮前随 `.cm-completionInfo` 的 pre-line 合并成无缩进),与语言自带补全共存;**回车接受** → 替换缩写为展开结果,跳转位可 Tab 依次跳转;展开结果有跳转位
   时末尾补一个最终跳转位(VSCode `SnippetParser.ensureFinalTabstop`):最后一个跳转位上再按 Tab 跳到展开结果末尾、退出片段,不缩进。
   多光标时其余光标处同样的文字一并替换(VSCode 多光标接受补全),见 9。
   - HTML:`ul>li*3` → `<ul>` + 三个 `<li></li>`(按文档缩进单位缩进),光标在第一个 `<li>` 里。
   - JSX(.jsx / .tsx):`div.a` → `<div className="a"></div>`;`label[for=x]` → `htmlFor`。`.js` / `.ts` 不给。
   - CSS:规则体里 `m10` → `margin: 10px;`(补全项标题即展开文本)。
2. **不弹的位置**:注释(HTML / CSS / JS)、字符串(CSS / JS / 模板字符串)、属性值(HTML / JSX)、标签内部(`<div |>`)、
   CSS 顶层选择器位置、CSS 属性值位置(`color: re|`)、html 的 `<script>` 里、行首 `//` 的行;Markdown 不给。
3. **噪声**:认不出的单词(`hello`)、`..`、普通文字结尾的句点、jsx 里 `this.x` / `a[i]` / `console.log`(无 > * + 的 `标识符.…`
   且标识符不是 HTML 标签名)不给;`Foo` / `div.a` 照常。
4. **html 内嵌**:`<style>` 里按 css(`m10` → `margin: 10px;`),`style=""` 属性里按 css。
5. **设置 `emmet.showExpandedAbbreviation`**(编辑器 › Emmet):`never` 不给;`inMarkupAndStylesheetFilesOnly` jsx / tsx 与 php 等
   映射语言不给;`always`(默认)都给。改设置即时生效。
6. **Tab**:默认(`emmet.triggerExpansionOnTab` 关)Tab 照常缩进,不展开;打开后 Tab 展开各光标前的有效缩写(补全列表开着、有非空
   选区、单光标前一个字符是空白 / 行首时照常缩进);一处都展开不了照常缩进。
7. **命令「Emmet: 展开缩写」**(`editor.emmet.action.expandAbbreviation`,命令面板可执行,无默认键):展开光标前的缩写(不套用
   噪声过滤:`abc` → `<abc></abc>`;html 里 `<div|` → `<div></div>`);有选区 → 以选中文字作缩写替换选区;不支持 Emmet 的文件 /
   位置无操作。多光标见 9。
8. **性能**:每次按键只取光标前至多 1000 / 后至多 200 个字符的同一行文本、语法树按位置查一次;Emmet 引擎(emmet 库)按需加载,
   打开支持 Emmet 的文件时预取。
9. **多光标**(VSCode `abbreviationActions.ts` `expandEmmetAbbreviation` 逐个选区取缩写 + `expandAbbreviationInRange`):命令 / Tab /
   回车接受对每个光标(选区)各自展开,取不到有效缩写的光标处原样不动,整次展开一步撤销。各处展开结果相同 → 每处光标都留下,落在各自
   第一个跳转位;结果不同 → 各处都展开,只留最靠前那处的片段(跳转位可 Tab)与光标(VSCode 逐处插入片段,同样只剩最靠前那处)。

10. **列表开着时继续输入,列表不停用**(VSCode 输入时同步更新建议,回车始终接受当前项):Emmet 项按每次输入就地同步重算
   (`CompletionResult.update`;不再是缩写时给空结果而不是 null),不再把补全源置回「重查中」;CodeMirror 在任一补全源重查期间
   整个列表停用、回车换行而不接受(第 210 轮 B 组 1:此前每键停用约 100ms,CSS `col` 再输入 `or` 立即回车得换行)。
   - CSS:规则体里 `col` → `or` 每一键后列表同步可用,回车接受选中的 `color`。
   - HTML:正文里 html 自带补全源返回空、每键仍重查;重查延迟取 VSCode `editor.quickSuggestionsDelay` 默认 10ms(CodeMirror
     默认 100ms,`codeEditorBasicSetup` 的 `activateOnTypingDelay`),`ul` → `>l` 之后约 10ms 内列表恢复可用,回车接受 `ul>l`。

## 刻意差异

- 列表开着时有别的补全源在重查(如 html 正文里 html 补全源每键重查),列表仍停用至多约 10ms(CodeMirror 的设计:重查中的源可能
  带来新项,停用以免接受过时项);VSCode 输入时同步过滤、无停用窗口。停用时选中项底色同正常选中(主题 token)。

- 不提供缩写前缀建议(`emmet.showAbbreviationSuggestions` 的 `a:link` 等)、`|bem` / `|c` / `|t` 过滤器、`emmet.includeLanguages` /
  `excludeLanguages` / `syntaxProfiles` / `preferences` / 自定义片段。
- 多光标展开结果相同时,VSCode 是多光标片段(各处跳转位同步 Tab);CodeMirror 的片段会话只能管一次插入,这里各处光标落在第一个
  跳转位,不留跳转位会话。
- js / ts 的「文档符号」噪声过滤近似为「小写开头且不是 HTML 标签名的 `标识符.…`」(Continuo 无文档符号)。
- 补全列表里 Tab 不接受建议(沿用编辑器现有补全键位:回车接受);VSCode 设置说明里「关闭时仍可按 Tab 接受显示的补全」不适用。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/emmet-abbreviation.ts` | 提取 / 校验 / 噪声过滤 / 展开选项 / 片段模板(按需加载,含 emmet 库) |
| `src/panels/Editor/emmet-data.ts` | HTML 标签名、CSS 属性名表(vscode-emmet-helper data.ts) |
| `src/panels/Editor/codemirror-emmet.ts` | 文件 → Emmet 语法、按语法树判位置、补全源、Tab 键、命令 |
| `src/panels/Editor/CodeEditor.tsx` | 随语言挂上 Emmet 扩展 |
| `src/panels/Editor/editor-text-commands.ts` / `codemirror-text-commands.ts` | 命令登记与实现 |
| `src/plugins/settings/core-setting-specs.ts` / `src/core-plugins/EditorTabPlugin.ts` | 两个设置项 |

## Specs

- `emmet.spec.ts`:补全 / 位置 / 噪声 / 内嵌 / 设置 / Tab / 命令 / 列表开着时继续输入不停用(真实 CodeMirror + 语言包;
  第 10 条用真实 `codeEditorBasicSetup`)
