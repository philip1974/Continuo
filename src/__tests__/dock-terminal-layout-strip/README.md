# dock-terminal-layout-strip — 持久化布局剥离终端 panel

## 背景 / 行为契约

终端是真实 dockview panel,`api.toJSON()` 会把它们写进持久化 layout(`explorer.json`
的 `windows[].layout`)。但既有契约是 **「终端不从持久化 layout 恢复」** —— 终端由
`DockReconciler` 依据 live session 列表重建。

旧实现一旦发现持久 layout 含终端就**整体弃用**(`sanitizePersistedDockLayout` 返 `null`),
导致两个缺陷:

1. **误报**:`onReady` 把「含终端」当作恢复失败,弹红色 toast `errors.dock.layout_restore_failed`
   (「面板布局恢复失败;已重置为默认」)。关窗时只要开着终端 = **每次启动必现**。
2. **过度丢弃**:editor 等非终端 panel 的排布被连带重置为默认。

`stripTerminalPanelsFromLayout(layout)` 改为**只摘掉终端 panel + 修补 grid 树**,让非终端
布局正常存活。读端(`sanitizePersistedDockLayout`)与写端(`writeDockLayoutSnapshot`)共用此
helper —— 写端剥离让持久化文件不再携带终端 `sessionId`/`cwd` 陈旧数据,读端剥离兜底处理历史
文件与竞态。

## grid 树为何无需塌缩单子节点 branch

dockview 反序列化(`gridview._deserializeNode`)按**深度自动分配 orientation**(每层
`orthogonal()` 翻转),与子节点数量无关。故单子节点 branch 仍能正确渲染(仅冗余一层嵌套)。
本 helper 只需保证:每个 leaf ≥1 view、每个 branch ≥1 child,并回退悬空的
`activeView`/`activeGroup` —— **不做** branch 塌缩(塌缩 branch→branch 会破坏 orientation 交替)。

## 规范要点

- 无终端 → 返回**原对象**(引用不变,回归友好)。
- leaf 含「editor + 终端」→ 剥终端,`views` 仅剩 editor;若 `activeView` 原指终端 → 回退到首个存活 view。
- leaf 仅含终端 → 整个 leaf 摘除;父 branch 子节点全空 → 父 branch 也摘除。
- **只剪「剥掉终端之后才变空」的 leaf**,空 leaf 的保留只认**存活**(剥离后保留)的 popout:
  - 存活 popout 的 `gridReferenceGroup` 指向的 leaf(原本就空的隐藏引用组,或剥终端后变空的组)保留为空组 ——
    否则 `fromJSON` 时 popout 无锚点,弹窗关闭 / 被拦截时面板无处回归。
  - 原本就空的**可见** leaf(dockview 自身会产生并原样持久化)保留,与无终端时一致。
  - 原本就空的**隐藏** leaf(`visible:false`,只由整组弹出产生)若对应 popout 全是终端被丢弃 → 摘除;
    剥终端后变空的引用组若对应 popout 也被丢弃 → 摘除。(缺陷:旧实现无条件保留,`fromJSON` 恢复成无人显示 /
    移除的隐藏空组或可见空组,每次「整组弹出终端后重启」多积一个。)
- grid 被剪空但 floating / popout 仍有非终端 panel → grid root 保留为空 branch,布局照常持久化。
  (缺陷:默认布局下「+」开终端与 Editor 同组、再弹出 Editor → 旧实现整份返 `null`,重启回默认布局。)
- `panels` map 同步剔除终端条目。
- 悬空 `activeGroup`(指向被摘除的 group,如拆分出的终端组)→ 回退到首个可见、仍有面板的 grid 组,优先剥掉过终端的组
  (第一个终端原先所在的组);没有这样的组(只剩浮动 / popout)才清除。
  (缺陷:旧实现一律清除 → 恢复后没有活动组,`DockReconciler` 重建的第一个终端无参照,dockview 在网格最左新建组,
  拆分终端随后插在它右边:重载前 `[编辑器|终端] [终端]` 重载后变成 `[终端] [终端] [编辑器]`,再重载保持错位。
  回退后第一个终端作为 tab 回到原组、拆分终端回到其右侧,与重载前一致;VSCode 重载后布局原样恢复。)
- `strip-terminal-layout-restore.spec.ts` 用真实 dockview `toJSON` → 剥离 → `fromJSON` → `reconcileTerminalPanels`(hydrate)
  连续两次重载,验证上述拆分布局不变。
- `floatingGroups` / `popoutGroups` 同样过滤 views,丢弃变空的组。
- `tabGroups`(罕见)同步剔除终端 `panelIds`,丢弃变空的 tabGroup。
- grid、floating、popout 三处都没有非终端 panel,或缺 `grid` 无法安全处理 → 返回 `null`(上层静默走默认布局,**不报错**)。
- `strip-terminal-layout-restore.spec.ts`:剥离结果交给真实 dockview `fromJSON` 可恢复(popout 锚点有效、floating 保留)。
- 写端(`writeDockLayoutSnapshot`)strip 返 `null` 时**不**回落原始快照(含终端 sessionId/cwd),而是写空布局
  `{version:1}`;读端 `sanitizePersistedDockLayout` 对既无 `grid` 也无 `panels` 的空布局返 `null` → 默认布局。
  终端绝不进持久化。
- 上层 `onReady`:`sanitize` 返回有效 layout → `fromJSON` 恢复、**不弹** error toast;
  只有真正的 `fromJSON` 抛错(结构损坏)或 `layout.read` reject/`!ok` 才报错(见
  [`dock-layout-restore-feedback`](../dock-layout-restore-feedback/))。
- 写坏的布局(手改 / 旧版):组里列了 `panels` 表里没有的 view,或同一 view 列在多个组 / 同组两次 → 与终端一并剥掉(首次出现的保留),
  其余照常恢复;此前 dockview `fromJSON` 读到 `panels[id]` 为 `undefined` 抛错,整份布局恢复失败、走默认布局并报错
  (`strip-terminal-layout-restore.spec.ts`)。
