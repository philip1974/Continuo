# 清除最近打开 / 编辑器历史 / 命令历史(隐私)

行为契约:**用户能一次清掉 Continuo 记下的「最近打开」文件夹与文件、编辑器历史、命令面板的最近使用命令**(此前「打开最近」只能
逐条删,⌘P 最近文件与最近命令无从清除)。对齐 VSCode 三条命令(`src/vs/workbench/browser/parts/editor/editorActions.ts`
`ClearRecentFilesAction` / `ClearEditorHistoryAction`、`src/vs/workbench/contrib/quickaccess/browser/commandsQuickAccess.ts`
`ClearCommandHistoryAction`),都先确认再清。

## 行为

1. **命令**(命令面板可搜到,三语标题):
   - `workbench.action.clearRecentFiles`「清除最近打开…」(分类「文件」):全局「最近打开」文件夹列表(main 锁内写盘清空并广播
     `explorer:recent-changed`,所有窗口同步,见 `recent-roots-cross-window`)+ Quick Open 的最近文件(localStorage
     `continuo:quick-open:recent`)。= VSCode `workspacesService.clearRecentlyOpened()` + `historyService.clearRecentlyOpened()`。
   - `workbench.action.clearEditorHistory`「清除编辑器历史记录」:Quick Open 最近文件 + 最近关闭的编辑器(⇧⌘T 栈)+ 后退 / 前进
     栈。= VSCode `historyService.clear()`。不动「最近打开」文件夹列表与命令历史。
   - `workbench.action.clearCommandHistory`「清除命令历史记录」:命令面板「最近使用」(本窗立即清空,删掉 localStorage
     `continuo:command-palette:recent`,别的窗口经 storage 事件同步为空)。不动其它历史。
2. **先确认**:执行命令只弹确认框(VSCode 文案:「是否要清除所有最近打开的文件和文件夹?」/「…最近打开的编辑器的历史记录?」/
   「…最近使用的命令的历史记录?」,正文「此操作不可逆!」,主按钮「清除」);取消 / Esc 什么都不清;确认才清。确认框画在
   触发命令的窗口(popout 子窗里触发 → 画在子窗,同选择器)。
3. **入口**:
   - 文件菜单「打开最近的文件夹…」「重新打开已关闭的编辑器」之后的「清除最近打开…」(VSCode:文件 ▸ 打开最近 子菜单末项
     `z_clear` 组;Continuo 的「打开最近」不是子菜单,放在同组末尾)。
   - 「打开最近」选择器(⌃R)底部的「清除最近打开…」按钮:关闭选择器并弹同一个确认框。

## 刻意差异

- 确认框初始焦点在「取消」(Continuo `ConfirmDialog` 对不可恢复的破坏性操作的约定;VSCode 对话框默认聚焦主按钮)。
- 「清除命令历史记录」总是确认(VSCode 在 `workbench.commandPalette.history` 设为 0 时直接返回;Continuo 无此设置)。
- VSCode 的「打开最近」Quick Pick 没有清除按钮(只有逐条 ×);按审计要求在选择器底部加入口。

## 规范

- `clear-history.spec.tsx`:三条命令的 id / 标题 / 三语;确认前不清、取消不清、确认后各清各的;「打开最近」底部按钮;
  文件菜单项与 `MENU_COMMAND_IDS`。
- `recent-roots-cross-window/main-touch.spec.ts`、`renderer-sync.spec.ts`:`explorer:clear-recent` 锁内清空并广播、陈旧窗口
  落盘不写回;`clearRecentRoots` 本窗立即清空、失败有反馈。
- e2e `tests/e2e/clear-recent-history.spec.ts`:「打开最近」底部按钮 → 取消不清;确认后「打开最近」为空、盘上 recentRoots 清空、
  Quick Open 最近文件存储键删除而最近命令保留;执行「清除命令历史记录」确认后最近命令存储键删除。多窗口同步由
  `recent-roots-cross-window`(main 广播)与 localStorage storage 事件保证。
