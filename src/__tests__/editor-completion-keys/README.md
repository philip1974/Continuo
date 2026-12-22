# editor-completion-keys —— 补全列表开着时的按键

对齐 VSCode `suggestController.ts`:

- 补全列表开着(有选中项)时 **Tab 接受补全**(`acceptSelectedSuggestion` 主键 Tab,when `suggestWidgetVisible && textInputFocus`;
  与 `editor.tabCompletion` 无关 —— 那个只管列表没开时)。此前上游 `completionKeymap` 只绑 Enter,Tab 落到编辑器的整行缩进、
  并关掉列表。列表没开时 Tab 照旧缩进。`completion-keys.spec.ts`
- 同样适用于 Markdown 编辑模式的代码块(否则 Crepe 的 `indentWithTab` 缩进整行),以及「Tab 移动焦点」常驻开着时(VSCode
  `acceptSelectedSuggestion` 的 when 不含 `!editorTabMovesFocus`;@codemirror/view 在该模式下遇到 Tab 不跑键表,故在编辑器根节点
  捕获阶段处理,`codemirror-tab-focus-mode`)。列表没开时照旧移出焦点。

