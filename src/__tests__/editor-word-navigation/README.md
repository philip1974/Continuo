# 按词移动 / 选择 / 删除(⌥← / ⌥→ / ⌥⌫ / ⌥⌦)与双击选词

VSCode 迁移用户在代码编辑器里按 ⌥→ 走过 `foo.bar` 时,CodeMirror 自带的「按字符类别组」移动会在 `foo|`、`foo.|` 各停一次
(单个标点也算一组);VSCode 只停 `foo|`、`foo.bar|`。按 VSCode 的词规则移植移动 / 选择 / 删除命令,键位不变。

| VSCode 命令 | mac | Windows / Linux | 规则 |
|---|---|---|---|
| `cursorWordLeft` / `cursorWordLeftSelect` | ⌥← / ⌥⇧← | Ctrl+← / Ctrl+Shift+← | 停在词首(WordStartFast) |
| `cursorWordEndRight` / `cursorWordEndRightSelect` | ⌥→ / ⌥⇧→ | Ctrl+→ / Ctrl+Shift+→ | 停在词尾(WordEnd) |
| `deleteWordLeft` | ⌥⌫(另有 ⌃⌥H) | Ctrl+Backspace | 删到词首(WordStart)+ 空白启发 |
| `deleteWordRight` | ⌥⌦ | Ctrl+Delete | 删到词尾(WordEnd)+ 空白启发 |

