# 光标处单词的其它出现处(editor.occurrencesHighlight)

第五十三轮审计 2:光标停在词内(无选区)时不高亮该词的其它出现处。VSCode `editor.occurrencesHighlight` 默认 `singleFile`;
没有语言服务时 `wordHighlighter` 由 `TextualDocumentHighlightProvider` 兜底:取光标处单词(`getWordAtPosition`,光标紧挨词尾
也算),`findMatches(word, …, isRegex=false, matchCase=true, USUAL_WORD_SEPARATORS)` —— 区分大小写、全词匹配,结果含光标处那一个;
多行选区 / 选区超出单词不高亮。

1. **默认开**:光标在词上(含紧挨词尾)、无选区 → 该词在可见范围内的每个出现处(含光标处,`cm-selectionMatch-main`)高亮;
   区分大小写、按单词边界(`food` / `Foo` / `foo_bar` 不算 `foo`)。光标不在词上 → 不高亮。多光标不高亮。
2. 实现为 `selectionMatchHighlight({ highlightWordAroundCursor: true })`(`codemirror-selection-match.ts`,移植自 CodeMirror
   `highlightSelectionMatches`):与 `codeEditorBasicSetup` 里的「有选区时高亮相同文本」是同一个插件(basicSetup 的 CodeMirror 原版
   换成它,配置按「或」合并);颜色同 `.cm-selectionMatch`(`--md-primary` 14%,token)。只扫可见范围,可见范围内超过 100 处不高亮
   (CodeMirror 默认 maxMatches),大文件不随行数变慢。
   **按原文匹配**(第 133 轮;VSCode `SelectionHighlighter` / `TextualDocumentHighlightProvider` 都经 `model.findMatches`):候选
   改用与 ⌘F 相同的转义 `u` 正则(`literal-search`,区分大小写),不再用 NFKD 比较的 SearchCursor —— `e café cafe` 选中 `e` 不高亮
   `é`,光标在 `cafe` 不高亮 `café`。Markdown 代码块(Crepe 自带 basicSetup,去不掉其高亮)关掉 CodeMirror 那份(`maxMatches: 0`)
   换上同一个;搜索编辑器的结果视图经 `codeEditorBasicSetup` 同样生效。
3. Markdown 源码模式同样生效(VSCode 文本兜底对所有语言)。冲突比较两侧、搜索编辑器结果区(第 266 轮 A1,VSCode SearchEditor
   的结果编辑器带 WordHighlighterContribution;`search-editor/view.spec.tsx`)同样挂上光标处单词高亮,随设置即时生效。
4. **设置 `editor.occurrencesHighlight`**(编辑器 → 外观,下拉 `off` / `singleFile`,默认 `singleFile`;VSCode 另有实验性的
   `multiFile` 跨文件高亮,不提供)。`off` 只关光标处单词高亮,有选区时的相同文本高亮照旧(那是 VSCode 的另一项
   `editor.selectionHighlight`)。改设置即时生效。

**与查找高亮重叠**(第 136 轮 A2,第 137 轮 A1 改):照 VSCode `SelectionHighlighter._createState`,查找面板开着且查找词与选区
文本相同(按查找的大小写选项比较;正则查找不算;第 138 轮 A1:VSCode 的「大小写 / 全词选项一致」在默认
`editor.selectedTextMatchMode = findOptions` 下恒成立 —— `MultiCursorSession.create` 的大小写 / 全词取自查找框开关 —— 所以全词查找
同样不画)时不画选区相同文本高亮,只剩查找高亮(Markdown 代码块不叠两层底色,高对比
不叠两层轮廓);查找词与选区不同(查 `foobar` 选 `foo`、查 `oba` 选 `bar`)时两种高亮各画各的,查找匹配里的选区高亮照样有底色 /
点线(不靠 CSS 一律藏掉)。光标处单词高亮(VSCode `wordHighlighter`)不看查找状态。选区高亮插件 `Prec.lowest`、查找高亮 `Prec.low`
(同 CodeMirror 原 `searchHighlighter`):选区高亮总在外层,不落进 CodeMirror 默认主题 `.cm-searchMatch .cm-selectionMatch` 去底色
规则(Markdown 代码块的 basicSetup 带着它),与扩展排列顺序无关。刻意差异:选区高亮本身总区分大小写、不限整词(同 CodeMirror;VSCode
findOptions 下按查找框开关匹配);VSCode 焦点在查找框时选区高亮跟随查找词(`isFindWidgetSearch`)不照搬。

