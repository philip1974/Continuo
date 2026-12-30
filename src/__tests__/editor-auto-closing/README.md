# editor-auto-closing(退格成对删除 / 有选区时包裹 / 光标后字符决定是否闭合)

对齐 VSCode 三个默认:`editor.autoClosingDelete: auto`、`editor.autoSurround: languageDefined`、`editor.autoClosingBrackets:
languageDefined`(autoCloseBefore)。代码编辑器与 Markdown 源码模式(CodeMirror)都适用。

参考:
- `src/vs/editor/common/cursor/cursorDeleteOperations.ts` `isAutoClosingPairDelete`:光标须落在 `autoClosedCharacters`(编辑器
  自动补上的右括号 / 引号)起点才成对删除;任一光标不满足 → 全部按普通退格。
- `src/vs/editor/common/cursor/cursorTypeEditOperations.ts` `SurroundSelectionOperation`:所有选区非空、不全是空格 / tab、不是在单个
  引号上输入引号 → 按 `surroundingPairs` 包裹;各语言 `extensions/*/language-configuration.json` 的 `surroundingPairs`(未写 =
  `autoClosingPairs`)。
- `src/vs/editor/common/languages/supports/characterPair.ts`:autoCloseBefore 默认(括号用)`'"` + `` ` `` + `;:.,=}])>` + 空白;
  JS / TS `;:.,=}])>` + `` ` `` + 空白;LaTeX `;:.,={}])>\` + `` ` `` + 空白 + `$`。

## 现象(第一百一十八轮审计 B 组)

1. `foo(|)`(文件里本来就有)退格 → `foo`;`""`、Markdown `[](x)`、Python 同。应只删左边那个。
2. Markdown 选中文字输入 `*` `_` `` ` `` 替换了选区;`"` `'` 被自动闭合、`<` 不闭合;JS / TS 选中输入 `<` 替换选区。
3. 光标后是 `,` `.` `=` 时输入左括号不补右括号(CodeMirror 默认 `before` 是 `)]}:;>`)。

## 根因

- `@codemirror/autocomplete` 的 `deleteBracketPair`(basicSetup 的 `closeBracketsKeymap`)只看光标两侧是否成对,不看是否自动补上。
- closeBrackets 一张表同时决定自动闭合与包裹;Markdown 没有覆盖,落到 CodeMirror 缺省 `( [ { ' "`。
- closeBrackets 的 `before` 未按 VSCode 给。

## 修复

- `scripts/vite-codemirror-close-brackets.ts`(沿用 closeBrackets 多光标补丁的构建期 transform + 锚点守护):`deleteBracketPair` 加
  上「光标后的字符在 bracketState 记录里」(上游 `closedBracketAt`)。
- `src/panels/Editor/codemirror-auto-closing.ts`(basicSetup 常驻):
  - closeBrackets 配置并入 `before`(当前文件语言的 autoCloseBefore;语言包 / 语言配置给的括号表照旧);
  - 输入处理器先于 closeBrackets:选区全非空且字符在当前语言 surroundingPairs 里 → 包裹(选区留在原文字上且固定正向 —— 反向选区包裹后也归正,同 VSCode;一步撤销、多光标
    各自包;输入法组字中不处理);不包裹而 closeBrackets 会包的(空白选区、单个引号上输入引号、字符不在表里、多光标部分为空)
    → 按普通输入替换。
  - 反斜杠后键入引号、光标后正是同一个引号 → 按普通输入,不越过自动补上的右引号(`'it\'s` 键完右引号还在;VSCode
    `isAutoClosingOvertype`「Do not over-type quotes after a backslash」;括号照旧越过)。
- `vscode-language-config.ts`:Markdown 的 closeBrackets = `( [ { <`;各语言 surroundingPairs 表与 JS / TS / LaTeX 的 autoCloseBefore。

## 行为(`auto-closing.spec.ts`,真实 `codeEditorBasicSetup` + 语言)

### 退格
- 文件里本来就有的 `foo(|)` / `x = "|"` / Markdown `see [|](x)` / Python `f(|)` → 只删左边。
- 刚输入 `(` / `"` 自动补上 → 退格成对删。
- 多光标:都是自动补上的 → 各自成对删;有一处不是 → 全部只删左边。
- 自动补上后光标移到别的行再回来 → 只删左边。
- ⇧⌫、mac ⌃H / ⌃⌫ 与 ⌫ 同一处理(VSCode `deleteLeft`:primary ⌫,secondary ⇧⌫,mac 另有 ⌃H / ⌃⌫;`coreCommands.ts`):
  自动补上的 `(|)` / `"|"` 成对删,文件里本来就有的只删左边,无括号删左边一个字符;Markdown 代码块同(第 333 轮审计 B 组:此前
  ⇧⌫ / ⌃H 是 deleteCharBackward、mac ⌃⌫ 无绑定走浏览器原生,都得 `)`)。`src/panels/Editor/codemirror-core-editing-keys.ts`
  以 Prec.high 挂在 codeEditorBasicSetup 与 markdownCodeBlockTheme。

