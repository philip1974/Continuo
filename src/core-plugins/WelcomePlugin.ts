// 内置欢迎页(VSCode welcomeGettingStarted 的轻量版):注册 'welcome' 面板类型、命令「帮助: 欢迎」(workbench.action.openWalkthrough,
// VSCode 同 id,命令面板 + 帮助菜单)与设置 workbench.startupEditor。启动时是否打开见 panels/Welcome/startup-editor。
// BDD: src/__tests__/welcome-page/

import { Plugin } from '@/plugins/Plugin';
import { lazyPanel, preloadableLazy } from '@/lib/lazy-panel';
import { WORKBENCH_STARTUP_EDITOR } from '@/plugins/settings/core-setting-specs';
import { OPEN_WELCOME_COMMAND_ID, openWelcomePage, WELCOME_PANEL_TYPE } from '@/panels/Welcome/startup-editor';

const welcomePage = preloadableLazy(() => import('@/panels/Welcome/WelcomePage').then((m) => ({ default: m.WelcomePage })));
/** 启动预取(main-app:会话没有编辑器 tab、将按 workbench.startupEditor 打开欢迎页时)。 */
export const preloadWelcomePage = welcomePage.preload;

export default class WelcomePlugin extends Plugin {
  onload(): void {
    this.registerPanel({
      type: WELCOME_PANEL_TYPE,
      title: 'Welcome',
      titleKey: 'panels.welcome.title',
      factory: lazyPanel(welcomePage.Component),
      editorArea: true,
    });
    this.addCommand({
      id: OPEN_WELCOME_COMMAND_ID,
      title: 'Welcome',
      titleKey: 'commands.help.welcome.title',
      category: 'Help',
      categoryKey: 'commands.help.category',
      fn: () => openWelcomePage(),
    });
    this.addSettingItem(WORKBENCH_STARTUP_EDITOR);
  }
}
