// 插件面板的面板焦点根:没有可聚焦控件的插件面板 F6 不跳过 dock、落到面板根(有控件仍落控件);「已禁用」占位按「启用」后
// 焦点交给恢复的面板内容,不掉到 body。BDD: src/__tests__/dock-plugin-panel-placeholder/、keyboard-focus-parity 第 6 条。
// 真实第三方插件(userData/plugins/<id>)经 PluginManager 激活;插件无害:只渲染静态文字 / 一个无动作按钮。
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { openSettingsTab, PLUGINS_TAB } from './helpers/settings';
import { waitForTestHooks } from './helpers/app-ready';

const PLUGIN_ID = 'acme.calm';
const STATIC_TITLE = 'Calm Static';
const DISABLE_ROW = /^(禁用|Disable|비활성) — Acme Calm$/;
const DISABLED_PLACEHOLDER = /(插件「Acme Calm」已禁用|Plugin “Acme Calm” is disabled|'Acme Calm'이\(가\) 비활성화)/;
const ENABLE = /^(启用|Enable|활성)$/;

const MAIN_JS = `
const { Plugin, React } = globalThis.co;
const h = React.createElement;
export default class AcmeCalm extends Plugin {
  async onload() {
    this.registerPanel({ type: 'acme.calm.static', title: '${STATIC_TITLE}', factory: () => h('p', null, 'calm static text') });
    this.registerPanel({ type: 'acme.calm.button', title: 'Calm Button', factory: () => h('button', { type: 'button' }, 'Calm action') });
    this.addCommand({ id: 'acme.calm.openStatic', title: 'Calm open static', fn: () => this.app.dock.openPanel('acme.calm.static') });
    this.addCommand({ id: 'acme.calm.openButton', title: 'Calm open button', fn: () => this.app.dock.openPanel('acme.calm.button') });
  }
}
`;

function seedPlugin(ud: string): void {
  const dir = path.join(ud, 'plugins', PLUGIN_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id: PLUGIN_ID, name: 'Acme Calm', version: '1.0.0' }));
  writeFileSync(path.join(dir, 'main.js'), MAIN_JS);
  writeFileSync(path.join(ud, 'plugins', '_enabled.json'), JSON.stringify([PLUGIN_ID]));
}

async function launch(ud: string): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchContinuo(ud);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await waitForTestHooks(win);
  return { app, win };
}

async function openPluginPanel(win: Page, command: string): Promise<void> {
  // 插件异步激活:命令注册前 executeCommand 返回 false
  await expect.poll(() => win.evaluate((id) => globalThis.__continuoTest!.executeCommand(id), command), { timeout: 15_000 }).toBe(true);
}

const inPart = (win: Page, part: string) =>
  win.evaluate((p) => Boolean(document.activeElement?.closest(`[data-workbench-part="${p}"]`)), part);

let ud = '';
test.beforeEach(() => {
  ud = mkdtempSync(path.join(tmpdir(), 'continuo-ppf-'));
  seedPlugin(ud);
});
test.afterEach(() => {
  rmSync(ud, { recursive: true, force: true });
});

test('没有控件的插件面板:F6 循环进入面板根(不跳过 dock);有控件的插件面板 F6 落到控件', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launch(ud);
  try {
    await openPluginPanel(win, 'acme.calm.openStatic');
    await expect(win.getByText('calm static text')).toBeVisible();
    const root = win.getByRole('region', { name: STATIC_TITLE });
    await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    // 焦点不在任何区域 → F6 先到活动 dock 组:落到插件面板根
    await win.keyboard.press('F6');
    await expect(root).toBeFocused();
    await expect(root).toHaveAttribute('data-panel-focus-root', '');
    await win.keyboard.press('F6');
    await expect.poll(() => inPart(win, 'statusbar')).toBe(true);
    // ⇧F6 从状态栏回到 dock:仍落到面板根,不跳过
    await win.keyboard.press('Shift+F6');
    await expect(root).toBeFocused();

    await openPluginPanel(win, 'acme.calm.openButton');
    const action = win.getByRole('button', { name: 'Calm action' });
    await expect(action).toBeVisible();
    await win.keyboard.press('F6');
    await expect.poll(() => inPart(win, 'statusbar')).toBe(true);
    await win.keyboard.press('Shift+F6');
    await expect(action).toBeFocused();
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

test('「已禁用」占位键盘按「启用」:恢复的面板内容出来后焦点在面板内,不掉到 body', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launch(ud);
  try {
    await openPluginPanel(win, 'acme.calm.openStatic');
    await expect(win.getByText('calm static text')).toBeVisible();
    await openSettingsTab(win, PLUGINS_TAB);
    await win.getByRole('button', { name: DISABLE_ROW }).click();
    await win.locator('.dv-tab').filter({ hasText: STATIC_TITLE }).click();
    const enable = win
      .locator('.dv-content-container')
      .filter({ hasText: DISABLED_PLACEHOLDER })
      .getByRole('button', { name: ENABLE });
    await expect(enable).toBeVisible();
    await enable.focus();
    await win.keyboard.press('Enter');
    await expect(win.getByText('calm static text')).toBeVisible({ timeout: 15_000 });
    await expect(win.getByRole('region', { name: STATIC_TITLE })).toBeFocused();
  } finally {
    await closeDiscardingUnsaved(app);
  }
});
