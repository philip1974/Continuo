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

7. Markdown 编辑模式代码块(Crepe 每个代码块自建 CodeMirror)的撤销 / 重做只走 ProseMirror 历史(`markdown-code-block-undo.spec.ts`,
   真实 Crepe;第 335 轮 B 组修)。此前代码块的 CodeMirror 原样带着 basicSetup 的 `history()` + `historyKeymap`,把用户输入与
   ProseMirror 撤销 / 外部重载同步回代码块的修改都记成可撤销步骤;Crepe 代码块键表的 ⌘Z 在 ProseMirror 无可撤销步骤时返回 false,
   按键落到 CodeMirror 撤销 —— 撤销「上一次撤销的同步」、插回已撤销的旧文本并转发给 ProseMirror 成为新编辑(清掉重做栈,自动保存
   会写盘):`abc` 行尾打 `def`、停、`ghi`、停、回车 `xyz`,连按 ⌘Z 得 `abcdefghi` → `abcdef` → `abc` → `abcdefghi⏎xyz` → … 来回。
   - 代码块去掉 CodeMirror 的 `history()` 与 `historyKeymap`(`codemirror-basic-setup` 的 `withCodeBlockBasicSetup`);⌘Z / ⇧⌘Z /
     Mod+Y 在 ProseMirror 无可撤销 / 重做时吞掉按键、无操作(VSCode 撤销栈到底 ⌘Z 无操作、重做栈保留;不落到浏览器原生撤销)。
   - ⌘U 换成只撤销光标的 `cursorUndo`(同代码编辑器;CodeMirror `undoSelection` 依赖它的历史,打字后 ⌘U 会连文字一起撤)。
     ⇧⌘U / Alt+U(CodeMirror `redoSelection`)同代码编辑器不再绑定。
   - 撤销后光标回到被撤销的修改处(VSCode 撤销后光标回到修改前位置):ProseMirror 只在自己获焦时把选区交给节点视图,代码块的
     CodeMirror 此前只随同步来的文字平移光标(`ZZ` 打在行首、End、⌘Z → 光标在 3 而不是 0)。焦点在代码块里时撤销 / 重做(⌘Z、
     菜单「撤销」)后:选区在这个代码块里 → 设 CodeMirror 选区;在别处(代码块外的修改、别的代码块)→ ProseMirror 获焦,光标落到
     那处修改(`milkdown-code-block-options` 的 `codeBlockUndoSelection`)。重做后的光标同 Markdown 正文(prosemirror-history
     恢复撤销前的选区)。外部重载清空历史的事务不算撤销 / 重做。
   - 撤销 / 重做把焦点所在的代码块整个删掉(代码块退格变段落后 ⌘Z 恢复、⇧⌘Z 再删;段落里 ```` ```js ```` 回车生成代码块后连按 ⌘Z)
     时,CodeMirror 随节点视图销毁、焦点掉到 body,之后打字丢失(第 336 轮 A1 修)。撤销 / 重做前(事务应用时视图仍是旧状态)记下
     焦点是否在本视图的代码块里;之后不在任何代码块 CodeMirror 里 → ProseMirror 获焦,落到它恢复的选区。
   - 焦点不在代码块 CodeMirror 时的修改也写进文档(第 336 轮 A1 修):Crepe 的 `forwardUpdate` 只在 CodeMirror 获焦时把修改转发给
     ProseMirror,焦点在查找框 / 按钮时「替换 / 全部替换」只改了代码块显示(源码 / 磁盘仍是旧文本,⌘Z 撤不回,之后打字按
     ProseMirror 重同步、替换消失)。CodeMirror 无焦点时带 userEvent 的修改(替换 `input.replace*` 等程序化编辑)按
     `forwardUpdate` 的方式转发(`codeBlockForwarding`,移植 `@milkdown/components` 7.23.1);从 ProseMirror 同步来的修改不带
     userEvent,不转发。替换成为 ProseMirror 撤销步骤,回到代码块 ⌘Z 撤回。
   - 一次输入法组字只占一个撤销步骤(VSCode 同;第 336 轮 A1 修):Crepe 转发组字修改时不带 ProseMirror 的 `composition` 元数据,
     prosemirror-history 只按 500ms 合并,慢速组字后 ⌘Z 逐步露出拼音中间状态(`anihao` → `aniha` → …)。同一次组字
     (`input.type.compose`,`.start` 开始新的一次)转发的事务由插件 `filterTransaction` 标上同一 `composition`,并入同一步
     (同 ProseMirror 正文组字)。

e2e `tests/e2e/markdown-code-block-editor-options.spec.ts`:上述复现序列 ⌘Z 到头后不再变化、⇧⌘Z 可重做,写盘内容一致;撤销后光标
回到行首;查找框全部替换后写盘 / 源码为替换结果、⌘Z 撤回;两条删掉代码块的撤销 / 重做序列后焦点回正文、打字生效;CDP 慢速组字
后一次 ⌘Z 撤回整个组字。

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
| `src/panels/Editor/codemirror-basic-setup.ts`(`withCodeBlockBasicSetup`) | Markdown 代码块去掉 CodeMirror 撤销历史与其键表,撤销 / 重做键在 ProseMirror 无可撤销时吞掉,⌘U 用 `cursorUndo` |
| `src/panels/Editor/milkdown-code-block-options.ts` | `codeBlockUndoSelection`:焦点在代码块里时撤销 / 重做后光标跟到 ProseMirror 选区(代码块被删则 ProseMirror 获焦)、组字事务标 `composition`;`codeBlockForwarding`:CodeMirror 无焦点时的修改转发给 ProseMirror |

## 撤销栈不限步数

- 代码编辑器与 Markdown 编辑模式的撤销栈都不限步数(VSCode `undoRedoService` 无上限):CodeMirror `history()` 默认 `minDepth` 100、
  prosemirror-history 默认 `depth` 100,更早的修改被丢弃,撤不回打开 / 保存时的内容、脏标记消不掉。分别换成 `minDepth` / `depth`
  无穷(`codemirror-basic-setup` 的 `unlimitedUndoHistory`、`milkdown-undo-depth`)。`undo-stops.spec.ts`、`markdown-undo-depth.spec.ts`

- 退格成对删掉自动闭合的一对(`(|)`)总在之前断开撤销(VSCode deleteLeft 的 _runAutoClosingPairDelete):`(b)` 退格两次后一次 ⌘Z 回到 `()`,再一次才回到 `(b)`。(边界审计第 328 轮,`pair-delete-undo-stop.spec.ts`)

- 成对删除改按光标逐个判断(每个光标都空、夹在一对中间,且改动正好删掉这些对;VSCode isAutoClosingPairDelete):相邻两处删除在 ChangeSet 里并成一段时,`(a)b` 两个光标各退格一个字符删掉相邻的 `(`、`)` 不再误判,`(|)(|)` 两处成对删除也不再漏判。(边界审计第 330 轮,`multi-cursor-adjacent-paren-backspace-not-pair-delete.spec.ts`、`adjacent-pair-deletes-stop-before.spec.ts`)
