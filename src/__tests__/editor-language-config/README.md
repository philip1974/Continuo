# editor-language-config

行为契约:**代码编辑器按 VSCode 内置语言配置(`extensions/*/package.json` 与 `language-configuration.json`)认语言、加注释、折叠、
回车缩进与自动闭合 —— 非 JS 语言的开发者从 VSCode 迁来,常用文件不再是纯文本、⌘/ 不再无反应、旧式模式语言也能折叠。**

## 行为

1. **按文件名认语言**(VSCode 优先级:完整文件名 > 文件名模式 > 最长扩展名,都不分大小写;只补语言表认不出 / 认错的几族):
   - Python:`.pyi` / `.rpy` / `.pyw` / `.cpy` / `.gyp` / `.gypi` / `.ipy` / `.pyt`、`SConstruct` / `SConscript`。
   - Ruby:`.gemspec` / `.rake` / `.ru` / `.podspec` / `.rbx` / `.rjs` / `.erb` / `.rbi`,`Gemfile` / `Rakefile` / `Podfile` /
     `Vagrantfile` / `Brewfile` / `Guardfile` / `Capfile` / `Fastfile` … 等 VSCode 列出的文件名。
   - Shell:VSCode shellscript 的扩展名(`.bash_aliases` / `.zsh-theme` / `.fish` / `.csh` / `.ebuild` …)与文件名(`.envrc` /
     `APKBUILD` / `PKGBUILD` / `.hushlogin` …);Makefile(`Makefile` / `GNUmakefile` / `OCamlMakefile` / `.mk` / `.mak`)仍取 Shell 着色。
   - INI(`.ini`)、properties(`.conf` / `.properties` / `.cfg` / `.gitconfig` / `.gitmodules` / `.gitattributes` / `.editorconfig` /
     `.directory` / `.repo`、`gitconfig`、`.git/config`、`.config/git/config`)、dotenv(`.env` / `.env.*` / `.flaskenv` / `user-dirs.dirs`)
     → Properties 着色(`.cfg` 不再误认为 TTCN_CFG);`nginx*.conf` 保留 Nginx 着色,注释等按 properties。
   - `.gitignore` / `.gitignore_global` / `.git-blame-ignore-revs`(VSCode ignore 语言,无对应语言包)→ Shell 着色(`#` 注释、glob 路径)。
   - XML:VSCode xml 的扩展名(`.csproj` / `.fsproj` / `.vbproj` / `.xaml` / `.props` / `.targets` / `.storyboard` / `.xib` / `.nuspec` …);
     `.dtd` 保留语言表的 DTD。
   - `.bat` / `.cmd`:无对应语言包 → 纯文本,⌘/ 加 `@REM`。
   - `go.mod` / `go.work` / `go.sum`(Go 扩展 golang/vscode-go 的文件名语言,非 VSCode 内置):完整文件名优先于 XML 的 `.mod` 扩展名 → 纯文本;`go.mod` / `go.work` 的 ⌘/ 加 `//`(不再写 `<!-- -->` 弄坏文件)。其余 `.mod` 仍按 VSCode 认成 XML。
2. **文件名认不出时按首行**(VSCode `firstLine`,在文件名之后、只看打开时内容的第一行的前 1000 个字符,去掉 BOM):`#!…bash/sh/zsh/fish…`
   → Shell;`#!…python3` → Python;`#!…ruby` / `perl` / `pwsh` / `php` / `julia` / `groovy`;`#!/usr/bin/make` → Shell;`#!…node`
   → JavaScript;`#!…deno|bun|ts-node` → TypeScript;`<?xml` / `<svg` → XML;`#cloud-config` → YAML。之后编辑不改语言;改名时按当前第一行重判。
3. **注释符**(⌘/ 与 ⇧⌥A):JSON / JSONC(`tsconfig.json` 等)`//` 与 `/* */`;INI `;`;properties / dotenv / ignore `#`;
   Python 块注释 `"""`;Ruby 块注释 `=begin` / `=end`;Lua 块注释 `--[[` / `]]`(此前 `]]--`)。
