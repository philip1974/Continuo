// 插件热重载(改写 main.js → 停用 → 重新激活)时焦点不掉到 body:焦点在它的功能区(ribbon)按钮上 → 交回同 id 的新按钮;
// 焦点在它的面板内容里 → 交回面板内容;设置页签按钮(对照,plugin-settings-section)仍交回该页签。
// BDD: src/__tests__/icon-sidebar/、src/__tests__/dock-plugin-panel-placeholder/、src/__tests__/plugin-settings-section/。
// 真实第三方插件(userData/plugins/<id>)经 PluginManager 激活;插件无害:按钮无动作。
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { openSettingsTab, SETTINGS_NAV } from './helpers/settings';
import { waitForTestHooks } from './helpers/app-ready';

const PLUGIN_ID = 'acme.hot';

const mainJs = (version: string): string => `
const { Plugin, React } = globalThis.co;
const h = React.createElement;
export default class AcmeHot extends Plugin {
  onload() {
    this.addRibbonAction({ id: 'acme.hot.ribbon', title: 'Hot Ribbon', icon: h('span', null, 'H'), onClick: () => {} });
    this.addSettingTab({ id: 'acme.hot.tab', title: 'Hot Tab', render: () => h('p', null, 'hot tab ${version}') });
    this.registerPanel({
      type: 'acme.hot.panel',
      title: 'Hot Panel',
      factory: () => h('div', null, h('p', null, 'hot panel ${version}'), h('button', { type: 'button' }, 'hot btn')),
    });
    this.addCommand({ id: 'acme.hot.open', title: 'Hot open panel', fn: () => this.app.dock.openPanel('acme.hot.panel') });
  }
}
`;

let ud = '';
test.beforeEach(() => {
  ud = mkdtempSync(path.join(tmpdir(), 'continuo-hrf-'));
  const dir = path.join(ud, 'plugins', PLUGIN_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id: PLUGIN_ID, name: 'Acme Hot', version: '1.0.0' }));
  writeFileSync(path.join(dir, 'main.js'), mainJs('v1'));
  writeFileSync(path.join(ud, 'plugins', '_enabled.json'), JSON.stringify([PLUGIN_ID]));
});
test.afterEach(() => {
  rmSync(ud, { recursive: true, force: true });
});

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchContinuo(ud);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await waitForTestHooks(win);
  return { app, win };
}

/** 改写 main.js 触发热重载,等新版本的面板内容出来(重新激活完成)。 */
async function hotReload(win: Page): Promise<void> {
  writeFileSync(path.join(ud, 'plugins', PLUGIN_ID, 'main.js'), mainJs('v2'));
  await expect(win.getByText('hot panel v2', { exact: true })).toBeVisible({ timeout: 15_000 });
}

async function openHotPanel(win: Page): Promise<void> {
  // 插件异步激活:命令注册前 executeCommand 返回 false
  await expect
    .poll(() => win.evaluate(() => globalThis.__continuoTest!.executeCommand('acme.hot.open')), { timeout: 15_000 })
    .toBe(true);
  await expect(win.getByText('hot panel v1', { exact: true })).toBeVisible();
}

const activeTag = (win: Page) => win.evaluate(() => document.activeElement?.tagName ?? null);

test('焦点在功能区按钮上热重载 → 焦点交回同 id 的新按钮,不掉到 body', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launch();
  try {
    await openHotPanel(win);
    const ribbon = win.getByRole('toolbar').getByRole('button', { name: 'Hot Ribbon', exact: true });
    await ribbon.focus();
    await hotReload(win);
    await expect(ribbon).toBeFocused();
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

test('焦点在插件面板内的按钮上热重载 → 焦点留在面板内容里,不掉到 body', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launch();
  try {
    await openHotPanel(win);
    await win.getByRole('button', { name: 'hot btn', exact: true }).focus();
    await hotReload(win);
    await expect.poll(() => activeTag(win)).not.toBe('BODY');
    await expect(win.getByRole('button', { name: 'hot btn', exact: true })).toBeFocused();
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

test('对照:焦点在设置页签按钮上热重载 → 焦点交回该页签按钮', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launch();
  try {
    await openHotPanel(win);
    await openSettingsTab(win, /^Hot Tab$/);
    await expect(win.getByText('hot tab v1', { exact: true })).toBeVisible({ timeout: 15_000 });
    const tabButton = win.getByRole('navigation', { name: SETTINGS_NAV }).getByRole('button', { name: /^Hot Tab$/ });
    await tabButton.focus();
    writeFileSync(path.join(ud, 'plugins', PLUGIN_ID, 'main.js'), mainJs('v2'));
    await expect(win.getByText('hot tab v2', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(tabButton).toBeFocused();
  } finally {
    await closeDiscardingUnsaved(app);
  }
});
