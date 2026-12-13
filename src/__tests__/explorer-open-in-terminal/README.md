# explorer-open-in-terminal — Explorer 右键「在终端中打开」

终端 panel 是 per-session id(`terminal-<sessionId>`),只由 `DockReconciler` 依 live session 列表建出。

## 行为契约

- 与 Cmd+T / header 新建同走 `createUserTerminal({ cwd: <目录> })`(COLORFGBG 由 createUserTerminal 按当前主题统一设置,所有新建入口一致):`terminal.create` 带
  `cwd: <目录>, workspaceRoot: <当前 root>`,成功 → `setPendingFocus(<新 session id>)`,由 Reconciler 建
  session-bound 面板并聚焦。
- **不**调通用 `openOrFocusPanel('terminal', ...)`:`getPanel('terminal')` 恒为空,会 addPanel 出 id='terminal'、
  无 `params.sessionId` 的坏面板(TerminalPanelView 自动关闭);布局恢复期间还会被排队重放。
- create 失败(ok:false)→ 错误提示,不请求聚焦;退出闸 `TERMINAL_CREATE_CANCELLED` → 静默(同其它新建入口)。
- **多选**(右键项在选中集中,第 190 轮;VSCode `openInIntegratedTerminal` 用 `getMultiSelectedResources`):每个目录新建一个终端,
  文件取所在目录、同一目录只开一个,按选中顺序在同一同步段内发起(来源一致);每个终端建成后各自 `setPendingFocus`,最后建成的获焦
  (VSCode 激活右键项对应的那个 —— 刻意差异,极简)。同菜单「在 Finder 中显示」多选时逐个显示(VSCode `revealResourcesInOS`)。菜单项本身仍只在
  文件夹上出现(既有)。

## 用例

- `open-in-terminal.spec.tsx`
