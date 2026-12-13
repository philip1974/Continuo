# 改名 / 移动正在显示的文件后焦点留在编辑器(VSCode 对齐)

VSCode `editorService.handleMovedFile`:文件被改名 / 移动(含上级文件夹)时以 `preserveFocus: true` 替换被移动的编辑器,同类
窗格复用,DOM 焦点留在编辑器;资源管理器的改名框失焦提交后只选中新项,不抢焦点。

Continuo 的 tab id 即路径,改名后 id 变,编辑器按 key(`activeTab.id`)整体重挂载(撤销历史 / 光标 / 滚动由
`editor-view-state-cache` 迁移,见 `editor-view-state`),焦点随旧视图掉到 body。第 341 轮 B 组:树里 F2 改名正在编辑的文件,
不按回车直接 ⌘1 / 点编辑器正文 → 编辑器获焦约 5ms 后失焦,焦点被资源管理器拉回改名后的新行(随后键入进了树);⌘B → 焦点停在 body。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/EditorPanel.tsx` | 订阅 `onEditorPathChange`:本组显示着的 tab 因 moved 换 id、此刻焦点在本组的编辑区(`EDITOR_SURFACE_SELECTOR`:`.cm-content` / `.ProseMirror` / `[data-editor-focus-target]`)→ `keepEditorFocusAcrossRemount` |
| `src/panels/Editor/editor-focus-registry.ts` | `keepEditorFocusAcrossRemount`:新视图就绪后聚焦;兑现时组根所在文档的焦点已在组外 → 不抢;不激活 / 前置窗口;请求按「组 + tab」各占一格(主窗与子窗互不覆盖) |
| `src/panels/Explorer/tree-config.ts` / `FolderTree.tsx` | 失焦提交的改名不把 DOM 焦点拉回树(见 `explorer-tree` README「行内重命名」) |

## 行为(`rename-keeps-editor-focus.spec.tsx`)

- 焦点在编辑器里、显示着的文件被改名 → 新 id 的编辑器获焦;不激活、不前置窗口(popout 子窗里的组在后台时不被拉到前台,只恢复
  子窗内的 DOM 焦点)
- 改上级文件夹(显示着的文件在其下)→ 同上
- Markdown 编辑模式(Milkdown 异步创建、晚于重挂载登记)→ 新视图就绪后获焦
- 焦点不在该编辑器组里(在资源管理器等)→ 不动焦点;改名后、新视图获焦前用户把焦点移到了组外 → 不抢回
- 焦点在组内但不在编辑区(CodeMirror 查找框等)→ 不交还给编辑区:查找面板随复用的状态在新视图里重建时自己聚焦查找框
  (VSCode 控件复用,焦点留在查找框;第 342 轮:此前交还给正文,「查找框」里打的字写进了文件)。查找面板开着、焦点在正文 →
  仍交还给正文
- 同一文件在主窗与 popout 子窗各开着,两边同时重挂载(子窗失焦后其活动元素仍停在编辑器上,也发请求)→ 各自交还本窗焦点,
  互不覆盖(第 342 轮:此前待兑现请求只有一格,子窗的盖掉主窗的,主窗焦点落 body)
- 改名的是后台 tab(显示着的 tab 不换 id、不重挂载)→ 焦点原样不动
- 路径变更在 store 提交后同步发出,早于 React 重渲染(useSyncExternalStore 同步优先级在微任务里提交),此刻焦点仍在旧视图里

## 刻意差异

- VSCode 复用编辑器控件、焦点从未离开;Continuo 仍按 key 重挂载(视图状态迁移已覆盖撤销 / 光标 / 滚动),只在重挂载后交还焦点。
  Markdown 编辑模式的撤销历史本就不跨实例保留(见 `editor-view-state`),不在本修复范围。
- Markdown 编辑模式的查找条在 MilkdownEditor 内、查找状态按 tab id 保留,改名后不迁移:焦点在查找条里时改名后落 body
  (不交还给正文,免得键入写进文件),查找条随重挂载关闭。

## e2e

`tests/e2e/explorer-rename-editor-focus.spec.ts`:改名框里输入新名后 ⌘1 / 点编辑器正文 / ⌘B → 焦点在编辑器、键入进编辑器;
回车提交 → 焦点仍在树里改名后的新行;查找框开着时点查找框 → 焦点留在查找框;点树里另一行 → ↑ 从被点的行走;popout 子窗也开着
该文件 → 主窗点正文后焦点仍在主窗编辑器。
