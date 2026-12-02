# 按词移动 / 选择 / 删除(⌥← / ⌥→ / ⌥⌫ / ⌥⌦)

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

刻意差异:

- 不移植 `deleteWordLeft` 的「自动闭合对一起删」(`(|)` 里 ⌥⌫ 只删左括号,同 CodeMirror 原行为)。
- 没有 `editor.wordSeparators` / `editor.wordSegmenterLocales` 设置(固定 VSCode 默认值)。
- 落点在原子区间(如折叠占位)内时挪到区间边缘(CodeMirror deleteBy 的做法;VSCode 按 model 走)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/codemirror-word-operations.ts` | 词的划分、四个移动 / 选择命令与两个删除命令(移植 VSCode `cursorWordOperations.ts`)、键表替换 |
| `src/panels/Editor/codemirror-basic-setup.ts` | CodeEditor 的 basicSetup 键表里按组命令换成按词命令 |
| `src/panels/Editor/code-editor-theme.ts` | Markdown 代码块挂上高优先级的按词键表 |

## 规范

- `word-navigation.spec.ts`:真实 EditorView + 键表(jsdom 下为 Windows / Linux 的 Ctrl 键位):单个分隔符跳过、VSCode
  `wordOperations.test.ts` 的逐字期望(cursorWordLeft simple / #832 / #48046、cursorWordRight simple / #832、#74369 选择、
  deleteWordLeft / deleteWordRight #832、#3882 跨行)、有选区从光标端出发、中日韩、多光标、删除选区与单独撤销、只读、Markdown 代码块
- `tests/e2e/editor-word-navigation.spec.ts`:真实 Electron + 真实键盘(mac ⌥ 键位):⌥⇧→ / ⌥← / ⌥→ 停法