**失焦清除**(第 310 轮 B2,第 311 轮 A1 改;VSCode `wordHighlighter`:焦点离开编辑器部件 `onDidBlurEditorWidget` 且
`getFocusedCodeEditor()` 为空 → `_stopAll` 清掉所有编辑器;另一个编辑器正文获焦 `onDidFocusEditorText` → `_run` 先 `_stopAll`
清掉其它编辑器):光标处单词高亮只在**拥有焦点的编辑器部件**(`.cm-editor`,含本编辑器的查找框等部件)里显示 —— 焦点移到
另一个代码编辑器时原编辑器清除,焦点离开所有编辑器(含先到查找框 / 另一个编辑器再离开)时全部清除,焦点回到该编辑器时重算。
实现:各编辑器在自己的 `view.dom` 上听 `focusin` / `focusout`(popout 子窗随 DOM 一起走),焦点落定后看所属文档的焦点元素
是否在本部件内。新建编辑器时按当时的焦点元素初始化(第 312 轮 A1):新开 / 会话恢复时焦点不在其中的编辑器(资源管理器单击
预览、焦点留在树;非活动组)不画光标处单词高亮,获焦后照常出现(VSCode 新开的非焦点编辑器同样不高亮)。
**获焦重画不挪光标**(第 328 轮,f861cad5 引入):获焦后画出高亮时光标所在文本节点被移进高亮 span,浏览器把 DOM 光标落到行首;
CodeMirror 获焦 200ms 内把「选区在内容开头」当作浏览器获焦复位而不记、缓存的旧选区仍指向被移动的节点而不重写,随后读成用户把光标
移到开头(无标题 `note` 另存为 / 程序聚焦后接着输入成 `!note`)。重画时编辑区有焦点、重画前 DOM 光标在状态光标处而重画后不在 →
放回状态光标处(VSCode 另存为后光标保持原处);失焦重画不动 DOM 选区(往可编辑区设选区会抢回焦点)。选区相同文本高亮(VSCode `SelectionHighlighter`)不看焦点,失焦保留。刻意差异:切到别的应用窗口(焦点元素
不变)不清除;同一文件的拆分视图里非焦点那一侧直接清除(VSCode 会在同模型的其它视图里显示焦点编辑器光标处的词)。

**改设置即时生效**(第五十四轮审计 A2):高亮插件(同 CodeMirror `highlightSelectionMatches`)只在选区 / 文档 / 视口变化时重算,单换配置不重算;
重配置的同一次 dispatch 带上原选区触发重算(选区不变,光标 / 滚动不动)。关掉后已有高亮立即消失,打开后立即出现。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/codemirror-editor-guides.ts` | `wordOccurrencesHighlight`、`editorGuides(opts)` |
| `src/panels/Editor/codemirror-selection-match.ts` | `selectionMatchHighlight`(按原文匹配的选区 / 单词高亮)、basicSetup 里原版的识别与替换 |
| `src/panels/Editor/CodeEditor.tsx` | 挂载与热切 |
| `src/plugins/settings/core-setting-specs.ts` / `src/core-plugins/EditorTabPlugin.ts` | `EDITOR_OCCURRENCES_HIGHLIGHT` 定义与注册 |

## 规范

- `occurrences-highlight.spec.tsx`:默认开(含光标处、区分大小写、全词)、词尾 / 非词位置、多光标、Markdown 源码模式、设置 off
  只关单词高亮 / 改回恢复、设置项与三语、按原文匹配(选中 e 不高亮 é、光标在 cafe 不高亮 café;Markdown 代码块 / 搜索编辑器结果视图同)、
  失焦清除(焦点到编辑器外清除 / 回来重现、到另一个编辑器清除且再到编辑器外不重现、到查找框保留且再离开清除、新开时焦点在编辑器外不画 / 获焦出现、获焦重画包住光标所在文本节点后 DOM 光标与读回的选区不变、选区高亮失焦保留)
- e2e `tests/e2e/editor-untitled-focus.spec.ts`「无标题文件 ⌘S(走另存为)成功」:另存为后接着输入落在原光标处(`note!`)
- e2e `tests/e2e/editor-occurrences-highlight.spec.ts`:真实点击词内 → 其它出现处有高亮底色;焦点到资源管理器 → 单词高亮消失、
  点回编辑器重现;选区高亮失焦保留;⌘F 查找框 → 资源管理器清除;⌘\ 拆分后点右侧 → 左侧清除、到资源管理器仍无、点回左侧重现

- 超长「单词」不做光标处单词高亮(第 167 轮):单词边界只在光标两侧各 200 字符内找(同选区高亮的 200 字上限),超出的(无分隔的十六进制 / 数字 / 字母长行)不高亮 —— 原先 `state.wordAt` 把整个词逐字符扫完,20MB 的一行每次光标移动约 1–2 秒。转到定义的 ⌘ 悬停同口径。
- 数据(未处理):无语法树时的括号匹配扫描上限(1 万字符)按块检查,单行大文件整行是一块,实际扫到配对处为止(20MB 压缩 JSON 约 0.25 秒,60MB 约 0.7 秒;60MB 全是 `(` 约 1.5 秒),只在光标贴着括号时触发。
  - 第 168 轮:边界按字素簇找(同 `state.wordAt`)、长度按码元计 —— 第一版按码点数、逐码点分类,代理对字符(扩展区汉字)永远数不到 200、带组合符的字符在第一个组合符处就停,20MB 的这类长行仍放行到 `state.wordAt`(1.2–1.6 秒)。

- 选区只有空格 / tab(如双击两词之间的空白)时不高亮相同文本(VSCode SelectionHighlighter「whitespace only selection」)。(边界审计第 345 轮,`whitespace-selection-no-highlight.spec.ts`)

- 跨行的选区(`foo⏎bar`、⌘L 选中整行连同换行、`⏎  `)不高亮相同文本(VSCode editor.selectionHighlightMultiline 默认关)。(边界审计第 346 轮,`multiline-selection-no-highlight.spec.ts`)
