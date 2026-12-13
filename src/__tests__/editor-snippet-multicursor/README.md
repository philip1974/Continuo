# editor-snippet-multicursor(多光标接受片段补全)

对齐 VSCode:`src/vs/editor/contrib/snippet/browser/snippetController2.ts` `insert` →
`snippetSession.ts` `SnippetSession.createEditsAndSnippetsFromSelections`:对每个选区按 `overwriteBefore` / `overwriteAfter`
扩展后插入片段,各处按自己所在行调整缩进,同一跳转位跨所有插入处分组,Tab / ⇧Tab 各处一起跳。

## 现象(第 309 轮 B 组)

语言包的片段补全(JS / TS `for` `while` `if` `function`、Python `def` 等,`@codemirror/autocomplete` `snippetCompletion`)经
`snippet()` 插入,只改主光标那段并把选区换成主光标处的第一个跳转位:`m.js` 两处光标都输入 `whi`,回车接受 `while` → 只第一处展开,
第二处 `whi` 残留,只剩一个光标。普通补全(`insertCompletionText`)与 Emmet(`codemirror-emmet.ts`)多光标正常。

## 修复

`src/panels/Editor/codemirror-snippet-multicursor.ts`(挂在 `codeEditorBasicSetup` 与 Markdown 代码块的 basicSetup 上):
`transactionFilter` 识别「接受补全(带 `pickedCompletion`,apply 是函数)且只改了主光标那一段」的事务,对其余前缀相同的光标
(规则同 `insertCompletionText`:相对主光标同样的替换范围、文字相同)在「光标在该处的同文档状态」上重放同一个 apply,合成一个事务
(一步撤销);各处片段会话合并成一个跨所有插入处的会话(CodeMirror 片段会话本身支持同一跳转位多段 → 选中即多光标)。

第 310 轮(性能):各处修改互不重叠且按文档顺序,总修改用 `ChangeSet.of` 一次线性合成;各处的选区 / 片段会话映射到合成后文档
等价于整体平移「本处之前各处插入的长度差」,不再每处把其余 n-1 处修改各合成一次(原实现整体 O(n³),1000 光标约 60s)。

## 行为(`snippet-multicursor.spec.ts`,真实 `codeEditorBasicSetup` + 编辑器同款语言)

- 两处 `whi` 接受 `while` → 两处都展开为 `while () {…}`,两个光标都在条件跳转位;一次 ⌘Z 两处一起撤回 `whi`
- 条件处输入两处同步;Tab 后两个光标都到循环体,输入两处同步
- `function`:两处都选中 `name`,输入替换两处;Tab 后两处都选中 `params`
- 各处按自己所在行缩进(Python `def`,第二处在缩进块里)
- 前缀与主光标不同的光标处不替换:只在主光标处展开
- 单光标行为不变
- 1000 个光标(多光标上限)接受片段补全:各处都展开、1000 个光标,接受耗时 < 1500ms(实测约 70ms,与普通补全同量级)

## 刻意差异

- VSCode 前缀不同的光标处照样插入片段(只是不覆盖前缀);这里与 Continuo 普通补全(`insertCompletionText`)一致,前缀不同的光标处
  不展开,这些光标随片段会话被替换掉(同上游单光标片段)。
- 片段会话的 effect 类型 / 会话类是 `@codemirror/autocomplete` 内部实现(未导出),启动时插入一个探针片段取得;上游改了实现取不到时
  退回上游行为(只在主光标处展开),本规范会变红提示。
- Emmet 补全项 / 命令的多光标展开仍由 `codemirror-emmet.ts` 自行处理(见 `editor-emmet` README 9 与刻意差异)。
