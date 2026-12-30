# editor-indentation

行为契约:**代码编辑器(含 Markdown 源码模式)按文档自己的缩进工作** —— 打开文档时按设置、语言默认与内容推断缩进,回车自动缩进、
Tab / ⇧Tab、⌘] / ⌘[ 都按它;状态栏显示并可更改;命令面板可切换 / 检测 / 转换。此前写死 CodeMirror 默认 2 空格:4 空格 Python
回车只缩 2 格、tab 缩进 Python 回车插 6 个空格、Makefile 里 Tab 插空格 → 代码跑不起来。

对照 VSCode `src/vs/editor/common/model/indentationGuesser.ts`(guessIndentation)、`textModelDefaults.ts`(tabSize 4 / insertSpaces
true / detectIndentation true)、`extensions/make` / `extensions/go` 的 `configurationDefaults`(`editor.insertSpaces: false`)、
`extensions/yaml` 的 `configurationDefaults`(`editor.tabSize: 2`、`editor.insertSpaces: true`)、
`editor/contrib/indentation/browser/indentation.ts`(IndentUsingSpaces / IndentUsingTabs / DetectIndentation / IndentationToSpaces /
IndentationToTabs)、`workbench/browser/parts/editor/editorStatus.ts`(状态栏缩进项与 showIndentationPicker)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/indentation-guesser.ts` | guessIndentation 逐行移植(MIT 声明);只看前 10000 行 |
| `src/panels/Editor/editor-indentation.ts` | 设置 / 语言默认、按 tab 记的文档缩进 store、转换算法、设置变化重定 / 关闭清理(不 import CodeMirror) |
| `src/panels/Editor/CodeEditor.tsx` | 缩进 compartment(`indentUnit` + `EditorState.tabSize`),随文档缩进 reconfigure |
| `src/plugins/editor-encoding/indentation-actions.ts` | 5 个命令、状态栏缩进选择器的动作 / 宽度选择 |
| `src/plugins/editor-encoding/encoding-picks.ts`、`EncodingPickerModal.tsx`、`store.ts` | 复用编码 / 行尾选择器(popout 子窗里画在子窗) |
| `src/shell/StatusBar.tsx` | 状态栏缩进项 |
| `src/plugins/settings/core-setting-specs.ts`、`src/core-plugins/EditorTabPlugin.ts` | 设置 `editor.tabSize` / `editor.insertSpaces` / `editor.detectIndentation`(编辑器 › 缩进) |

## 关键行为

### 确定缩进(打开文档时一次,VSCode TextModel 创建时同)
- 默认值:`editor.tabSize`(默认 4,1..100;小数截断取整 2.5 → 2,同 VSCode modelService `clampedInt` 的 `r | 0`)、`editor.insertSpaces`(默认开);Makefile(Makefile / makefile / GNUmakefile /
  OCamlMakefile、`.mk` / `.mak`)与 Go(`.go`)的 insertSpaces 默认关;YAML(`.yaml` / `.yml`,含 compose.yml 一类)默认
  tabSize 2 + insertSpaces 开(`extensions/yaml` 的 `[yaml]` / `[dockercompose]`)。语言默认高于全局设置,同 VSCode。
- `editor.detectIndentation` 开(默认):按内容推断(VSCode 算法):有 tab 缩进的行多于纯空格缩进行 → 用 tab(宽度取默认值);
  反之用空格,宽度取相邻行缩进差出现最多的(候选 2,4,6,8,3,5,7;2 的次数 ≥ 4 的 2/3 时取 2;疑似对齐的续行不计);两者相等(含
  空文件 / 无缩进)→ 默认值。只看前 10000 行。关 → 直接用默认值。
- 之后编辑不重新推断;同一文档在多个编辑器组共享一份;关闭 / 改名后重开重新推断(不跨重启保存,VSCode 同)。

### 编辑
- 回车自动缩进、Tab / ⇧Tab、⌘] / ⌘[ 一级 = 缩进宽度个空格,或一个 tab;tab 宽度 = 缩进宽度。
- **回车的缩进 / 空白只认空格与 tab**(VSCode `strings.getLeadingWhitespace`,`cursorTypeEditOperations.ts` `_enter`;第 83 轮):
  行首的全角空格 / NBSP / U+FEFF 是内容 —— `　　中文段落` 行尾回车新行不补 ASCII 空格,只有全角空格的行上回车、光标前后的全角
  空格不被删。CodeMirror insertNewlineAndIndent 按 `\s`,构建期修补(`scripts/vite-codemirror-commands.ts`);语言给不出缩进时
  左括号后回车(`bracketEnterIndent`)与 YAML / Dockerfile 的 increaseIndentPattern 同口径,多缩的一级对齐到下一个缩进位(本行缩进 3 格、缩进宽度 4 → 新行 4 格,不是 7 格)。
  规范 `enter-whitespace.spec.ts`(codemirror-patched project)。
  行中间回车,光标后的空格 / tab 留在新行(VSCode `_enter`;CodeMirror 原样会吞掉);光标在行首缩进里、或紧跟在左括号后且空白后就是右括号(`{|  }`)时照旧并进换行(边界审计第 100 / 104 轮;后者第 305 轮起按 VSCode 括号规则拆成三行,见 editor-language-config)。
- 4 空格 Python 行尾冒号回车 → 新行缩进 4 格;tab 缩进 Python 回车 → 插 tab(不混空格);Makefile 规则下 Tab → 插 tab。
- **⌘] / ⌘[ 与 Tab / ⇧Tab 按 VSCode ShiftCommand**(`src/vs/editor/common/commands/shiftCommand.ts`,useTabStops 默认开;
  移植在 `src/panels/Editor/codemirror-shift-command.ts`):
  - 对齐 tab stop:缩进 = 内容起点所在列的下一个 / 上一个 tab stop(缩进 4:3 空格 ⌘] → 4、6 空格 ⌘[ → 4、`\t  x` ⌘[ → 4 空格;
    tab 缩进文档 `\t x` ⌘] → 两个 tab)。此前每行固定加 / 减一级(3 → 7、6 → 2)。
  - 多行选区里的**空行不加缩进**(`a⏎⏎b` 全选 ⌘] → `    a⏎⏎    b`);光标 / 选区只在一行时空行照样缩进。只含空白的行照样缩进。
  - 空光标在只含空白的行上:光标落到新缩进末尾。有选区时起点原在缩进里 → 起点列不动(全选后仍选中整篇)。
  - 块注释续行(` * ` / ` */` / ` *` 行尾开头、该 `*` 落在上一行已开始的块注释里(语法树)、语言块注释为 `/*`)多出的一个空格
    当内容,整块缩进后星号仍对齐 —— VSCode 按上一行的 onEnterRules 判断,这里只认块注释续行(VSCode 内置语言在 `/**` / ` * `
    后都追加一个空格);其余错位行对齐到 tab stop:不在块注释里的 `const t = a⏎   * b;`、`   *p;` ⌘] → 4 空格(此前 5)。
    旧式语法模式(StreamLanguage:Kotlin / C# / Swift / Scala / Dart / Groovy …)同样认:其注释记号名是小写 `comment`、多行块注释
    按行各出一个记号(起点在本行的 `*`),行首 `*` 落在注释记号里、且上一行行尾仍在未闭合的注释记号里(不以 `*/` 结尾)即续行 ——
    SAS 行首 `*` 注释语句(legacy sas 把行首 `*` 起头的整行标 `comment`)不算:`run;⏎   * a star comment;` ⌘] → 4 空格(此前 5)。
    局限:连续几行 SAS `*` 注释语句时,后一行的上一行行尾也在注释记号里,仍按续行处理(StreamLanguage 不暴露块注释状态)。
  - 缩进只认**空格与 tab**(VSCode `strings.firstNonWhitespaceIndex`):行首的全角空格 / NBSP / U+FEFF 是内容 ——
    `　中文` ⌘] / Tab → `    　中文`,⌘[ / ⇧Tab 不动。此前按 JS `\s` 把它们当缩进删掉(改掉用户文字)。

### 状态栏
- 活动文本 tab:用空格「Spaces: 4 / 空格：4 / 공백: 4」,用 tab「Tab Size: 4 / 制表符长度：4 / 탭 크기: 4」(zh 按本仓库
  排版规范用全角冒号,VSCode 中文版为半角),位于编码项之前;
  Markdown 编辑 / 预览(Milkdown)不显示;图片 tab 不显示。
- 点击 → 选择器(占位「选择操作」):使用空格缩进 / 使用制表符缩进 / 从内容中检测缩进方式 / 将缩进转换为空格 / 将缩进转换为制表符。
  - 使用空格 / 制表符缩进 → 选宽度 1..8(初始选中当前;标注已配置 / 默认 / 当前制表符大小),对当前文档生效。
  - 检测:按当前内容推断(不看 detectIndentation 设置)。
  - 转换:整篇行首缩进转换(转空格 = 每个 tab 换成宽度个空格;转 tab = 每宽度个空格换成 tab,余下的空格保留),**一次撤销撤回**;
    之后文档改用空格 / tab,宽度不变。同一文件拆在多个编辑器组:转换记在发起的活动组(同更改行尾 / 磁盘重载 `reloadUndoGroupOf`),
    在该组 ⌘Z 撤回(第二百六十一轮 B 组:此前记进最近登记视图的组,发起组 ⌘Z 撤不回;e2e `editor-indentation.spec.ts`)。
  - 选定宽度 / 检测 / 转换后下一帧把焦点交回该 tab 的编辑器(VSCode `showIndentationPicker` 每项 run 先
    `activeTextEditorControl.focus()`;此前焦点停在状态栏按钮,第一百七十四轮 B 组);聚焦状态栏所显示的编辑器组里的编辑器(发起时记下,
    活动组在 popout 子窗时不跳过去,第一百七十五轮)。取消:第一步取消 / 命令面板直接打开的宽度选择取消 → 焦点还给打开前的元素;由第一步
   「使用空格 / Tab 缩进」进入的宽度选择取消 → 交回编辑器(VSCode 选动作时先 focus 编辑器再开宽度选择,此前回到状态栏按钮,第一百七十五轮)。

### 命令(命令面板,无默认键;id / 英文标题同 VSCode)
`editor.action.indentUsingSpaces`「Indent Using Spaces」、`editor.action.indentUsingTabs`「Indent Using Tabs」、
`editor.action.detectIndentation`「Detect Indentation from Content」、`editor.action.indentationToSpaces`「Convert Indentation to
Spaces」、`editor.action.indentationToTabs`「Convert Indentation to Tabs」;作用于触发窗口编辑器组的活动 tab。
Markdown 预览模式(只读,不是文本编辑器)与图片 tab → 五个命令与缩进选择器都不执行(VSCode 这些是文本编辑器命令,转换的
precondition 含 `EditorContextKeys.writable`;第二百六十轮 B 组:此前预览里转换缩进直接改写文档、变脏且无法撤销)。搜索编辑器
(结果区只读,tab 内容含 `# Query` 头部)同样不执行(第二百六十一轮 B 组)。

### Markdown 编辑模式代码块(第 266 轮 B 组)
- Crepe 自建的代码块 CodeMirror 同样按缩进工作(此前 CodeMirror 默认:indentUnit 2 空格、tab 宽 4 —— `insertSpaces=false`、
  `tabSize=8` 时 Enter 再 Tab 插 4 个空格):该文档已确定缩进(源码模式打开过 / 缩进命令改过)→ 用它,同源码模式;未确定 →
  `editor.tabSize` / `editor.insertSpaces` 设置值(不按内容推断:编辑模式不确定文档缩进,状态栏缩进项同样不显示)。变化时所有已挂载的
  代码块即时重配(`src/panels/Editor/milkdown-code-block-options.ts`;规范 `editor-cursor-options/markdown-code-block-options.spec.ts`,
  e2e `tests/e2e/markdown-code-block-editor-options.spec.ts`)。代码块里 Tab 仍是 Crepe 键表的 indentMore(整行缩进一级),不改。

### 设置变化
- 三个设置任一变化 → 创建选项(语言默认覆盖、夹取之后的 tabSize / insertSpaces / detectIndentation)因此变了的已打开文档按新设置
  重新确定(含在选择器里选过的;VSCode ModelService 同),编辑器即时生效;创建选项没变的文档不动(VSCode `_setModelOptionsForModel`
  「Same indent opts」:YAML / Go 等语言默认锁定的、把默认值显式写入、夹取后同值。此前一律重定,手选的缩进被冲掉)。

## 与 VSCode 的差异 / 范围外
- 缩进宽度与 tab 显示宽度不分开(无 `editor.indentSize`、无「更改制表符显示大小」);选择器不列「删除尾随空格」、无分组标题。
- 语言级设置(`"[python]": {...}`)不支持,只内置 Makefile / Go / YAML 的默认(VSCode 内置扩展里改缩进的 configurationDefaults
  只有这几个,另有 prompt-basics 的 `.prompt.md` 等 —— Continuo 按 Markdown 处理,不单列)。YAML 只认 Continuo 着色认得的
  `.yaml` / `.yml`;VSCode 另认的 `.eyaml` / `.cff` / `.winget` 等与首行 `#cloud-config` 不计。
- `.editorconfig` 不读(VSCode 本身也需要扩展)。
- Tab 键无选区 / 单行部分选区时也整行缩进(走上面的 ShiftCommand,对齐 tab stop),不是 VSCode 的「光标处插到下一个 tab stop /
  替换选区」;多行选区与 VSCode 相同。
- `enter-in-string-keeps-space-before-bracket.spec.ts`(边界审计第 307 轮,既有):字符串里 `"(|  )"` 回车,trailingSpace 补丁的括号例外把
  右括号前的空格并进换行吞掉 → 例外只在括号不在字符串 / 注释里时成立(同 continuoNonCodeAt)。

- ⌘] / ⌘[(Tab / ⇧Tab 同)时,落在旧缩进中间的位置(空光标、选区任一端)不跳走:新旧缩进公共长度内原地不动,超出新缩进长度的停在新缩进末尾(VSCode IntervalTree nodeAcceptEdit commonLength)。`  |  foo` ⌘] 光标仍在第 2 列;`    foo⏎    bar` 从第 1 行第 2 列选到末尾 ⌘],起点仍在第 2 列。(边界审计第 308 轮,`shift-keeps-position-inside-indentation.spec.ts`)

