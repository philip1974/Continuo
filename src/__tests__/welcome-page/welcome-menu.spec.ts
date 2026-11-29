// BDD: welcome-page —— 帮助菜单第一项「欢迎」(VSCode MenubarHelpMenu 1_welcome order 1)。见 ./README.md。
import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';

vi.mock('electron', () => ({ app: { name: 'Continuo' }, BrowserWindow: class {} }));
vi.mock('../../../electron/main/lib/menu-command', () => ({ sendMenuCommand: vi.fn(() => true), runEditUndoRedo: vi.fn() }));

import { appMenuTemplate, type AppMenuActions } from '../../../electron/main/app-menu';
import { MENU_COMMAND_IDS } from '../../../electron/shared/window-channels';
import { OPEN_WELCOME_COMMAND_ID } from '@/panels/Welcome/startup-editor';

type Item = MenuItemConstructorOptions;
const actions: AppMenuActions = { newWindow: vi.fn(), openFolderInNewWindow: vi.fn(), reloadWindow: vi.fn(), openHelpLink: vi.fn(), showAbout: vi.fn() };

describe('帮助菜单「欢迎」', () => {
  it.each([true, false])('isMac=%s:帮助菜单第一项是「欢迎」= 菜单命令 workbench.action.openWalkthrough', (isMac) => {
    const template = appMenuTemplate(((k: string) => k) as never, actions, isMac);
    const help = template.find((m) => m.label === 'menu.help.label')!.submenu as Item[];
    expect(help[0]).toMatchObject({ id: OPEN_WELCOME_COMMAND_ID, label: 'menu.help.welcome' });
    expect(MENU_COMMAND_IDS).toContain(OPEN_WELCOME_COMMAND_ID);
  });
});