1. **词的划分**:VSCode 默认 `editor.wordSeparators`(`` `~!@#$%^&*()-=+[{]}\|;:'",.<>/? ``)是分隔符,空格 / tab 是空白,其余都是
   普通字符。连续的普通字符成一个词,连续的分隔符也成一个词。
2. **单个分隔符跳过**:只有一个分隔符、且其后(向左移动时为其前)紧跟普通字符的「词」不单独停 ——
   `foo.bar baz_qux(a)` ⌥→ 停 3 / 7 / 15 / 17 / 18,⌥← 从行尾停 16 / 8 / 4 / 0;`deep.object.property` ⌥← 停 `.|property`、
   `.|object`、行首。多光标时 ⌥← 不跳过(各光标停法一致,VSCode 同)。
3. **跨行**:按逻辑行走;在行首 ⌥← 到上一行行尾再找词,在行尾 ⌥→ 到下一行行首再找词。
4. **有选区时**:移动从光标端(head)出发并取消选区(不先收拢到选区一端);⌥⇧ 只移动光标端,锚点不动。
5. **按词删除**:有选区删选区;⌥⌫ 光标前有 ≥ 2 个连续空白只删空白,否则删到前一个词的词首(行首再按删到上一行行尾);⌥⌦
   光标后有空白只删空白,否则删到词尾,行尾删换行与下一行行首空白(到下一个词首)。文首 ⌥⌫ / 文末 ⌥⌦ 不动;只读不删。每次按词
   删除前后各断开撤销(单独一步撤销,VSCode pushUndoStop)。
6. **中日韩文字**:VSCode 默认不启用分词(`editor.wordSegmenterLocales` 为空),中日韩文字、全角标点、全角空格都是普通字符 ——
   `中文，测试　好 abc` ⌥→ 停在 `好` 后与行尾(CodeMirror 原来在全角标点 / 全角空格处也停)。
7. **范围**:代码编辑器、Markdown 源码模式、搜索编辑器、冲突比较,以及 Markdown 编辑模式里的代码块(Crepe 自带键表,以高优先级
   键表覆盖同一组键)。
8. **双击选词同一套分隔符**(第 275 轮 B 组;VSCode 双击走 `WordOperations.word(config.wordSeparators)`,此前沿用 CodeMirror 按
   语言包 `wordChars` 分组):双击普通词选中该词,双击连续分隔符选中这串分隔符(`a => b` 双击 `=` → `=>`),双击两词之间的空白
   选中这段空白 —— `.css` 双击 `background-color` 的 background → `background`、`.js` 双击 `$foo` 的 foo → `foo`、`a·b` →
   `a·b`、`中文，测试` → 整段(全角逗号不在默认分隔符里;VSCode Markdown 无 `wordSeparators` 覆盖,同默认)。**双击后拖动**:
   落在普通词内部扩到该词词尾(向后)/ 词首(向前),落在词外停在鼠标处,锚点在双击的词首 / 词尾(VSCode `WordSelectDrag`;
   CodeMirror 按组扩到空白组末尾)。⇧ 双击把主选区扩到该处的词、⌥ 双击添加该词为新选区。三击 / 单击不变。范围:代码编辑器、
   Markdown 源码模式、搜索编辑器(双击行为设为 selectWord 时)、冲突比较;Markdown 编辑模式(Milkdown 所见即所得 / 预览)不变。
9. **同一根因的兄弟入口**:VSCode 从空光标取词用 `getConfiguredWordAtPosition`(同一套分隔符)、全字匹配按 `isValidMatch`
   (同一套分隔符)—— ⌘D / ⇧⌘L 从空光标选中的词、⌘F 带入光标处单词、⌘D 会话与 ⌘F「全字匹配」的词边界都改为这套规则:`.js`
   `$foo` 上 ⌘D 选中 `foo`,再 ⌘D 加上下一个 `$foo` 里的 `foo`(`$` 是分隔符);`a·foo` 里的 `foo` 不算整词。光标处单词高亮
   (VSCode `wordHighlighter` 取词按语言 `wordPattern`)仍按 CodeMirror 的 `wordAt`。

刻意差异:

- 不移植 `deleteWordLeft` 的「自动闭合对一起删」(`(|)` 里 ⌥⌫ 只删左括号,同 CodeMirror 原行为)。
- 没有 `editor.wordSeparators` / `editor.wordSegmenterLocales` 设置(固定 VSCode 默认值)。
- 落点在原子区间(如折叠占位)内时挪到区间边缘(CodeMirror deleteBy 的做法;VSCode 按 model 走)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/codemirror-word-operations.ts` | 词的划分、四个移动 / 选择命令与两个删除命令(移植 VSCode `cursorWordOperations.ts`)、键表替换;双击选词 / 拖动(`doubleClickWordSelect`)、光标处单词(`wordAtPosition`)、全字匹配字符类(`isRegularWordChar`) |
| `src/panels/Editor/codemirror-basic-setup.ts` | CodeEditor 的 basicSetup 键表里按组命令换成按词命令,挂上双击选词 |
| `src/panels/Editor/codemirror-occurrence-commands.ts` / `codemirror-find.ts` / `literal-search.ts` | ⌘D / ⇧⌘L / ⌘F 带入取词、全字匹配词边界 |
| `src/panels/Editor/code-editor-theme.ts` | Markdown 代码块挂上高优先级的按词键表 |

## 规范

- `word-navigation.spec.ts`:真实 EditorView + 键表(jsdom 下为 Windows / Linux 的 Ctrl 键位):单个分隔符跳过、VSCode
  `wordOperations.test.ts` 的逐字期望(cursorWordLeft simple / #832 / #48046、cursorWordRight simple / #832、#74369 选择、
  deleteWordLeft / deleteWordRight #832、#3882 跨行)、有选区从光标端出发、中日韩、多光标、删除选区与单独撤销、只读、Markdown 代码块
- `word-select.spec.ts`:双击选词(css `-` / js `$` / `a·b` / 中文全角逗号 / 连续分隔符 / 空白)、双击拖动按 `WordSelectDrag`、
  三击不接手;⌘D / ⇧⌘L / ⌘F 带入的取词与全字匹配词边界
- `tests/e2e/editor-word-navigation.spec.ts`:真实 Electron + 真实键盘(mac ⌥ 键位):⌥⇧→ / ⌥← / ⌥→ 停法;真实鼠标双击
  `.css` `background-color`、`.js` `$foo`、`a·b`、`中文，测试` 的选中文字
- `home-first-non-whitespace.spec.ts`(边界审计第 306 轮):Home / ⇧Home / mac ⌘← 沿用 CodeMirror moveByLineBoundary 按 `\s`、只看前 100 字符认
  缩进 —— 只有空白的行从第 1 列跳到行尾、全角空格 / NBSP 当缩进、超过 100 列的缩进停在中间 → @codemirror/commands 补丁
  homeFirstNonWhitespace:只认空格 / tab、不限列数、整行空白时到第 1 列(VSCode moveToBeginningOfLine / strings.firstNonWhitespaceIndex)。

- 折叠块末行 `}` 有缩进(缩进藏在折叠占位里)时按词左移:从 `}` 后先停在 `}` 前(折叠终点),再按挪到折叠起点,不展开折叠(VSCode 按整行隐藏,末行缩进可见,⌥← 不进隐藏区域)。(边界审计第 320 轮,`word-left-folded-closing-line-keeps-fold.spec.ts`)
