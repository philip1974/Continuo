# 读屏结构语义(列表位置 / 只读控件 / 活动栏名称 / dock tab 条 / 地标)

行为契约:**读屏看到的结构与 VSCode 一致:虚拟化列表报得出「第几项,共几项」;只读预览里不出现无作用的编辑按钮;
活动栏按钮名称固定、状态单独表达;dock tab 条是 tablist > tab;地标只有编辑区一个 main。**

## 对照 VSCode(已核实源码)

- `src/vs/base/browser/ui/list/listWidget.ts`(ListAccessibilityProvider):每行 `aria-setsize` = 列表长度、`aria-posinset` = index + 1。
- `src/vs/base/browser/ui/tree/abstractTree.ts`(TreeNodeListAccessibilityProvider):`aria-setsize` = 父节点 `visibleChildrenCount`,
  `aria-posinset` = `visibleChildIndex + 1`,`aria-level` = 深度。搜索结果树(searchResultsView)不覆盖这两项 → 文件行按结果文件数、
  匹配行按所在文件的匹配数计。
- `src/vs/workbench/browser/parts/compositeBarActions.ts` `updateChecked`:活动栏项名称不随选中变化,状态走 `aria-expanded` / `aria-selected`。
- `src/vs/workbench/browser/workbench.ts` `createPart`:只有编辑器 part 是 `role=main`;活动栏 / 侧栏 / 面板 part `role=none`(#114892,
  减少读屏啰嗦),状态栏 `role=status`。

## 行为

1. **虚拟化列表的位置信息**:命令面板 / 快速打开等 picker 的每个 option 带 `aria-setsize`(结果总数)、`aria-posinset`(序号 + 1),
   只挂载可视窗口也不数错。搜索结果树:文件行 `aria-level=1`、`aria-expanded`、setsize = 结果文件数、posinset = 第几个文件;
   匹配行 `aria-level=2`、setsize = 所在文件的匹配数、posinset = 第几处匹配。
2. (CodeMirror 内建文案本地化见 `../editor-find-i18n/`。)
3. **只读 Markdown 预览**:表格的行列句柄(选中 / 拖动 / 对齐 / 删除)与「添加行 / 添加列」按钮不显示、不可 Tab 聚焦、不进无障碍树;
   代码块「复制」保留(语言按钮早已在只读下隐藏,见 `../markdown-editor-style/`)。
4. **活动栏「资源管理器」**:可访问名称固定为「资源管理器 / Explorer / 탐색기」,侧栏开 / 关只体现在 `aria-pressed`;悬浮提示仍是
   「隐藏 / 显示资源管理器 (⌘B)」。同栏搜索 / 运行和调试同样名称固定、状态走 `aria-pressed`。
5. **dock tab 条**:dockview 外层 `.dv-tab`(draggable)与 `.dv-react-part` 包裹层 `role=none`,无障碍树为 tablist > tab;
   面板挪组(dockview 新建外层)后同样处理。拖拽、点击、键盘(roving)不受影响。
6. **地标**:`<main>` 只框 dock 区;活动栏(`role=toolbar`)与资源管理器侧栏(`<aside role="none">`)在 main 之外,侧栏不作
   complementary 地标。

## 刻意差异

- Continuo 的编辑器与终端 / 搜索等面板共用一个 dock,无法只框编辑器组 → main 框整个 dock 区。
- 活动栏是 `role=toolbar` 里的按钮(不是 VSCode 的 tablist > tab),按钮不支持 `aria-selected` → 状态沿用 `aria-pressed`
  (与 design `NavRailButton` 一致),只修「名称随状态翻转」。

## 规范

- `picker-option-position.spec.tsx`:命令面板 option 的 setsize / posinset(滚动窗口、过滤后总数)。
- `search-tree-position.spec.tsx`:搜索结果树文件行 / 匹配行的 level / setsize / posinset / expanded(含滚动窗口)。
- `readonly-table-controls.spec.ts`:只读下隐藏表格句柄的样式契约。
- `activity-bar-name.spec.tsx`:三语名称固定、状态在 aria-pressed、tooltip 说明动作。
- `dock-tablist-children.spec.tsx`:外层 / 包裹层 role=none,挪组后同样。
- `landmarks.spec.tsx`、`sidebar-not-landmark.spec.tsx`:唯一 main 框 dock 区;侧栏不是地标。
- e2e `tests/e2e/screen-reader-structure.spec.ts`:CDP `Accessibility.getFullAXTree` 核对真实 AX 树(第 1 / 3 / 4 / 5 / 6 条)。
