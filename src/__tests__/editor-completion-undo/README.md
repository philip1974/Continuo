# editor-completion-undo(接受补全 / Emmet 展开前后断开撤销)

对齐 VSCode:`src/vs/editor/contrib/suggest/browser/suggestController.ts` 接受建议时插入前后各 `pushUndoStop()`;Emmet 展开经
`insertSnippet`(SnippetController 默认 `undoStopBefore` / `undoStopAfter`)同样前后断开。

## 现象(第九十八轮审计 B 组)

`al` 处 ⌃Space 接受 `alphaBeta` 后立刻输入 `(` → ⌘Z 连补全一起撤回 `al`。CodeMirror 撤销历史把 500ms 内的相邻输入(`input.type`)
并到上一步(补全插入)里;Emmet「展开缩写」命令 / Tab 展开不带 userEvent,还会与之前的输入合成一步。

## 修复

- `src/panels/Editor/codemirror-basic-setup.ts`:`transactionExtender` 给带 `pickedCompletion` 的事务(上游接受补全、片段补全、
  Emmet 补全项都带)加 `isolateHistory.of('full')`(同项目粘贴 / 冲突接受 / 取色器的先例)。
- `src/panels/Editor/codemirror-emmet.ts`:命令 / Tab 展开(不经补全)的事务同样 `isolateHistory.of('full')`。

## 行为(`completion-undo.spec.ts`,真实 `codeEditorBasicSetup`)

- 补全 `alphaBeta` 后紧接着输入 `(` → ⌘Z 先撤 `(`,再 ⌘Z 撤补全(回到补全前的 `alp`)
- Emmet 补全项接受后紧接着输入 → ⌘Z 先撤输入,再撤展开
- 命令「Emmet: 展开缩写」:之前的输入、展开、之后的输入各自一步;多光标多处展开同样
