# 编辑器视图状态按「编辑器组 + 文件」保存(含折叠区域)

## 参考:VSCode 的做法

| VSCode | 行为 |
|---|---|
| `EditorMemento`(`workbench/browser/parts/editor/editorPane.ts`) | 视图状态按 **资源 → 组 id → 状态** 存;同一文件在两个组各有一份,互不覆盖;随工作区存储跨重启 |
| `loadEditorState(group, resource, fallbackToOtherGroupState)` | 本组没有时可回退到别的组的状态(文件新开进一个组) |
| 组移除(`onDidRemoveGroup` → memento 清理) | 已关闭组的状态丢弃 |
| `ICodeEditorViewState.contributionsState`(FoldingController) | 视图状态包含**折叠区域**;恢复时只折叠仍对得上的区域(文档变了不乱折) |
| 拆分(splitEditor) | 新组从源组的视图状态起步(光标 / 滚动 / 折叠) |

## Continuo 实现

- 会话内缓存 `src/panels/Editor/editor-view-state-cache.ts`:键 = 组 id + tab id(CodeMirror 状态、Markdown 滚动 / 切模式锚点、
  图片缩放)。取用顺序:本组本会话 → 上次会话留给本组的摘要 → 别的组本会话最近的状态 → 上次会话不分组的摘要。
  拆分 / 取用别的组的状态时不带撤销历史(各组撤销栈独立,见 `editor-groups`「共享文档方案」);tab **移到**别的组(源组不再有它)时源组的
  状态连同撤销历史交给目标组(`handOverEditorViewState`)。**拆分**时新组显式取**被拆分的源组**的状态(`editor.store.splitGroup` →
  `copyEditorViewStateForSplit`:源组挂着的视图的当前状态或缓存的,不带撤销历史;图片取源组的缩放 / 滚动,源组未缩放过而别的组有 →
  新组为适应),不经「别的组最近」回退(第 234 轮:此前组 2 后写入,从组 1 拆出的组 3 拿到组 2 的旧缩放 / 光标;VSCode copyEditor →
  fillActiveEditorViewState 取源组)。图片预览的缩放与滚动同口径:移动时随之转交,新挂进本组(非拆分)时回退到别的组最近的状态
  (`imageViewStateOf`;会话快照按组只写本组的),挂载时立即把取到的状态记成本组自己的(第 233 轮:此前初始比例不写、滚动 (0,0) 不触发
  scroll,本组一直没有条目,别组回适应 / 关图 / 重启后切回就变了;代码编辑器卸载时同样回写本组状态);与本组已有条目相同则不算新写入,
  不打乱「别的组最近」的回退(按写入序号取;第 234 轮:此前切回即把旧状态排到最近),但仍刷新缓存的最近使用(上限 50 按最久未用
  淘汰;第 235 轮:此前同值直接返回,常看的图片反被优先淘汰;VSCode `LRUCache.get` 读取即刷新)。
- 视图登记 `editor.store` 的 `registerView(tabId, view, groupId)`;`liveEditorViewOf(tabId, groupId)` 按组取视图。
- 磁盘契约 `editor.viewStates[]`(`electron/shared/explorer-persistence-schema.ts`):
  - `group?`:多于一个组时每个组各写一条(组 id 随 `editor.groups` 持久化,重启原样恢复,故稳定);只有一个组时不写
    (旧形态;该组 id 不持久化)。缺省 = 各组的回退值(旧数据照常读)。
  - `folds?: {from, to}[]`:CodeMirror 折叠区域(`foldedRanges`),≤ `EDITOR_VIEW_FOLDS_MAX`(500)条。
- 组关闭(含收拢回单组)→ 丢弃该组的视图状态;会话恢复期间为尚未建出的组回填的状态不受影响。
- 主窗与 popout 子窗的编辑器组在同一个 store,一并覆盖。

## 行为(`editor-view-state-groups.spec.tsx`)

### 同一文件在两个组
- 写快照:每个组各一条,各取该组自己的视图(而非「最后登记的那个视图」)
- 只有一个组:不写 group(旧形态不变)
- 恢复:每个组按自己的条目恢复光标;不做操作再写快照,与上次一致(连续重启不退化)
- 恢复:读盘期间第二组的面板已挂载(`ensureGroup` 建出空组)→ 该组仍按自己的条目恢复(带组的条目在 `restoreGroups` 之前才回填;
  此前在 `openTab` 之前回填,被「该组没开这个 tab」清掉,真实启动时第二组光标回到第 1 行 —— 全量 e2e 查出,main 上同样存在)
