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

编辑类型:输入(`input.type*`,含输入法组字;回车)/ 向左删(退格,含有选区时退格)/ 向右删(Delete、⌥⌦ 等,含有选区时按
Delete)/ 其它。

- 回车(`insertNewlineAndIndent`、Markdown 源码模式列表续行 `insertNewlineContinueMarkup` 等记作 `input` 且插入换行的事务)
  算输入,且总在之前断开(VSCode `EnterOperation`:`TypingOther`,`shouldPushStackElementBefore: true, After: false`):
  `abc` 回车接着打 `def` → ⌘Z 一次撤掉回车与 `def`(剩 `abc`),再 ⌘Z 撤 `abc`;连按两次回车各自一步。第 151 轮修:回车曾归
  「其它」前后断开,`abc⏎def` ⌘Z 只撤 `def`、剩个空行。
- 输入左括号 / 引号时自动补了右侧(插入的文字里光标落在中间)同样算输入、总在之前断开(VSCode
  `AutoClosingOpenCharTypeOperation`):打 `f` 再输入 `(` 自动闭合接着打 `x` → ⌘Z 撤掉 `(x)`,再 ⌘Z 撤 `f`。
- 同记作 `input` 的插入 tab(`insertTab`)与 Tab 缩进(`input.indent`)、⌘Enter / ⇧⌘Enter 插入行(`input.insertline`)仍算其它
  (VSCode `Tab` / `lineInsertAfter` 前后 `pushUndoStop`)。
- 有选区时退格与 Delete 在 CodeMirror 都记作 `delete.selection`:键表里的向右删除命令(Delete、⌥⌦、⌘⌦、⌃D、⌃K)包成「向右删」
  (`asDeleteRight`,`codemirror-basic-setup` 的 `withForwardDeleteKind`),删选区算向右删(VSCode `deleteRight`),退格删选区算
  向左删。第 151 轮修:此前一律算向左删,选中后 Delete 再退格被合成一步。

1. 输入、向左删、向右删两两之间断开:打 `abc` 退格 ⌘Z → `abc`,再 ⌘Z → 空;退格后打字 ⌘Z 只撤打的字;退格两次再 Delete →
   ⌘Z 先撤 Delete,再撤两次退格(连续退格合成一步)。
2. 删除跨行(删掉换行,如在行首退格并行)之前断开:`ab⏎c|d` 退格两次 → ⌘Z 先恢复换行,再恢复 `c`。
3. 其它编辑(删除行、移动 / 复制行、插入行、注释切换、缩进、粘贴、不带 userEvent 的程序修改等)前后都断开,各自一步:打 `X` 马上
   ⇧⌘K → ⌘Z 恢复带 `X` 的行,再 ⌘Z 才撤 `X`;连按两次 ⇧⌘K → ⌘Z 一次恢复一行;⌘Enter 后马上打字 → ⌘Z 只撤打的字;打字后
   马上 ⇧⌥A → ⌘Z 只撤注释。
4. 同类连续编辑照旧按 CodeMirror 的规则合并(500ms 内相邻):连续打 `abc` ⌘Z 一次撤完。
5. 撤销 / 重做、不进撤销历史的事务(别的编辑器组同步来的修改等)不加断点,撤销 / 重做后的下一次编辑视为「其它之后」(VSCode 内容
   变化即把上一编辑类型复位为 Other)。

6. 重做后的选区是那一步编辑完成时的选区(`redo-selection.spec.ts`;VSCode `src/vs/editor/common/model/editStack.ts`:每次编辑
   —— 含并进同一栈元素的 —— 记下 `afterCursorState`,`SingleModelEditStackElement.redo` 按它恢复光标)。第 276 轮 B 组修:
   CodeMirror `history()` 在编辑后没动过光标时,重做用撤销前选区按改动映射的结果 —— `f` 后输入 `(` 自动闭合 ⌘Z ⇧⌘Z 再打 `x`
   得 `f()x`(应 `f(x)`);`bbbb` 行尾 ⇧⌘K 后打 `X`、⌘Z 两次、⇧⌘Z 再打 `Y` 得 `Ycc`(应 `ccY`);`{|}` 中回车、⌘Enter、
   空光标 ⇧⌥A 同理。现按撤销历史事件记下编辑完成时的选区(并进上一步的编辑更新该步记录,撤销 / 重做把记录转给另一侧的事件),
   重做后同一次派发里补设该选区(不进撤销历史;光标撤销 ⌘U 不把它当一次光标移动)。键表(⇧⌘Z / Ctrl+Y)、原生撤销管理器的
   `beforeinput historyRedo`、菜单 / 命令分派(`runEditUndoRedo`,含冲突比较「你的版本」)都走 `redoWithEditSelection`。
   普通打字、有选区时包裹、⇧⌥↓、多光标照旧;编辑后移动过光标(CodeMirror 本就用编辑后的选区)、该步被不进历史的修改映射过
   (别的编辑器组同步来的修改等)时退回 CodeMirror 原行为。

e2e `tests/e2e/editor-text-commands.spec.ts`:打字后马上退格 ⌘Z 恢复打的字、打字后马上 ⇧⌘K ⌘Z 只恢复行、回车后接着打字 ⌘Z
一次撤掉回车与打的字;输入 `(` 自动闭合后 ⌘Z ⇧⌘Z 接着打字落在括号中间、行尾 ⇧⌘K 后打字 ⌘Z 两次 ⇧⌘Z 接着打字落在行尾。

## 与 VSCode 的刻意差异

- 不区分空格输入(VSCode 的 TypingFirstSpace / TypingConsecutiveSpace:在单词后打空格处断开,`abc def` ⌘Z 先撤 ` def`);
  同类连续输入仍按 CodeMirror 的 500ms 合并(VSCode 不按时间,直到类型变化 / 光标移动才断开)。
- 按单词删除(⌥⌫ / ⌥⌦)与按字符删除同为向左 / 向右删、可合并(VSCode 按单词删除前后都压撤销点)。
- 输入右括号触发的自动缩进调整(CodeMirror indentOnInput 并进同一事务)之后不另断开(VSCode 调整缩进的输入
  `shouldPushStackElementAfter: true`)。
- ⌃K 无选区时仍按向右删(VSCode `deleteAllRight` 是其它编辑,前后断开;⌘⌫ / ⌘⌦ 已是 deleteAllLeft / deleteAllRight,前后断开,
  见 `editor-text-commands`)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/codemirror-undo-stops.ts` | 记上一次进历史的编辑类型,按类型变化 / 跨行删除给事务加 `isolateHistory` |
| `src/panels/Editor/codemirror-basic-setup.ts` | 把它放进 CodeEditor 的 basicSetup(Markdown 源码模式同);键表里的向右删除命令包成 `asDeleteRight`;重做键换成 `redoWithEditSelection` |
| `src/panels/Editor/codemirror-redo-selection.ts` | 按撤销历史事件记编辑完成时的选区;`redoWithEditSelection` 重做后补设;`historyRedo` 也走它 |
| `src/shell/menu-commands.ts` | 菜单 / 命令分派的重做用 `redoWithEditSelection` |