4. **折叠**:
   - `#region` 一类成对标记按各语言 `folding.markers` 折叠(Python / YAML / Shell `# region`、C / C++ `#pragma region`、C# / PowerShell
     `#region`、Go / Rust / Java / JS / TS / JSON `// region`、Java `<editor-fold>`、CSS / SCSS / LESS `/* #region */`、HTML / XML /
     Markdown `<!-- #region -->`、SQL `-- #region`、Perl `=pod` / `=cut`、VB `#Region`、bat `:: #region` …),含结束标记行;嵌套按层
     配对,配不上的起始标记当普通行。与语法树折叠共存。Ruby / Lua / Makefile / Dockerfile / INI 等 VSCode 无标记的语言不认 `# region`。
   - 语言没有语法树折叠(旧式模式:Shell / Ruby / Lua / C# / Dockerfile / Makefile / INI / .env …,以及纯文本)→ 按缩进折叠:本行之后、
     第一个缩进不大于本行的非空行之前的各行(至少一行更深)。非 offSide 语言块尾空行算进块里;offSide 语言(CoffeeScript / F# /
     Clojure / Pug …)块尾空行归下一块。有语法树折叠的语言(JS / Rust / Go …)不另按缩进折叠。
   - Python / YAML 虽有 lezer 语法树,也按缩进(offSide)折叠 —— VSCode 无内置的语法折叠,走 indentRangeProvider:块尾同级缩进的
     注释在块内、文件末尾的块不连结尾空行一起折(此前按语法树:注释露在折叠行下;末尾空行被藏,⌘↓ 把块又展开)。Markdown 例外
     (有自己的标题节 / 列表折叠)。
   - 缩进语法 Sass(`.sass`)按缩进折叠(VSCode 无内置 Sass 语言,按缩进):lang-sass 缩进方言的语法折叠终点落在下一条规则的
     行首,折叠后下一条规则的选择器接到折叠行上(`.a` 折叠吞掉 `.c`)。SCSS 仍按语法树(花括号块)折叠。
5. **回车缩进**:YAML(与 Dockerfile)光标前的文本匹配 VSCode `increaseIndentPattern`(以 `:` / `-` 结尾,或末尾有未闭合的 `{` / `(`)
   → 下一行多缩一级(`a:` 回车 → `  `);其它情况照旧。
   - 语言给不出缩进(无 indent 的旧式模式:Shell / PowerShell / Perl …;Markdown 源码模式;纯文本)时按 VSCode onEnter 的括号规则
     (默认括号 `{}` `[]` `()`):光标前(忽略尾部空白)以左括号结尾 → 新行比本行多缩一级(按缩进单位);光标在 `{}` / `[]` / `()`
     之间 → 拆成三行,中间行多缩一级、右括号保持本行缩进(`f() {|}` → `f() {` / `  |` / `}`)。字符串 / 注释 / 正则 / Markdown 行内代码里的
     括号不算(`# {`、`echo "{` 回车不缩进;与括号匹配同一非代码口径)。语言自有缩进(JS / Lua / SQL …)与 YAML 规则给出的结果不变。所见即所得 Markdown 不涉及。
     Markdown 源码模式在文档末尾(无末尾换行)与文档中间一致(frontmatter 包装的外层 Document 同 Markdown 不给缩进;frontmatter 里的
     YAML 缩进不变)。超长行保护模式(有语言但不挂解析器,认不出注释 / 字符串)不按括号,沿用本行缩进(`// f(` 回车不缩进);纯文本照常按括号。
   - **键入右括号回缩**(VSCode electric character,`InterceptorElectricCharOperation` / `electricCharacter.ts`;第 334 轮审计 B 组:
     此前只靠语言包 indentOnInput,多数只认 `}`):单光标、无选区、行上括号前只有空白时键入 `)` / `]` / `}` → 本行缩进对齐到匹配左括号
     所在行的缩进(`foo(` / `  a,` / `  |` 键入 `)` → `)` 回到第 0 列;JS / TS / C / Go `)`、JS / Rust / Ruby `]`、Shell `}` 同)。
     不回缩:括号前有文字、左括号在同一行或配不上、注释 / 字符串里、纯文本 / 超长行保护模式(无语言)、多光标(VSCode 同限单光标)、
     输入法组字;YAML 普通 / 块标量里(`condition: and(` 续行、`run: |` / `key: >` 块内;VSCode 记号是 `string.unquoted.*`,
     第 335 轮 A1:此前回缩可能让 YAML 解析失败;流式集合 `[` `]` 照常);语言 VSCode `brackets` 里没有的右括号(html / xml 无 `[]`、
     json 无 `()`、ignore 无 brackets 都不回缩;嵌入的 `<script>` 等按默认 `)]}`;第 335 轮 A1)。语言包 indentOnInput 认得的行(JS / Java / CSS 的 `}` 等)交给语言自己的缩进(VSCode 先走 AutoIndentOperation)。
     与键入同一步撤销。
6. **自动闭合**:VSCode `autoClosingPairs` 没有单引号的语言不再自动补 `'`:Rust(生命周期 `<'a>` / `&'a`)、F#、properties、bat;
   Markdown 按 markdown-basics 只闭合 `{} [] () <>`(`"` `'` 不闭合);其余语言不变。包裹选区(surroundingPairs)、光标后字符
  (autoCloseBefore)与退格成对删除见 `src/__tests__/editor-auto-closing/`。

## 刻意差异

- properties / INI 的 `blockComment`(`#` / `;` 加空格)不移植:VSCode 的占位写法,CodeMirror 判断块注释时会把行尾空格当闭合符。
- 缩进折叠逐行求值(结果与 VSCode `computeRanges` 一致;起始 / 结束标记与缩进块交错的少见写法不做 VSCode 的整篇丢弃处理)。
- YAML `decreaseIndentPattern`(`^\s+\}$`)由语言包 indentOnInput 在输入 `}` 时处理;increaseIndentPattern 里的 `&amp;` 原样照搬
  (VSCode 原文如此,`key: &anchor` 行尾回车不加缩进)。
- 括号回车规则只用默认括号 `{}` `[]` `()`(不移植各语言 `brackets` 里的关键字对,如 VB `Sub` / `End Sub`),只在语言给不出缩进时
  生效(VSCode 对所有语言先走 onEnter 再按缩进规则调整);右括号移到下一行只在光标紧挨成对括号时(CodeMirror insertNewlineAndIndent
  的拆分条件,`{| }` / `(|}` 不拆)。
- 键入右括号回缩只认 `)` `]` `}`(不移植各语言 `brackets` 里的关键字对 / `<>`;单字符括号按语言 `brackets` 取子集);YAML 标量
  只在回缩处按字符串处理(括号配对 / 转到括号不改,沿用 codemirror-non-code 口径);与键入合成一步撤销(VSCode 之后断开;已登记
  「输入右括号触发的自动缩进不另断」);Markdown 编辑模式代码块不挂(Crepe 原版键入)。
- 首行正则 VSCode 按「后注册的先测」,此处按扩展目录名倒序近似(这些正则实际互不重叠)。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/vscode-language-config.ts` | 移植的 VSCode 数据:文件名 / 模式 / 扩展名表、首行正则、折叠规则、注释符、闭合括号、YAML 缩进规则;`associationByPath` / `associationByFirstLine` |
| `src/panels/Editor/codemirror-language-config.ts` | 接到 CodeMirror:languageData 覆盖、`markerAndIndentFolding`(foldService)、YAML 回车缩进与 `bracketEnterIndent`(indentService)、`electricCloseBracket`(transactionFilter) |
| `src/panels/Editor/CodeEditor.tsx` | `resolveLanguage`(内置 → VSCode 表 → 日志 → 语言表 → 首行)、`pickLanguage` / `loadedLanguage` 带上语言配置 |
| `src/panels/Editor/codemirror-basic-setup.ts` | 常驻 `markerAndIndentFolding`、`bracketEnterIndent`、`electricCloseBracket` |

## Specs

| File | 覆盖 |
|---|---|
| `language-config.spec.ts` | 文件名 / 首行识别表;各语言 ⌘/ 与 ⇧⌥A;标记与缩进折叠(offSide、嵌套、配不上、与语法树共存、Ruby 无标记、纯文本、`.sass` 按缩进不吞下一条规则、`.scss` 仍按语法树);YAML 回车缩进;语言无缩进时括号回车缩进(Shell / PowerShell / Perl / Markdown / 纯文本,注释 / 字符串里的括号,JS / Lua / YAML 不变);键入右括号回缩(各语言 `)` / `]` / `}`、indentOnInput 照旧、不回缩的情形含 YAML 标量 / html / xml `]`、一步撤销);Rust / F# / properties 不补 `'` |
| `tests/e2e/editor-language-config.spec.ts` | 实机:Shell 折叠箭头 + ⌥⌘[、Python `# region`、Rust `'`、YAML `a:` 回车、括号间 / 行尾左括号回车缩进(.sh / .ps1 / .pl / .md 源码模式 / .txt,.js 对照)、键入右括号回缩(.js `)` / `]`、.sh `}`;YAML 标量 `)`、.html `]` 不回缩)、tsconfig.json ⌘/、shebang 脚本 |

- 折叠范围向下最多找 5 万行(第 167 轮):折叠 gutter 在每次按键 / 滚动时对视口里每一行各算一次折叠范围,原先缩进折叠 / 标记折叠都扫到块尾为止、没有上限 ——「其下整篇更深或全是空行」的行每次都扫到文档末尾(800 万行约 1.8 秒)。现在超过 5 万行的块不可折叠(已知取舍;VSCode 对大文件是整体关掉折叠)。
  - 第 168 轮:上限是每行的,视口里上百行都是超大块的祖先(逐级嵌套的阶梯、其下 6 万行更深)时合计仍是数秒 —— 同一份文档上「长扫描」(超过 1000 行)累计满 50 万行后,每行只再找 1000 行。口径细节:块 ≥ 5 万行且其后还有行 → 不可折叠;offSide 语言里短块之后紧跟超过上限的空行时同样不可折叠(找不到块尾)。恢复视图状态时,改前折叠着的超限块会被展开。
  - 第 169 轮:长扫描预算只计**没找到块尾**的扫描(第一版把成功的也计入:一个 3000 行的类反复问 168 次后就不可折叠,只滚动不编辑时折叠箭头会消失;60 万行文档「全部折叠」只折上前 167 个类)。找得到块尾的块始终可折叠。
  - 第 170 轮:取消「长扫描预算」(预算用完后把扫描缩短到 1000 行,会让找得到块尾的 1001–49999 行的块也不可折叠:6 万行的顶层类在视口里被问约 10 次后,其中 3000 行的方法就失去折叠箭头)。改为按 1000 行一段做摘要(缩进:段内最小缩进与最后一个非空行;标记:深度净变化与最低点)并按文档缓存,同一段只逐行看一次、之后整段跳过;结果与逐行扫描逐行一致(差分规范)。5 万行上限不变。
- `python-yaml-no-syntax-fold-fallback.spec.ts`(边界审计第 297 轮):Python / YAML 缩进给不出区域时 CodeMirror 退到语法树折叠(括号 /
  三引号字符串 / 流式序列),绕过只按缩进折叠的口径并与缩进折叠交叉 → 这两种语言的语言包换成不提供语法树折叠的版本(VSCode 只有
  indentRangeProvider)。
- `region-marker-fold-does-not-cross-syntax-fold.spec.ts`(边界审计第 298 轮,既有):`// region` 起点在括号块里、`// endregion` 在块后,
  两者都可折叠且交叉 → 起点所在的语法树折叠先于它结束时标记对不算区域(VSCode sanitizeAndMerge 丢掉交叉的后开始者)。已知:反过来
  (括号块起点在标记对里、终点越过 endregion)仍两者都可折叠(要为每行向上找标记对,未做)。
- 第 299 轮(上一条的回归):交叉判定在语法树没解析到标记对终点时把截在解析前沿的外层块当成先结束,丢掉合法区域
  (`region-marker-fold-survives-unfinished-syntax-tree.spec.ts`)→ 树未解析到终点不判断;HTML 省略结束标签的元素(`<li>a`)被当成区域
  使夹在其间的 `<!-- #region -->` 不能折叠(`html-region-marker-around-implicitly-closed-elements.spec.ts`)→ 没有结束标签的元素不算
  (VSCode htmlFolding 只给有匹配结束标签的元素)。
- 第 304 轮:`electric-close-bracket-only-space-tab-indent.spec.ts`:键入右括号回缩把全角空格 / NBSP 当缩进(左括号行的算进缩进、本行
  光标前的被删掉)→ 缩进只认空格 / tab,本行缩进后的其它空白保留(VSCode getLeadingWhitespace)。`bracket-enter-space-before-cursor.spec.ts`:
  纯文本 / Shell / Markdown 左括号后隔着空白、光标后紧跟右括号回车不拆成三行 → @codemirror/commands 补丁 spaceBeforeCursorBrackets
 (VSCode OnEnterSupport 括号规则)。
- 第 305 轮:`bracket-enter-in-string-comment-not-exploded.spec.ts`(上一条的回归):字符串 / 注释 / 正则里的 `( |)` 回车也拆成三行 →
  补丁跳过这些记号里的括号(VSCode getEnterAction 经 IndentationContextProcessor 去掉);`bracket-enter-space-after-cursor.spec.ts`(既有):
  右括号前隔着空白(`f(  |  )`)不拆 → 同按 `^\s*\)` 拆开(editor-indentation `{|  }` 的旧断言随之改为拆成三行)。
- 第 306 轮(上一条修复不全):`bracket-enter-in-quoted-attribute-not-exploded.spec.ts`:HTML / XML / JSX 引号属性值、YAML 引号字符串、Java 文本块的
  节点名不含 string,里面的 `( | )` 回车仍拆成三行 → 补丁的字符串节点名补上这几类(Vue ScriptAttributeValue 是表达式除外)。
- 第 307 轮:`bracket-enter-in-yaml-cdata-inline-code-not-exploded.spec.ts`(修复不全):YAML 普通 / 块标量、XML CDATA、Markdown 行内代码、
  INI 带引号的值里 `( | )` 回车仍拆 → 补丁不再按节点名列举,经语言数据 continuoNonCodeAt 问项目的 isNonCodeAt(与转到括号 / 着色同一口径)
  + YAML 标量 + 旧式模式带引号的 `quote` 值,没挂时按节点名兜底;`bracket-enter-adjacent-in-string-not-exploded.spec.ts`(既有,上游):字符串 /
  注释里紧贴的 `"(|)"` 也拆 → 上游紧贴判断同样跳过非代码。

- INI 值里的括号是否在字符串里,按行首到该位置的引号配对判断(VSCode string.quoted.double / single.ini 行内任意位置配对,未闭合延续到行尾),不看值记号整段首尾:`k = "a" (|) "b"` 回车拆成三行,`k = "a=(|)"` 只换行。(边界审计第 308 轮,`bracket-enter-ini-quote-pairing.spec.ts`,补丁项目)

- INI 引号配对扫描跳过第 0 列起的节头 `[...]`(ini.tmLanguage `^(\[)(.*?)(\])`):`[it's] k = (|)` 回车仍拆成三行;只用于 INI / properties 模式,shell 等别的旧式模式的 `quote` 记号不按这套引号规则。(边界审计第 309 轮,`bracket-enter-ini-section-header-quote.spec.ts`,补丁项目)

- 语言包缺注释符 / 认错语言的几族照 VSCode 补:VB / VBScript `'`、Pug `//-`、CoffeeScript 块注释 `### ###`、diff / patch `#`;`.hbs` / `.handlebars` 认作 handlebars(模板注释 `{{!-- --}}`,不写输出到页面的 HTML 注释)、`.jsonld` 认作 json(`//`)、`.dtd` 认作 xml(`<!-- -->`,着色仍用 DTD / JSON-LD / HTML 语法)。(边界审计第 322 轮,`comment-tokens-missing-languages.spec.ts`)

- handlebars 的编辑配置(选中键入 `<` 包裹、引号闭合、右括号回缩的括号集合等)同 html,只注释符不同(第 322 轮把 .hbs 认作 handlebars 后丢了 html 的配置)。(边界审计第 323 轮,`handlebars-keeps-html-editing-config.spec.ts`)

- YAML / Dockerfile 回车按 increaseIndentPattern 多缩一级前,先去掉字符串 / 注释(YAML 标量、`#` 注释)里的括号(VSCode IndentationContextProcessor):`- (draft|`、`k: 'x: (abc|`、`# step: (todo|` 回车不多缩。(边界审计第 325 轮,`yaml-enter-increase-indent-ignores-brackets-in-strings-comments.spec.ts`)
