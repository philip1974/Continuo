# explorer-move-over-unsaved(改名 / 移动到「已删除但未保存」tab 的路径)

## 缺陷(第一百零四轮审计 B 组,高 / 数据)

打开 `src/b.ts` 输入不保存 → 资源管理器把 b.ts 移到废纸篓(tab 保留、标「已删除」、未保存)→ 打开 / 预览 `src/a.ts` →
F2 改名为 `b.ts`:同组出现两个 id 都是 `…/b.ts` 的 tab,都显示活动、内容都是旧 B 的未保存内容;点第二个 ✕ 关掉的却是未保存的那个,
且不弹确认。剪切粘贴、拖动移动、资源管理器撤销 / 重做移动同样。根因:`getStateAfterRenamingPath` 把移入的 tab 改成新路径时
不看新路径上是否已有 tab(另存为的 `getStateAfterRetargetingTab` 会去重)。

## 参考(VSCode)

`src/vs/workbench/services/workingCopy/common/workingCopyFileService.ts` `doMoveOrCopy`:源与目标不同时,先对
`getDirty(source)` 与 `getDirty(target)` 做 `revert({ soft: true })`,再 `fileService.move`;移动后目标只有一个工作副本
(内容是移过去的源)。也就是说 VSCode 会**静默**丢弃目标上的未保存修改(只有删除才问「You are deleting … with unsaved changes」)。

## 行为契约

1. **store 不变量**:任何路径操作(改名 / 移动 / 文件夹改名批量跟随 / 撤销移动 / 另存为 / 已删除标记 / 删除 / 打开 / 关闭 / 拆分 / 跨组移动)后,
   `tabs` 里 tab id 不重复,每个组的 `tabIds` 不重复且都在 `tabs` 里,活动 tab 在组里。
2. `getStateAfterRenamingPath`:移入的 tab 的新 id 已被别的(未移动的)tab 占用 → 那个 tab 去掉,移入者占它的位置之外保持原位
   (同 VSCode:目标工作副本被 revert,移过去的内容接替);活动的是被去掉的 → 移入者成为活动 tab。多组逐组同样处理;
   组里没有移入者时被顶掉的 tab 留在该组(同一文件,大小写不同时 id 换成移入者的)。
   被去掉的 tab 的固定 / svg 源文本记录作废,不转给移入者(另存为同)。
3. `unsavedTabsReplacedByMoves(tabs, moves)`:依次执行这些移动会被顶掉的、**有未保存修改**的 tab(按规则 2 的同一判定)。
   目标上没有移入者(源文件没打开)时什么也不顶掉 —— 目标 tab 保留其未保存内容(保存时按磁盘已变走冲突确认)。
4. **刻意差异(不静默丢数据)**:资源管理器改名(F2)、剪切粘贴 / 拖动移动(`transferEntriesInto`,整批定名后、任何写盘前)、
   撤销 / 重做移动(`runMoves`,前置校验后、任何写盘前)遇到规则 3 非空 → 弹确认框(三语:「…的编辑器有未保存的更改。移动或改名到这个位置
   会丢弃这些更改。是否继续？」,按钮「放弃更改并继续」/「取消」,destructive、默认焦点在取消)。
   确认 → 照常移动,目标 tab 按规则 2 去掉;取消 → 不动磁盘、不动 tab(改名保持原名;批量整批不动;撤销 / 重做返回 cancelled、操作留在栈里)。
   规则 3 为空 → 不弹框,行为不变。复制不涉及(源不移走,不产生新 id 冲突)。
5. 关闭 tab 的未保存确认按将被关掉的那个 tab 判定:万一同 id 出现多次(规则 1 保证不会,防御),任一个脏就按脏处理 —— 宁可多问一次,
   不按另一个干净的同 id tab 判定而把脏的静默关掉。
6. **每 tab 状态归移入者**(第一百零五轮审计 A 组,c6f6b6cf 引入:双击 a.ts 常驻、单击 b.ts 预览、终端删除 b.ts、F2 把 a.ts 改名为 b.ts,
   再单击别的文件 → 改名后的 b.ts 被当预览替换掉)。VSCode `editorService.handleMovedFile` 用源编辑器的
   `pinned: group.isPinned(editor)` / `sticky: group.isSticky(editor)` 替换,`EditorMemento.moveEditorState` 以源的视图状态覆盖目标。
   按 tab id 记的预览 / 固定 / svg 源文本 / 组内最近使用 / 视图状态(光标、滚动、撤销历史)在改名后:移入者带着自己的(原是预览仍是预览,
   在组内最近使用里占自己的位置);被顶掉的 tab 的在有移入者的组里作废(移入者没有对应记录也不继承),在没有移入者的组里保留
   (该组的编辑器没被替换)。没有被顶掉时同样适用:改名 / 移动后预览与否不变(`editor-preview-tab` 规则 7)。
7. **大小写不敏感的文件系统**(macOS / Windows;VSCode `extUri` 的 ignorePathCasing,同资源管理器 `isCaseSensitiveFsRuntime`
   只认 Linux 敏感):规则 2、3 的「目标上已有 tab」不计大小写 —— 已删除未保存的 `B.ts`,把 `a.ts` 改名为 `b.ts` 同样先确认、
   之后只剩一个 `b.ts` tab(不会两个 tab 指向同一文件)。Linux 上 `B.ts` 与 `b.ts` 是两个文件,不顶掉。判定集中在
   `tabsReplacedByMove`(被顶掉的 id → 接替者 id),改名、确认预测与逐组处理共用。
   **几个移入者移到同一文件**(同一文件以不同大小写开着两个 tab —— `d/b.ts` 与 `D/b.ts` —— Windows 上改名 `d` 的路径匹配不计大小写,
   两个一起被移到 `e/b.ts`):按同一判定只有一个接替(第一个有未保存修改的,都没有则第一个),其余按被顶掉处理(规则 2、3、6 同样适用:
   被顶掉的有未保存修改 → 先确认;没有接替者的组里留下、id 换成接替者的)。VSCode 不会出现这种状态:打开时 `textEditorService.createTextEditor`
   经 `uriIdentityService.asCanonicalUri`(按 `extUri` 比较键,首个出现的写法为准)把不同大小写合成同一个编辑器。
   刻意差异:Continuo 打开时不按大小写合并(tab id 即路径,按 id 查 tab 的入口很多),只在改名 / 移动时去重。

## 可执行规范

- `move-over-unsaved.spec.ts`:规则 1(随机操作序列的属性测试,含多组;默认 / Windows / macOS / Linux 平台判定各跑一遍)、规则 2、规则 3(且规则 3 恰好预测改名丢掉的未保存内容)、
  规则 4 的批量移动部分、规则 5。
- `replaced-tab-state.spec.ts`:规则 6、规则 7(macOS / Windows / Linux 平台切换,含文件夹改名与多组)。
- `../explorer-file-undo/file-undo.spec.ts`「会顶掉目标上未保存的编辑器 → 先确认」:规则 4 的撤销 / 重做部分。
- e2e `tests/e2e/explorer-move-over-unsaved.spec.ts`:审计 A(F2 改名)、A2(取消 → 不动)、B(剪切粘贴 / 拖动移动 / 撤销移动)。

- 确认框开着时才变脏的目标 tab(另一个窗口的组里输入;边界审计第 136 轮):确认后重算被顶掉的未保存 tab,有框里没列过的 → 按新集合再问一次,直到稳定;不静默丢弃。
