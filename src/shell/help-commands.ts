// 帮助类命令(VSCode 同名命令,f1: true 进命令面板):帮助: 文档(workbench.action.openDocumentationUrl)/ 显示发行说明
//(update.showCurrentReleaseNotes)/ 报告问题…(workbench.action.openIssueReporter)/ 关于(workbench.action.showAboutDialog)。
// 与应用菜单「帮助」同一动作:经 window:help-action 交给 main —— 链接是 main 的常量(只放行 https),renderer 只选动作、不传 URL;
// 关于 = 模态于本窗口的「关于」对话框。VSCode 发行说明的类别是产品名、报告问题打开内置的问题报告器,这里统一归「帮助」、
// 报告问题打开仓库的 Issues 页(同菜单)。WindowPlugin 注册。
// BDD: src/__tests__/help-commands/

import { coApi } from '@/lib/co-api';
import { notifyFailure } from '@/notifications/notify-thrown-error';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import type { HelpAction } from '../../electron/shared/window-channels';

async function runHelpAction(action: HelpAction): Promise<void> {
  const r = await coApi.window.helpAction(action);
  if (!r.ok) notifyFailure(r);
}

const HELP_COMMANDS: readonly { readonly id: string; readonly action: HelpAction; readonly title: string; readonly titleKey: string }[] = [
  { id: 'workbench.action.openDocumentationUrl', action: 'documentation', title: 'Documentation', titleKey: 'commands.help.documentation.title' },
  { id: 'update.showCurrentReleaseNotes', action: 'releaseNotes', title: 'Show Release Notes', titleKey: 'commands.help.release_notes.title' },
  { id: 'workbench.action.openIssueReporter', action: 'reportIssue', title: 'Report Issue…', titleKey: 'commands.help.report_issue.title' },
  { id: 'workbench.action.showAboutDialog', action: 'about', title: 'About', titleKey: 'commands.help.about.title' },
];

export function helpCommandSpecs(): CommandSpec[] {
  return HELP_COMMANDS.map((c) => ({
    id: c.id,
    title: c.title,
    titleKey: c.titleKey,
    category: 'Help',
    categoryKey: 'commands.help.category',
    fn: () => runHelpAction(c.action),
  }));
}