- 行首空白里退格删到上一个 tab stop(VSCode DeleteOperations.getDeleteLeftRange,useTabStops):按可视列删到 prevIndentTabStop(col, indentSize),再就近换回字符位置,与空白由空格还是 tab 组成、缩进多深无关。` \t|x`(tab 宽 4)→ `|x`;204 个空格后退格删到 200 个。(边界审计第 310 轮,`backspace-indentation-tab-stop.spec.ts`,补丁项目)

- 「将缩进转换为空格 / 制表符」时落在旧缩进中间的光标 / 选区端点不拉回行首:公共长度内原地不动、超出的停在新缩进末尾(VSCode trackSelection,同 ⌘] / ⌘[ 共用 mapThroughIndentReplacements)。(边界审计第 318 轮,`convert-indentation-keeps-cursor-inside-indentation.spec.tsx`)

- 回车时「光标前只有空白 → 并进换行」按行内偏移判断,与这一行在文档里的位置无关(上游 insertNewlineAndIndent 用文档绝对位置截行,非首行截进光标后的文字,`x⏎  |abc` 回车留下尾随空白)。(边界审计第 324 轮,`enter-in-indentation-independent-of-line-position.spec.ts`)

- 没有解析器的文档(纯文本等)首行行首回车不丢本行缩进,同其它行(getIndentation 对空语法树的位置 0 判成覆盖、给 0 列;IndentContext.simulatedBreak 对位置 0 报 null)。(边界审计第 325 轮,`enter-at-document-start-keeps-indentation.spec.ts`)

- 光标在行首缩进里(其后还有文字)回车:新行光标不越过原来的列(VSCode _enter 的 offset = min(原列 − 新缩进长度, 0));光标前空白多深都并进换行(上游只看前 100 列,更深的缩进里回车原行留下尾随空白)。(边界审计第 327 轮,`enter-in-leading-whitespace-keeps-cursor-column.spec.ts`、`enter-in-deep-indentation-clears-whitespace-before-cursor.spec.ts`)

- 行首缩进里回车保留的是原来的可视列(tab 展开;新缩进用 tab 时停在可视列不小于它的第一个 tab 后,即 ceil(列 / tabSize)),非空选区在缩进里时按选区终点(VSCode _enter visibleColumnFromColumn)。(边界审计第 328 轮,`enter-in-leading-whitespace-keeps-visible-column.spec.ts`)