- 旧数据(无 group)+ 多个组:各组都用这一条
- 会话内:一个组切走再切回,取回的是本组的状态,不被另一组覆盖
- 关闭一个组 → 该组的视图状态丢弃
- 图片预览:移到别的组 → 目标组接过缩放 / 滚动,源组不留;拆分 → 新组回退到别的组的状态,本组有自己的则用本组的;
  别的组本会话的状态优先于上次会话不分组的回退值;新组挂载即记成本组的,源组之后回适应,新组重挂仍是自己的比例;挂载时本组已有
  同一状态不改变「别的组最近」的顺序,但该条目不被优先淘汰(`editor-image-preview/image-zoom.spec.tsx`)
- Markdown 移到别的组:缓存着的切模式 / 守位锚点随像素滚动一并交给目标组,源组不留(第 340 轮:此前源组留着旧锚点 ——
  且挂着的 Milkdown 卸载时 tab 已不在本组仍记锚点,见 `markdown-mode-position` —— 移走再移回时像素按转交值恢复后,下一帧被
  旧锚点守回第一次移走前的位置;VSCode 移动编辑器视图状态跟着编辑器走)
- 移到别的组时目标组名下原有的状态(锚点 / 像素滚动 / CodeMirror 状态 / 图片)先清掉,只留源编辑器转交来的;源组 Milkdown 挂着时
  锚点已在挂载时取走、没有可转交的,目标组也不留旧锚点(第 341 轮;VSCode moveEditor 以被移动编辑器的 options.viewState 打开,
  覆盖目标组的旧记录)
- 在一个组关掉 tab、文件仍开在别的组 → 丢弃**本组**的视图状态(按组 + tab 判断,不是「文件在任一组还开着就都留」)。第 341 轮:
  此前本组的旧锚点 / 像素滚动留着,之后把同一文件从别的组移回本组,先显示转交来的位置,下一帧被旧锚点拉回关闭前的位置(组 2 滚到 4000
  移回 → 1500;组 2 停在 0 移回 → 1500)。会话恢复时为尚未建出的组回填的状态与「任意组」条目仍按文件是否开着判断。刻意差异:VSCode
  默认(`workbench.editor.restoreViewState`)关闭后仍按组保留,在该组再打开时恢复;Continuo 沿用「关闭 tab 即丢弃」契约(见
  `editor-view-state`),在该组再打开回退到别的组的状态,⇧⌘T 重新打开仍按最近关闭栈里记下的视图状态恢复(`editor-reopen-closed`)
- 拆分取源组:组 2 比组 1 后写入,从组 1 拆出的组 3 是组 1 的缩放;源组未缩放过而别的组缩放过 → 新组适应;代码编辑器从挂着的组 1
  拆出 → 新组光标在组 1 的位置(不是别的组后存的),不带撤销历史

### 视口跟随(未布局的视图)
- 视图带初始滚动创建、尚未布局(所在面板隐藏 / 未显示,scrollDOM 高 0)时写快照 → 记初始滚动的首行,而不是「滚在顶部」
- 已布局时滚动过、随后被隐藏 → 记隐藏前的位置
- 顶部可见行按滚动位置扣掉内容区上内边距计算(部分可见的那一行即首行)

### 折叠
- 写快照带上折叠区域;恢复时把仍可原样折叠的区域折叠
- 区间越界 / 该处已不可折叠(文件在外部改过)→ 丢弃该项,不抛
- schema:`folds` 超上限 / 畸形 / `group` 不是组 id → 读写都拒

## 端到端
- `tests/e2e/editor-view-state-groups-restart.spec.ts`:⌘\ 拆分后两组各自光标 → 连续两次重启各组都恢复且光标在视口内;
  ⌥⌘[ 折叠后重启,折叠仍在
- `tests/e2e/markdown-move-group-scroll.spec.ts`:Markdown 编辑 / 预览 tab 移到下一组、滚动、移回上一组(含主窗组 ↔ popout
  子窗组往返),逐帧采样不跳回第一次移走前的位置
- `tests/e2e/editor-image-preview.spec.ts`:图片 300% 滚到 (100, 80) 后拆分 / 移到下一组,目标组保持比例与滚动;小图 300% 拆分后
  源组回适应,新组切走切回仍 300%

### 组换 id(`reconcile-rename.spec.ts`,边界审计第 178 轮)
- 会话里的组没有对应面板、搬到 dock 里空闲的编辑器面板(`reconcileEditorGroupsWithDock` 用新 id 重建组)→ 按组记的视图状态与查找部件状态
  随之迁到新 id(`renameEditorViewStateGroups`);此前旧 id 一消失即被丢弃,该组光标回到默认、再写快照也没有这条。
- `reconcile-rename-group-mru.spec.ts`(第 179 轮):换 id 时组 MRU 里的旧 id 原位换成新 id(此前换 id 的组掉到 MRU 末尾,关闭活动组后接替的组不对)。
