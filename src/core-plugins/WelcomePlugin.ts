// 内置欢迎页(VSCode welcomeGettingStarted 的轻量版):注册 'welcome' 面板类型、命令「帮助: 欢迎」(workbench.action.openWalkthrough,
// VSCode 同 id,命令面板 + 帮助菜单)与设置 workbench.startupEditor。启动时是否打开见 panels/Welcome/startup-editor。
// BDD: src/__tests__/welcome-page/

import { lazy } from 'react';
import { Plugin } from '@/plugins/Plugin';
import { lazyPanel } from '@/lib/lazy-panel';
import { WORKBENCH_STARTUP_EDITOR } from '@/plugins/settings/core-setting-specs';
import { OPEN_WELCOME_COMMAND_ID, openWelcomePage, WELCOME_PANEL_TYPE } from '@/panels/Welcome/startup-editor';

const WelcomePage = lazy(() => import('@/panels/Welcome/WelcomePage').then((m) => ({ default: m.WelcomePage })));

export default class WelcomePlugin extends Plugin {
  onload(): void {
    this.registerPanel({
      type: WELCOME_PANEL_TYPE,
      title: 'Welcome',
      titleKey: 'panels.welcome.title',
      factory: lazyPanel(WelcomePage),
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
