# 打开文件…(workbench.action.files.openFile)

行为契约:**没有工作区也能打开单个文件:文件 → 打开文件…、命令面板「文件: 打开文件…」、空编辑区「打开文件」弹出可多选文件的原生
打开对话框,选中的文件在活动编辑器组依次常驻打开。** 对齐 VSCode `workspaceActions.ts` OpenFileAction(`fileDialogService.pickFileAndOpen`)。

## 模块

| 文件 | 职责 |
|---|---|
| `electron/main/ipc/fs.ipc.ts` | `fs:select-files`(`makeSelectFilesHandler`):`openFile` + `multiSelections` 对话框,挂发起窗口,取消 → null |
| `src/panels/Explorer/open-file-dialog.ts` | 命令实现:对话框 → `openDroppedFiles`(与从 Finder 拖文件到编辑区同一条打开路径) |
| `src/panels/Explorer/explorer-commands.ts` | 命令注册(类别「文件」,无默认键) |
| `electron/main/app-menu.ts` | 文件菜单「打开文件…」(在「打开文件夹…」前,VSCode 2_open 组顺序) |

## 关键行为

- 对话框只能由 main 弹出:`fs:select-files` 只收 `{ defaultPath }`(对话框默认位置;其它字段 / 形态一律拒绝),返回的路径只来自
  用户在对话框里的选择 —— renderer 不能借这个通道把任意路径塞进打开流程。
- 默认位置按窗口计算(第 215 轮,此前不给、靠全进程共享的「上次所选位置」):照 VSCode `abstractFileDialogService.defaultFilePath`,
  本窗口最近活动文件(活动编辑器 tab 的文件,否则编辑器历史里最近的一项;无标题 / 未保存搜索编辑器不算)所在目录 → 工作区根 →
  主目录;「打开文件夹…」照 `defaultFolderPath`:工作区根的上级目录 → 最近活动文件所在目录 → 主目录(`src/lib/dialog-default-path.ts`,
  无标题文件另存为共用前者)。main 只认存在的绝对路径,否则主目录(见 `dialog-parent-window/README.md`)。
- 选中多个文件 → 依次常驻打开,第一个打开成功的获焦;打不开的(二进制 / 无权限)照常「打开失败」提示;工作区外的文件同样打开。
- 取消对话框 → 什么都不做;对话框失败 → 提示失败原因。
- 与「打开文件夹」共用原生选择器单飞锁:对话框在途时再次触发不会再弹第二个。
- 键位:VSCode mac 的 ⌘O 是「打开…」(文件和文件夹都可选),Windows / Linux 的 Ctrl+O 是打开文件、打开文件夹是 Ctrl+K Ctrl+O 和弦;
  Continuo 以文件夹为中心、键位模型不支持和弦,⌘O / Ctrl+O 保留给打开文件夹,「打开文件…」不设默认键(快捷键设置里可绑定)。
  mac 菜单因此列「打开文件…」而非 VSCode 的「打开…」。
- 三语:Open File… / 打开文件… / 파일 열기…(VSCode 中文 / 韩文语言包)。
