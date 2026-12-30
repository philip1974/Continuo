# editor-completion-keys —— 补全列表开着时的按键

对齐 VSCode `suggestController.ts`:

- 补全列表开着(有选中项)时 **Tab 接受补全**(`acceptSelectedSuggestion` 主键 Tab,when `suggestWidgetVisible && textInputFocus`;
  与 `editor.tabCompletion` 无关 —— 那个只管列表没开时)。此前上游 `completionKeymap` 只绑 Enter,Tab 落到编辑器的整行缩进、
  并关掉列表。列表没开时 Tab 照旧缩进。`completion-keys.spec.ts`
- 同样适用于 Markdown 编辑模式的代码块(否则 Crepe 的 `indentWithTab` 缩进整行),以及「Tab 移动焦点」常驻开着时(VSCode
  `acceptSelectedSuggestion` 的 when 不含 `!editorTabMovesFocus`;@codemirror/view 在该模式下遇到 Tab 不跑键表,故在编辑器根节点
  捕获阶段处理,`codemirror-tab-focus-mode`)。列表没开时照旧移出焦点。

- 语言包静态补全列表(JS / TS 关键字与片段、Python 内置名,completeFromList)认光标前的单词含 `$` 与非 ASCII 字母(构建期补丁,同 lang-javascript Identifier):`foo$|`、`größ|`、`变量|` 上 ⌃Space 不再以空前缀列出整表,回车不会得到 `foo$break`(VSCode CompletionModel 按光标处整个单词过滤)。(边界审计第 313 轮,`explicit-completion-word-with-non-ascii-or-dollar.spec.ts`,补丁项目)

- 上条的单词按语言定(state.charCategorizer:Unicode 字母 / 数字 / `_` 加语言数据 wordChars):JS / TS 的 `$` 算单词字符,Python / Go 不算(VSCode 默认单词不含 `$`)—— `$pri|` ⌃Space 仍列出 print。(边界审计第 314 轮,`explicit-completion-dollar-not-word-char-in-python-go.spec.ts`,补丁项目)

- 非 ASCII 字符除空白外都算补全单词字符(组合附加符、emoji、`·`;VSCode JS wordPattern 与默认单词只排除 ASCII 标点与空白):`cafe\u0301|`、`x😀|`、`foo·|` 上 ⌃Space 不列出整张关键字表;往前最多看 250 个字符(同上游 matchBefore)。(边界审计第 315 轮,`explicit-completion-word-with-combining-mark-or-symbol.spec.ts`,补丁项目)
