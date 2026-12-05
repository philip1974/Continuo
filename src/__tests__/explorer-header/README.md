# ExplorerHeader(FolderTree 顶部 Header)

行为契约:**显示当前 root 的 basename(title 完整路径)。hover 显示新建文件… / 新建文件夹… /
刷新资源管理器 / 在资源管理器中折叠文件夹 IconButton 条(对应 prop callback 才渲染)。⋯ 溢出菜单(常驻)
含全部展开 / 最近打开列表 / 切换文件夹 / 关闭文件夹。**

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Explorer/ExplorerHeader.tsx` | UI |
| `src/stores/workspace.store.ts` | recentRoots / setRoot |

## 关键行为

### 标题

- 显示 basename(root)
- title 属性是完整 root

### Hover 工具条

- 显示时机(第 301 轮 B 组;VSCode `paneview.css` `.pane:hover` / `.pane:focus-within > .pane-header .actions`):悬停整个资源管理器
  视图(含树行)或焦点在视图内任意处时显示,鼠标在视图外且焦点不在视图内时隐藏(opacity 0,仍可 Tab 到,获焦即显示)。`group` 在
  FolderTree 根,操作条用 `group-hover` / `group-focus-within`(`explorer-header.spec.tsx`、`explorer-tree/folder-tree-keyboard.spec.tsx`;
  e2e `explorer-header-actions.spec.ts`「悬停树行 / 焦点在树内」)。大纲分区同规则(见 markdown-outline)
- onNewFile 缺 → 不渲染
- onNewFile 提供 → IconButton aria-label='新建文件…',点击调 fn
- 同样 onNewDir / onRefresh / onCollapseAll
- 按钮名称 / 悬停提示与命令面板、右键菜单同名(VSCode 资源管理器标题栏 action):「新建文件…」「新建文件夹…」「刷新资源管理器」
  「在资源管理器中折叠文件夹」(en New File… / New Folder… / Refresh Explorer / Collapse Folders in Explorer;ko 新 파일… /
  새 폴더… / 탐색기 새로 고침 / 탐색기에서 폴더 축소),三语与 `commands.explorer.*.title` 一致

### ⋯ 菜单

- 默认 menuOpen=false
- 点击 ⋯ → 切换 menuOpen
- menuOpen=true → role=menu 渲染
- ⋯ 按钮名称「更多操作…」(en More Actions… / ko 기타 작업…,同大纲 / 设置与 VSCode 视图标题栏溢出按钮);菜单项与同概念其它处同名:
  「全部展开」= 搜索命令 Expand All、「关闭文件夹」= 主菜单 / 命令 Close Folder、「打开最近的文件夹」分组标题 = 欢迎页 Open Recent
  (en Title Case;「切换文件夹…」en Switch Folder…)
- 「全部展开」disabled=!onExpandAll;点击 → onExpandAll() + 关菜单
- 「切换文件夹…」点击 → fs.selectDirectory + setRoot
- 「关闭文件夹」点击 → setRoot(null) + 关菜单
- 文档 pointerdown 在 wrap 外 → 关菜单

### 最近打开

- recentOthers = recentRoots 排除当前 root
- 空 → 不渲染「打开最近的文件夹」分组
- 菜单项只显示 basename,名称「名称，父路径」(以可见文字开头,WCAG 2.5.3;父路径区分同名目录)
- 非空 → 列出每条,点击即关菜单(焦点还原),再经 `openRecentRootOrNotify` 用 listDir 校验:可读 → setRoot(path);不可读 → 报错且不切换(提示带文件夹名:「无法读取「名称」：原因」,同资源管理器读目录失败;在新窗口打开同);
  目录已不存在(`FS_NOT_FOUND` / `WORKSPACE_NOT_FOUND`)→ 不弹 toast,询问「路径“x”不存在。要从最近打开列表中删除它吗?」
  [删除] [取消](VSCode 同款),删除走 `forgetRecentRoot`
