# macOS 原生集成(Dock / 无窗口菜单 / 系统最近使用 / 标题栏代理图标 / 退出确认)

行为契约:**macOS 上应用与系统的集成点照 VSCode:关光窗口后点 Dock 开新的空白窗口;无窗口时菜单命令有兜底或置灰;「最近打开」
文件夹同步到系统「最近使用」;标题栏代理图标 = 活动编辑器的文件,⌘ 点击 / 右键标题弹逐级路径菜单;终端可设「退出时确认」。**

## 1. 点 Dock 图标(`electron/main/lib/dock-activate.ts`)

- `activate` 且没有可见窗口 → 开一个**新的空白窗口**,与 Dock 菜单 / 文件菜单「新建窗口」同一路径(`runWindowOpen(openWorkspaceWindow)`,
  分配新 windowSeq)。此前写死 `createMainWindow({ windowSeq: 0 })`,重开编号 0 的旧窗口段(旧工作区)。
- 有可见窗口 / 退出已确定 → 不开。VSCode `app.ts`:`if (!hasVisibleWindows) openEmptyWindow({ context: OpenContext.DOCK })`。
- 新窗口沿用刚关掉的最后一个窗口的位置尺寸 / 最大化(VSCode `lastClosedState`,见 `window-state-restore/` README 第 1 条)。
- 退出确认 / 清理期间的 Dock 点击、Dock 菜单、`open-file` 同样经退出闸:确认阶段排到「取消退出」后,退出确定后丢弃
  (见 `dirty-close-confirm/` README「退出期间开新窗口」)。
- 重启恢复上次窗口走启动路径(`restoreStartupWindows`),不受影响;新窗口的 seq 随退出写进 `openWindowSeqs`。

## 2. 无窗口时的应用菜单(`electron/main/app-menu.ts`,仅 macOS)

VSCode `menubar.ts`:`closedLastWindow` 时有 `fallbackMenuHandlers` 的项走兜底,其余命令项 `enabled: false`;窗口数在 0 与非 0 之间变化时重建菜单。

| 菜单项 | 无窗口时 |
|---|---|
| 新建文本文件 ⌘N | 开新窗口,布局就绪后在其中新建无标题文件(main 为新窗口排队命令,renderer `runPendingMenuCommand` 取走执行) |
| 打开最近… | 开新窗口后在其中打开「打开最近」选择器(同上) |
| 打开文件夹… ⌘O | 选定后在新窗口打开(既有) |
| 清除最近打开… | main 直接确认(无父窗口 → 应用级对话框)并清空「最近打开」与系统最近列表 |
| 新建窗口 / 在新窗口中打开文件夹 / 帮助外链 | 照常 |
| 其余命令项(设置、命令面板、新建终端…)、关闭窗口、重新加载 | 置灰 |

- 有窗口或其它平台(关掉最后一个窗口即退出):模板与之前完全一致。
- `window:take-pending-menu-command`:取走发起方窗口排队的命令(取一次即清;窗口关闭时丢弃)。
- e2e 钩子快照带 `enabled`,置灰的项点击返回 false(真实菜单点不到)。

## 3. 系统「最近使用」(`electron/main/services/mac-recent-documents.ts`)

- 「最近打开」文件夹列表每次经 main 变更 / 广播(置顶、移除、清除、按快照打开文件夹)→ 节流 800ms 后整体重写系统列表:
  `clearRecentDocuments`,再取最近的至多 7 个仍存在的文件夹按「最旧 → 最新」`addRecentDocument`(Dock 菜单最新的贴近鼠标)。
  照 VSCode `workspacesHistoryMainService.updateMacOSRecentDocuments`。
- 清除最近打开(菜单 / 选择器 / 命令面板 / 无窗口兜底)→ 立即 `clearRecentDocuments`(VSCode `clearRecentlyOpened`)。
- 只记文件夹:最近文件在各窗口 renderer,main 没有全局最近文件表。
- 从系统最近项 / Dock 菜单选文件夹 → macOS 发 `open-file`,走既有的在新窗口打开(已开着 → 聚焦)。
- `open-file` 的路径不存在(stat 报 ENOENT / ENOTDIR,如文件夹已被删除)→ 不开窗口,先从「最近打开」移除(同 explorer:remove-recent:
  广播、同步系统最近列表),再弹 info 提示「路径「…」不存在。」(只有「确定」;文案同 ⌃R 选到已删除最近项的确认框标题)。照 VSCode
  `windowsMainService` `doExtractPathsFromAPI`(提示)/ `doResolveFilePath`(`removeRecentlyOpened`)。无权限 / 失联网络盘等其它
  stat 失败、文件路径 → 照旧静默跳过(VSCode 对任何 stat 失败都移除;路径可能还在,这里不移除)。冷启动前缓冲的 open-file、
  Windows / Linux argv 候选不在此列(照旧跳过)。
