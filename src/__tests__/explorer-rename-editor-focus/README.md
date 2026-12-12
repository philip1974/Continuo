# 改名 / 移动正在显示的文件后焦点留在编辑器(VSCode 对齐)

VSCode `editorService.handleMovedFile`:文件被改名 / 移动(含上级文件夹)时以 `preserveFocus: true` 替换被移动的编辑器,同类
窗格复用,DOM 焦点留在编辑器;资源管理器的改名框失焦提交后只选中新项,不抢焦点。

Continuo 的 tab id 即路径,改名后 id 变,编辑器按 key(`activeTab.id`)整体重挂载(撤销历史 / 光标 / 滚动由
`editor-view-state-cache` 迁移,见 `editor-view-state`),焦点随旧视图掉到 body。第 341 轮 B 组:树里 F2 改名正在编辑的文件,
不按回车直接 ⌘1 / 点编辑器正文 → 编辑器获焦约 5ms 后失焦,焦点被资源管理器拉回改名后的新行(随后键入进了树);⌘B → 焦点停在 body。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/EditorPanel.tsx` | 订阅 `onEditorPathChange`:本组显示着的 tab 因 moved 换 id、此刻焦点在本组面板根内 → `keepEditorFocusAcrossRemount` |
| `src/panels/Editor/editor-focus-registry.ts` | `keepEditorFocusAcrossRemount`:新视图就绪后聚焦;兑现时组根所在文档的焦点已在组外 → 不抢;不激活 / 前置窗口 |
| `src/panels/Explorer/tree-config.ts` / `FolderTree.tsx` | 失焦提交的改名不把 DOM 焦点拉回树(见 `explorer-tree` README「行内重命名」) |

## 行为(`rename-keeps-editor-focus.spec.tsx`)

- 焦点在编辑器里、显示着的文件被改名 → 新 id 的编辑器获焦;不激活、不前置窗口(popout 子窗里的组在后台时不被拉到前台,只恢复
  子窗内的 DOM 焦点)
- 改上级文件夹(显示着的文件在其下)→ 同上
- Markdown 编辑模式(Milkdown 异步创建、晚于重挂载登记)→ 新视图就绪后获焦
- 焦点不在该编辑器组里(在资源管理器等)→ 不动焦点;改名后、新视图获焦前用户把焦点移到了组外 → 不抢回
- 改名的是后台 tab(显示着的 tab 不换 id、不重挂载)→ 焦点原样不动
- 路径变更在 store 提交后同步发出,早于 React 重渲染(useSyncExternalStore 同步优先级在微任务里提交),此刻焦点仍在旧视图里

## 刻意差异

- VSCode 复用编辑器控件、焦点从未离开;Continuo 仍按 key 重挂载(视图状态迁移已覆盖撤销 / 光标 / 滚动),只在重挂载后交还焦点。
  Markdown 编辑模式的撤销历史本就不跨实例保留(见 `editor-view-state`),不在本修复范围。

## e2e

`tests/e2e/explorer-rename-editor-focus.spec.ts`:改名框里输入新名后 ⌘1 / 点编辑器正文 / ⌘B → 焦点在编辑器、键入进编辑器;
回车提交 → 焦点仍在树里改名后的新行。