### 包裹
- Markdown:选中输入 `*` `_` `` ` `` `~` `$` `"` `'` `<` `(` → 两侧包上,选区仍是原文字(可连续包多层)。
- JS / TS:`<` 包裹,`` ` `` 照旧。
- 多光标各自包裹,⌘Z 一步撤回。
- 选区全是空白 / 在单个 `"` 上输入 `'` / Rust 选中输入 `'`(表里没有)→ 替换选区。
- 纯文本(`.txt`、未知扩展名、无扩展名 —— VSCode 都是 plaintext):只自动闭合 `( [ {`,引号不闭合(写文章的引号 / 撇号 `it's`
  不被补成一对);包裹表 `{} [] () <> "" '' ` `` `(VSCode `languageConfigurationRegistry` 给 plaintext 登记的配置)。含超长行(不挂语法解析)时同样。
- 多光标有的有选区、有的为空(`«abc» x|`)输入 `(` `[` `"`(JS)/ `[` `(`(Markdown)→ 既不包裹也不闭合,按普通输入
  `(| x(|`(VSCode `getAutoClosingPair` 任一选区非空即不闭合、`_isSurroundSelectionType` 任一选区为空即不包裹;第一百一十九轮
  审计 A 组);不登记为自动补上(退格不成对删)、一步撤销。

### 自动闭合
- Markdown:`"` `'` 不自动闭合,`<` 自动闭合。
- JS:`f(|, b)` 输入 `(`、`a|.b` 输入 `[`、`x|= 1` 输入 `(` → 补右括号;`|abc` 输入 `(` 不补。
- `foo|"x"` 输入 `(`:JS 不补(其 autoCloseBefore 无引号),Python 补(默认集合含引号)。
- JS / TS 单词后键入反引号(标签模板 html`…` / String.raw`…`)也补右边(上游对所有引号都要求前一个字符不是单词字符;
  VSCode 只对 `'` `"` 这样要求)—— 构建期补丁 `backtickAfterWord`。字符串(含其中的转义序列之后)/ 注释 / JSX 属性值里照旧不补,模板插值 `${…}` 里是代码照常补(VSCode 反引号 `notIn` string、comment:
  给注释里的单词补右反引号不多出一个)。
- Python 三引号:第三个引号照旧补成一组;手敲收尾的三个引号逐个越过自动补上的那组(上游一次越过整组,手敲三个成了 5 个;
  VSCode `autoClosingOvertype` 每次越过一个)—— 构建期补丁 `tripleOvertype`(`scripts/vite-codemirror-close-brackets.ts`)。
  越过整组的第一个时,后两个记成「三引号余下的」:可继续越过,但不算自动补上的一对 —— 越过一部分后退格(连退几格)每次只删
  光标前那个;光标后是用户原有的引号不记。普通引号的成对删除不变(`x = |"abc"` 键入引号再退格回到原文)。

### Markdown 编辑模式代码块
- 第 334 轮审计 B 组:代码块此前只有 Crepe basicSetup 原生 closeBrackets(`x|.y` 键入 `(` 不补、选中键入 `<` 替换选区、包裹
  `(abc)` 后 → 键入 `)` 被越过)。现 `markdownCodeBlockTheme` 挂 `codeBlockAutoClosing`(= `autoClosing` + 按代码块语言取
  autoCloseBefore / 自动闭合表 / surroundingPairs,语言按 Crepe 懒加载的 language-data 条目对到 VSCode 语言 id):JS / TS 代码块
  `x|.y` 键入 `(` → `x(|).y`、选中 `abc` 键入 `<` → `<«abc»>`、键入 `(` 包裹后 → 再键入 `)` → `(abc))`(同 .js / .ts);Rust 代码块
  不补 `'`(同 .rs);⇧⌫ 仍成对删除自动补上的括号。

e2e:`e2e/editor-auto-closing.spec.ts`(真实按键:退格、mac ⇧⌫ / ⌃H / ⌃⌫ 成对删、Markdown 包裹 / 不闭合引号、多光标部分有选区时按普通输入、光标后是逗号时闭合、Markdown 代码块三条与 .js 一致)。

## 与 VSCode 的差异

- 自动补上的记录沿用 closeBrackets 补丁的「按光标所在行保留」:光标在同一行内移出括号再移回,仍算自动补上(VSCode 光标离开
  左右括号之间即失效);换行(Enter 把右括号挤到下一行)后两边都失效。
- autoCloseBefore / surroundingPairs 按整篇文件的语言取(VSCode 按光标处的嵌入语言;如 Markdown 源码模式代码块里的 JS 用 Markdown
  的表;Markdown 编辑模式每个代码块是独立编辑器,按代码块语言)。
- `notIn`:引号按各语言 language-configuration.json 的表(`vscode-language-config.ts` QUOTE_NOT_IN;如 JS `"` 只在字符串里不闭合,`'` / 反引号
  在字符串与注释里都不闭合;html / yaml / dockerfile 无限制),是否在字符串 / 注释里按语法树节点名判断(SQL 双引号标识符等节点名不含
  string 的不算)。没有表的语言(.vue 等)不限制。Markdown `<>` 的 notIn string 不移植。紧贴已闭合的字符串 / 块注释之后算在里面
  (VSCode 先看光标前一个字符的 token;`f("a"|)` 键入 `'` 只得一个),光标前正是同一个引号(三引号)除外。XML / JSX 的属性值算字符串;
  Python f-string 的 `{}`、Ruby 的 `#{}` 里是代码。html / yaml / dockerfile 的引号无 notIn,但光标后是引号时不闭合(第 104 轮复审)。
  第 105 轮复审:字符串 / 注释中间连打两个引号不变成三个(只有光标前的引号是字符串定界符才交给 closeBrackets);`#{}` 只对 Ruby 的
  双引号 / 反引号串算代码;f-string 格式说明里的引号是填充字符;没到行尾就结束的注释一律算已闭合(Julia `=#`);shell `"$a"` 结尾引号
  是单独 token,也算闭合。第 106 轮复审:Ruby 的 `#{}` 判断按「不插值的形态」排除(单引号、`%q` / `%w` / `%i` / `%s`),第二个插值、`%Q(`、
  heredoc 里照常算代码;光标前是属于字符串 token 的引号一律算在字符串里(shell `"$(ls)"` 之后)。
  第 107 轮复审:Swift 的 `\(…)` 插值同样算代码;转义的(`\#{`、`\\(`)与 Swift raw 串 `#"…"#` 不是插值。
  已知偏差:Ruby 多行的不插值字面量(单引号、`%w(`、`<<~'ID'`)续行里的 `#{` 被当成代码 —— 流式 token 不跨行、分不出上一行的串
  是否已闭合,回溯会把 `when 'a'⏎  "b #{|}"` 误判(第 108 轮复审撤回了回溯)。同类:Swift raw 串只认单行的第一段(`#"a \(x) b \(|)"#`
  的第二个 `\(`、多行 raw 串的续行仍被当成插值)。Dart / R / Swift / Groovy / Objective-C 也挂各自的表。
- 包裹不登记为「自动补上」(VSCode 同),但 CodeMirror 自己包裹括号时会登记 —— 现统一由本处理器包裹,行为同 VSCode。

- Python:反引号自动闭合(VSCode python `autoClosingPairs` 有 `` ` ``;`@codemirror/lang-python` 的表没有),三引号与字符串前缀照旧。边界审计第 100 轮。
- 引号的自动闭合(边界审计第 100 轮):光标后须是 autoCloseBefore 里的字符 / 空白 / 行尾(`|(x)` 键入 `"` 只得一个);字符串里不闭合
  (`"I said |"` 键入 `'` 只得一个),注释里按语言的表(JS 不闭合 `'` 与反引号;Java / shell / Python 的反引号等照常);模板字符串的 `${}`、
  Python f-string 的 `{}` 里、已闭合的字符串 / 块注释之后照常;行注释 / 没写完的字符串后面还有别的行同样生效(第 103 轮复审)。光标后正是
  同一个引号(越过、三引号)交给 closeBrackets。
- `quote-overtype-before-node-start.spec.ts`(边界审计第 303 轮):对象方法简写 `{ a("|") }` 里光标后正是自动补上的右引号,上游 handleSame
  先看语法树「这里能开新字符串」又补一对(`a("")|"")`)→ 补丁 overtypeBeforeNodeStart:自动补上的(closedBracketAt / 三引号余下的)先越过
  (VSCode _isAutoClosingOvertype 不看 token)。

- 光标后是文件里原有的同一引号(某个字符串的开头,不是自动补上的)时键入该引号只得一个,不再补成一对(VSCode:引号不在 autoCloseBefore 里,`_isBeforeClosingBrace` 也因它同时是开引号而不成立;也不越过);多光标里有一个这样的光标就全部按普通输入(构建期补丁 overtypeBeforeNodeStart)。`x = |"abc"` 键入 `"` → `x = "|"abc"`,退格回到原文。(边界审计第 336 轮,`quote-before-existing-string-start.spec.ts`)

- 光标后是原有字符串的开引号时,只在该引号不在引号用的 autoCloseBefore 里才按普通输入;JS / TS 的反引号在其中(VSCode 照旧闭合),`` x = |`abc` `` 键入反引号仍补一对(第 336 轮修法把它也拦掉了)。(边界审计第 337 轮,`backtick-before-existing-template.spec.ts`)
