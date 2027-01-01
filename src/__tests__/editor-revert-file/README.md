# editor-revert-file

对齐 VSCode「Revert File」:编辑器里未保存的修改可以丢弃、换回磁盘上的版本;保存遇磁盘冲突时除「覆盖」外也能选择用磁盘版本。

## Contracts

- 命令 `workbench.action.files.revert`(「文件」分类,三语标题 Revert File / 还原文件 / 파일 되돌리기,同 VSCode 无默认快捷键):重读活动文件 tab 的磁盘内容,tab 内容与基线都换成磁盘版本、不再脏,未保存修改丢弃;不写盘。
  - 磁盘内容与上次加载相同也照样丢弃修改。
  - 文件已不存在(期间被删;VSCode `TextFileEditorModel.revert` 忽略 FileNotFound)→ 照样成功:不提示,tab 不再脏、内容保留、
    标为已删除(冲突比较「使用磁盘版本」随之关闭比较)。此前报「找不到文件」、仍脏,冲突比较关不掉。
  - 其它读盘失败(如已换成目录)→ 提示「未能还原「文件名」：按 code 本地化的原因」(VSCode genericRevertError;冲突时「放弃更改并重新加载」、
    冲突比较「使用磁盘版本」同),tab 内容与脏态不变。
    提示里的名字同保存失败提示取 tab 名(`editorTabTitle`:`.code-search` 为「搜索: 文件名」),不露内部标识。
  - 没有活动文件 tab → 什么也不做。
  - 无标题文件 / 未保存的搜索编辑器没有磁盘版本(第 327 轮 B 组,此前按标识 `untitled:…` 读盘,报「"untitled:Untitled-1" 还原失败:
    找不到文件」、仍脏):不读盘、不提示,tab 保留且不再脏 —— 无标题文件内容清空(VSCode `UntitledTextEditorModel.revert`);
    未保存的搜索编辑器清空结果、头部查询与选项不动(VSCode `SearchEditorInput.revert` 无 `backingUri` 时 `resultsModel.setValue('')`)。
    同走 `reloadFromDisk`(可撤销)。已保存过的搜索编辑器(`.code-search` 文件)照常读盘。
- 与外部同步同一出口(`reloadFromDisk`,带 `discardChanges`):递增 `reloadEpoch`;尚未上抛的编辑器输入先回写再丢弃。
- **还原可撤销**(VSCode:还原不确认,`ModelService.updateModel` 以前后 `pushStackElement` 的最小差异编辑套用,⌘Z 找回):
  - 代码编辑器 / Markdown 源码模式:`reloadEpoch` 作为 prop 传给 CodeEditor;它变了 → 随之到来的 value 以细粒度差异(只替换
    改了的区段,见 `editor-groups`)的一步套用,进撤销栈且自成一组(不与之前的输入合并);epoch 不变的内容变化(另一编辑器组)不进
    撤销栈(见 `editor-groups`)。文件在后台 tab(视图已卸载)时,重载由 store 就地套进缓存着的状态,同样进撤销栈,切回后 ⌘Z 找回。
  - Markdown 编辑 / 预览(Milkdown):**不重挂载**(EditorPanel 的 key 不含 `reloadEpoch`),`reloadEpoch` 作为 prop 传给视图;它变了 →
    随之到来的 value 以最小差异的事务就地套用并**进撤销栈**,前后各 `closeHistory` 一次,自成一组(不与之前的输入合并,之后的输入
    也不并进来)。焦点 / 光标保留;套用的内容即视图的新基线、不上抛(保存的源码与磁盘一致,不变脏);原文块 / 行尾按新内容重建
    (`sourceBlocks.resync`,「原样写回」机制不变)。⌘Z → 回到还原前的内容并上抛(tab 变脏),⇧⌘Z 回到磁盘版本。
    epoch 不变的内容变化(另一编辑器组)照旧不进撤销栈(见 `editor-groups`)。
    之后的编辑(含 ⌘Z)有无改动按套用后的新基线判定:还原后马上 ⌘Z(不到 200ms 防抖)、别组同步把输入改回去后本组再输入同样
    内容,都照常上抛、tab 变脏(不靠 Milkdown listener「与它上次所见不同」的判定 —— 它看不到不进撤销栈的套用、防抖又会合并)。
  - 外部修改自动重载(干净文件)走同一路径,撤销历史不再丢失。
  - 同一文件拆在多个编辑器组:重载只进一个组的撤销栈(显示它的组里最近使用的那个,活动组优先),其余组不记并清空撤销历史
    (否则两组各 ⌘Z 把同一段文本插两遍;见 `editor-groups`「磁盘重载 / 还原只进一个组的撤销栈」)。别的组之后的修改碰到重载改动的
    区段 → 记下它的组也清空撤销历史(重载差异落点有歧义,撤它可能删掉原有文字;改别处则照常可撤,见 `editor-groups`)。
  - 唯一不能就地套用的情况:磁盘版本较大 / 含编辑模式会改写的语法,按规则只能以源码模式显示(编辑视图随之卸载,其撤销历史丢失)。
    此时若有未保存修改,`revertActiveEditor` 先经该组面板弹破坏性确认(`panels.editor.revert_lose_undo_*`,三语,初始焦点在取消);
    取消 → 什么也不变。没有未保存修改 → 不确认(没有会丢的内容)。