- 非 macOS 不写;e2e(`CONTINUO_E2E=1`)不写真实系统列表,调用记到 `globalThis.__continuoRecentDocuments.calls`。

## 4. 标题栏代理图标与路径菜单

- `window:set-represented-filename { path, popoutName? }`:macOS 上对发起方窗口(或它打开的 popout 子窗)`setRepresentedFilename`;
  `path` 须为绝对路径或 `''`;其它平台 no-op。主窗 = TitleBar 显示的磁盘文件(保存冲突差异 tab → 它比较的文件,VSCode 窗口
  标题取差异编辑器修改侧,第 284 轮 B 组;终端等非编辑器面板活动 / 无标题 → `''`);
  popout 子窗 = 子窗自己的活动编辑器(差异 tab 同主窗;`popout-window-titles`,子窗原生标题栏 ⌘ 点击路径菜单由系统提供)。
  VSCode `window.ts updateRepresentedFilename` 按主窗 / 辅助窗各自的活动编辑器。
- 主窗自定义标题栏:标题文字 ⌘ 点击(捕获阶段 mousedown)/ 右键 → `window:show-title-path-menu` → main 用该窗口的代理文件弹原生
  逐级路径菜单:文件在最上,往下逐级是所在目录 … `/`;点一级 = `shell.showItemInFolder`(目录项显示其下一级)。照 VSCode
  `provideCustomTitleContextMenu` / `browserTitlebarPart`。没有代理文件 → 不弹。名字里的 `&` 转义成 `&&`(`unmnemonicLabel`,VSCode
  原生右键菜单 `contextmenuService.ts` 同):原生菜单标签经 Chromium `FixUpWindowsStyleLabel`,否则 `R&D/a&b.ts` 显示成 `RD` / `ab.ts`
  (第 307 轮 B 组)。
- e2e 不弹原生菜单、不打开 Finder:菜单项记到 `globalThis.__continuoTitlePathMenu.last`,`click(i)` 记下要显示的路径。

## 5. 退出 / 关窗前的终端确认(设置项 `terminal.integrated.confirmOnExit`)

- 取值照 VSCode:`never`(默认,行为不变)/ `always`(有终端会话就确认)/ `hasChildProcesses`(有终端在运行 shell 以外的程序才确认)。
- ⌘Q 退出:所有要关的主窗口的终端合并问一次(先于未保存文件确认);关单个窗口:只问该窗口的终端。
- 确认框:标题「是否要终止活动终端会话?」/「是否要终止 N 个活动终端会话?」,detail 逐行列出终端名(运行中的程序名),最多 10 行;
  按钮「终止 / 取消」,默认与 Esc 都是取消。取消 → 中止退出 / 窗口保持打开。
- 终端名(可由 agent 经 MCP 给)、程序名、路径不存在提示里的路径:换行 / 双向控制字符换成「�」(`revealInvisibleChars`,同关窗确认框的
  文件名),不伪造确认文案、不颠倒显示;ZWJ / ZWNJ 保留。
- `window.confirmBeforeClose`(VSCode never / keyboardOnly / always)暂未实现:Electron 能区分 ⌘Q 与菜单点击(VSCode 把应用菜单的
  「退出」换成自定义项,按 click 的 `event.triggeredByAccelerator` 判断 keyboardOnly),需要把 `role: 'quit'` 换成自定义项,留待后续。

## 规范

| 文件 | 覆盖 |
|---|---|
| `dock-activate.spec.ts` | 第 1 条 |
| `menu-no-window.spec.ts` | 第 2 条(菜单模板、排队命令 IPC、renderer 取走执行) |
| `recent-documents.spec.ts` | 第 3 条 |
| `open-file-missing.spec.ts` | 第 3 条(open-file 路径不存在) |
| `title-path-menu.spec.ts` / `title-bar-represented.spec.tsx` | 第 4 条 |
| `terminal-exit-confirm.spec.ts` | 第 5 条 |
| `tests/e2e/macos-native-integration.spec.ts` | 真实 Electron:Dock 激活开新窗口(沿用刚关窗口的位置尺寸)、无窗口菜单、系统最近替身、open-file 路径不存在、代理图标与路径菜单、退出终端确认 |
