# editor-undo-stops(撤销断点按编辑类型)

对齐 VSCode:`src/vs/editor/common/cursor/cursorTypeEditOperations.ts` 的 `shouldPushStackElementBetween`(输入类型变化时压撤销点)、
`src/vs/editor/common/cursor/cursorDeleteOperations.ts` 的 `deleteLeft` / `deleteRight`(上一步不是同向删除、或这次删除跨行时压
撤销点),以及行命令(`DeleteLinesAction` 等)执行前后 `pushUndoStop()`。

## 现象(第 150 轮审计 B 组)

CodeMirror 的 `history()` 把 500ms 内相邻的 `input.type` / `delete.*` 事务(以及不带 userEvent 的事务)合成一步,且只看这次事务是否
可合并、不看上一步是什么:

- 打 `abc` 马上退格 → ⌘Z,`abc` 整个消失(VSCode 恢复成 `abc`);
- 打 `X` 马上 ⇧⌘K(userEvent `delete.line`)→ ⌘Z,行回来了但 `X` 也被撤掉;
- ⌘Enter / ⌥↑ 等之后马上打字,打的字并进那条命令的一步;打字后马上 ⇧⌥A(事务不带 userEvent)并进打字那一步。

## 行为(`undo-stops.spec.ts`,真实 `codeEditorBasicSetup`,行命令经命令注册表)

编辑类型:输入(`input.type*`,含输入法组字)/ 向左删(退格,含有选区时的删除 `delete.selection`)/ 向右删(Delete)/ 其它。

1. 输入、向左删、向右删两两之间断开:打 `abc` 退格 ⌘Z → `abc`,再 ⌘Z → 空;退格后打字 ⌘Z 只撤打的字;退格两次再 Delete →
   ⌘Z 先撤 Delete,再撤两次退格(连续退格合成一步)。
2. 删除跨行(删掉换行,如在行首退格并行)之前断开:`ab⏎c|d` 退格两次 → ⌘Z 先恢复换行,再恢复 `c`。
3. 其它编辑(删除行、移动 / 复制行、插入行、注释切换、缩进、粘贴、不带 userEvent 的程序修改等)前后都断开,各自一步:打 `X` 马上
   ⇧⌘K → ⌘Z 恢复带 `X` 的行,再 ⌘Z 才撤 `X`;连按两次 ⇧⌘K → ⌘Z 一次恢复一行;⌘Enter 后马上打字 → ⌘Z 只撤打的字;打字后
   马上 ⇧⌥A → ⌘Z 只撤注释。
4. 同类连续编辑照旧按 CodeMirror 的规则合并(500ms 内相邻):连续打 `abc` ⌘Z 一次撤完。
5. 撤销 / 重做、不进撤销历史的事务(别的编辑器组同步来的修改等)不加断点,撤销 / 重做后的下一次编辑视为「其它之后」(VSCode 内容
   变化即把上一编辑类型复位为 Other)。

e2e `tests/e2e/editor-text-commands.spec.ts`:打字后马上退格 ⌘Z 恢复打的字、打字后马上 ⇧⌘K ⌘Z 只恢复行。

## 与 VSCode 的刻意差异

- 不区分空格输入(VSCode 的 TypingFirstSpace / TypingConsecutiveSpace:在单词后打空格处断开,`abc def` ⌘Z 先撤 ` def`);
  同类连续输入仍按 CodeMirror 的 500ms 合并(VSCode 不按时间,直到类型变化 / 光标移动才断开)。
- 按单词删除(⌥⌫ / ⌥⌦)与按字符删除同为向左 / 向右删、可合并(VSCode 按单词删除前后都压撤销点)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/codemirror-undo-stops.ts` | 记上一次进历史的编辑类型,按类型变化 / 跨行删除给事务加 `isolateHistory` |
| `src/panels/Editor/codemirror-basic-setup.ts` | 把它放进 CodeEditor 的 basicSetup(Markdown 源码模式同) |
