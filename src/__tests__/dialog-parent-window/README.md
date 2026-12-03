# 原生对话框挂在发起窗口上

行为契约:**应用内弹出的原生对话框(选择文件夹、另存为、确认框)模态于发起它的窗口** —— macOS 上是挂在该窗口上的 sheet,
多显示器时出现在用户正在操作的那块屏 / 那个窗口上,不会落到别的屏或其它窗口后面。对齐 VSCode
`src/vs/platform/dialogs/electron-main/dialogMainService.ts`:`showOpenDialog(options, window || BrowserWindow.getFocusedWindow())`,
`showMessageBox` / `showSaveDialog` 同样以发起窗口(缺省获焦窗口)为父;都没有 → 独立对话框。

## 行为

- **「打开文件夹」(renderer 发起,`fs:selectDirectory`)**:挂在发送方主窗上;在该主窗的 popout 子窗里操作(子窗获焦)→
  挂子窗(同另存为 `fs:showSaveDialog` 的 `parentFor`)。发送方不是主窗 → 获焦窗口;也没有 → 独立对话框。
- **菜单「在新窗口打开文件夹…」(⌘O / Dock 菜单)**:挂在获焦窗口上;没有窗口(macOS 关光窗口后)→ 独立对话框。
- 默认位置按窗口计算(VSCode `abstractFileDialogService.defaultFolderPath` / `defaultFilePath`;第 215 轮,此前不给默认位置、
  靠全进程共享的「上次所选位置」,VSCode 无此逻辑,已移除):renderer 发起的随请求带上本窗口算好的候选(见
  `open-file-dialog/README.md`);菜单「在新窗口打开文件夹…」取获焦窗口(popout 子窗算它的主窗)工作区根的上级目录。main 只认存在的
  绝对路径(`lib/open-dialog-default-path.ts`,VSCode `dialogMainService.showOpenDialog` 同样丢掉不存在的),否则主目录(VSCode
  `preferredHome`;刻意差异:VSCode 丢掉后交给系统默认,Electron 43 起那是「下载」目录)。
- **消息框按钮顺序按平台调整**(`lib/message-box.ts` + `lib/message-box-order.ts`,移植 VSCode `dialogMainUtils.ts`
  `massageMessageBoxOptions`;第 215 轮):Linux 取消按钮放第二位后整体倒序(肯定操作最右、为默认)、macOS 15 以下取消放第二位、
  Windows 取消放最后、macOS 15+ 不动;调用方拿到的 `response` 映射回它给的按钮下标(语义不变),主进程所有 `showMessageBox`
  都经它(规范扫描 `electron/main`)。刻意差异:调用方显式给的 `defaultId` 沿用(映射到调整后的位置;VSCode 一律取原第一个按钮),
  不改按钮文字、不补 `noLink` / `title`。
- 其余原生对话框已按发起窗口挂(核实):另存为(`fs/save-dialog.ts`)、关窗「是否保存」、崩溃 / 无响应提示(所属窗口)、
  外链确认 / 关于 / 工作区信任(传入窗口,已销毁 / 没有 → 独立)、开窗失败提示(获焦窗口)。启动时的 MCP 旧配置提示补上
  获焦窗口兜底(启动早期没有窗口 → 独立)。

## 规范

- `dialog-parent-window.spec.ts`
