# 帮助类命令(命令面板)

行为契约:**应用菜单「帮助」里的文档 / 显示发行说明 / 报告问题 / 关于,在命令面板里同样能找到并执行(VSCode 这些都是 f1 命令)。**

## VSCode 参考

- `src/vs/workbench/browser/actions/helpActions.ts` OpenDocumentationUrlAction:`workbench.action.openDocumentationUrl`「帮助: 文档」。
- `src/vs/workbench/contrib/update/browser/update.contribution.ts` ShowCurrentReleaseNotesAction:`update.showCurrentReleaseNotes`
  「显示发行说明」(VSCode 类别是产品名)。
- `src/vs/workbench/contrib/issue/common/issue.contribution.ts`:`workbench.action.openIssueReporter`「帮助: 报告问题…」。
- `src/vs/workbench/browser/actions/windowActions.ts` ShowAboutDialogAction:`workbench.action.showAboutDialog`「帮助: 关于」。

## 模块

| 文件 | 职责 |
|---|---|
| `src/shell/help-commands.ts` | 四条命令(类别「帮助」),经 `coApi.window.helpAction(action)` 执行;WindowPlugin 注册 |
| `electron/main/ipc/window.ipc.ts` | `window:help-action`:只收 `{ action }`(HELP_ACTIONS 枚举),交给 `runHelpAction` |
| `electron/main/index.ts` / `help-links.ts` | 动作 → 菜单同款:固定 https 链接(`openHelpLink` 再校验 https)/ 「关于」对话框(模态于发起窗口) |

## 关键行为

- renderer 只选动作、不传 URL:通道 schema 拒绝未知动作与任何多余字段,链接是 main 里的常量(与菜单共用 `HELP_LINKS`)。
- 关于 = 与菜单同一个原生「关于」对话框(复制 / 确定)。刻意差异:回车 = 「确定」(显式 `defaultId`,按钮顺序按平台调整后仍指向
  「确定」,见 `dialog-parent-window/README.md`),回车不写剪贴板;VSCode 默认按钮是「复制」,回车即复制。
- 刻意差异:四条统一归类「帮助」(VSCode 发行说明归产品名);「报告问题」打开仓库 Issues 页(VSCode 是内置问题报告器),同菜单。
- 三语命令名照 VSCode 中文 / 韩文语言包:文档 / 显示发行说明 / 报告问题… / 关于;문서 / 릴리스 정보 표시 / 문제 보고… / 정보
  (ko VSCode 把 About 译成「에 대한」不成词,用 Continuo 菜单「{name} 정보」的「정보」;报告问题不带 VSCode ko 的「영어로」)。