- 保存遇磁盘已被外部修改(EDITOR_DISK_CHANGED)的确认框按钮 [比较, 放弃更改并重新加载, 取消, 覆盖](比较见 editor-save-conflict-compare):
  - 放弃更改并重新加载 → 不写盘,tab 换成磁盘版本且不再脏,确认框关闭;
  - 若确认框来自关闭脏 tab 时选的「保存」→ 还原后关闭该 tab;
  - 覆盖 / 取消行为不变(见 editor-dirty-close)。
- 自动保存遇冲突的提示与确认框说明文案都提到两种选择(覆盖,或放弃更改并重新加载)。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/editor-file-actions.ts` | `revertFile`:读盘 → `reloadFromDisk(..., { discardChanges: true })` |
| `src/stores/editor.store.ts` | `reloadFromDisk` 的 `discardChanges` 选项 |
| `src/panels/Editor/editor-commands.ts` | `REVERT_COMMAND_ID` / `revertActiveEditor` / 命令 spec |
| `src/panels/Editor/EditorPanel.tsx` | 覆盖确认框的 alternative 按钮 |
| `revert-file.spec.tsx` | 上述契约(含 Markdown 编辑视图不重挂、确认框) |
| `revert-undo-milkdown.spec.tsx` | 真实 Crepe:重载可撤销、自成撤销组、套用不上抛、epoch 不变的同步不进撤销栈 |
| `src/panels/Editor/MilkdownEditor.tsx` | `reloadEpoch` prop → 可撤销的 `applyExternal` |
| `src/panels/Editor/milkdown-doc-quiet.ts` | 上抛时机:文档改完静止 200ms 到点(不靠 listener 的 updated) |
| `tests/e2e/editor-revert-file.spec.ts` | 真实 Electron:外部改盘后 ⌘S 冲突 →「放弃更改并重新加载」 |

- 读盘在途时才输入的内容(第 138 轮):读回后 tab 内容已不是发起还原时的内容 → 不套用这次还原(输入保留、仍脏;VSCode 读盘期间模型变了同样放弃)。发起时干净或已脏都如此;期间没有输入的照常还原。

- `revert-during-inflight-save.spec.ts`(边界审计第 188 轮):还原前先等该 tab 进行中的保存结束再读盘 —— 自动保存的比对读在途时还原,
  此前会留下「tab 干净、磁盘却是刚写的未保存内容」且无提示。
- `revert-after-inflight-save-stale.spec.ts`(第 189 轮):等完在途保存后按**最新的** tab 读盘(通过编码保存换了编码 → 不按旧编码解出乱码),
  「发起时的内容」在等待之前取(等待期间的输入不被还原丢掉);等待期间 tab 被关 → 无事可做。
- `revert-confirm-stale-read.spec.ts`(第 192 轮):「撤销历史丢失」确认框开着时磁盘又变(外部再写 / 别处覆盖保存)→ 确认后重新读盘再还原,
  不套用弹框之前读到的内容(此前 tab 干净却与磁盘不同)。
- `revert-confirm-tab-gone.spec.ts`(第 193 轮):确认框开着时 tab 被关 / 改名 → 确认后无事可做,不报「还原失败」。
- `revert-not-found-typed-while-reading.spec.ts`(边界审计第 211 轮):还原的读盘 / 等保存期间又输入、读回「文件不存在」→ 期间的输入保持脏
  (只标为已删除);此前它被当作基线标成干净,关 tab 不再询问、外部重建同名文件后被磁盘内容静默换掉。
