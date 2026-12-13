// 插件市场安装 / 更新的进行中状态与「从 Git URL 安装」更新入口(BDD: src/__tests__/marketplace-tab/、git-url-install-form/)。
// 不联网:市场索引走 helpers/network-stub.ts 的夹具;更新检查读的远端 manifest 与 plugins:install-from-git 都在测试侧经
// app.evaluate 换成本地桩(install 直接写 userData/plugins,不 clone)。
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { MARKETPLACE_TAB, openSettingsTab, PLUGINS_TAB, SETTINGS_NAV } from './helpers/settings';
import { waitForTestHooks } from './helpers/app-ready';

const ID = 'e2e.fixture-alpha';
const NAME = 'E2E Fixture Alpha';
const INDEX = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/marketplace-index.json'), 'utf8');
const MANIFEST_URL = 'https://raw.githubusercontent.com/e2e-fixture/alpha-plugin/HEAD/manifest.json';
const GIT_URL = 'https://github.com/e2e-fixture/alpha-plugin.git';
const OLD_GIT_URL = 'https://github.com/e2e-fixture/alpha-plugin-old.git';

const CHECK_UPDATES = /^(检查更新|Check for updates|업데이트 확인)$/;
const UPDATE_TO =new RegExp(`^(更新到 v1\\.1\\.0|Update to v1\\.1\\.0|v1\\.1\\.0로 업데이트) — ${NAME}$`);
const UPDATING = new RegExp(`^(更新中…|Updating…|업데이트 중…) — ${NAME}$`);
const UPDATE_DONE = /(已更新到 E2E Fixture Alpha v1\.1\.0 — 已重新加载|Updated to E2E Fixture Alpha v1\.1\.0 — reloaded|E2E Fixture Alpha v1\.1\.0로 업데이트됨 — 다시 로드됨)/;
const OVERWRITE = /^(覆盖并更新|Overwrite and Update|덮어쓰고 업데이트)$/;
const GIT_UPDATED = /(已更新 E2E Fixture Alpha v1\.1\.0 — 已重新加载|Updated E2E Fixture Alpha v1\.1\.0 — reloaded|E2E Fixture Alpha v1\.1\.0 업데이트됨 — 다시 로드됨)/;
const RESTART_HINT = /(重启 Continuo 后加载|restart Continuo|재시작)/i;

const mainJs = (v: string) => `
const { Plugin, React } = globalThis.co;
const h = React.createElement;
export default class Alpha extends Plugin {
  onload() {
    this.addStatusBarItem({ id: 'alpha.sb', side: 'left', render: () => h('span', { 'data-alpha-sb': '${v}' }, 'ALPHA ${v}') });
  }
}
`;

let ud = '';
test.beforeEach(() => {
  ud = mkdtempSync(path.join(tmpdir(), 'continuo-mio-'));
  const dir = path.join(ud, 'plugins', ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id: ID, name: NAME, version: '1.0.0' }));
  writeFileSync(path.join(dir, 'main.js'), mainJs('v1'));
  writeFileSync(path.join(ud, 'plugins', '_enabled.json'), JSON.stringify([ID]));
  // 关掉自动检查更新:启动时的检查会在下面的桩装上之前请求远端 manifest;需要时在市场页手动「检查更新」。
  writeFileSync(path.join(ud, 'user-settings.json'), JSON.stringify({ 'extensions.autoCheckUpdates': false }));
});
test.afterEach(() => {
  rmSync(ud, { recursive: true, force: true });
});

/** 远端 manifest 报 1.1.0;installFromGit 换成本地写盘(可设延迟、记调用)。其余外网请求仍记为被拦。 */
async function stubRemote(app: ElectronApplication, delayMs: number): Promise<void> {
  await app.evaluate(
    async ({ protocol, ipcMain, net }, { index, ud, id, name, main, manifestUrl, delayMs, oldUrl }) => {
      const g = globalThis as unknown as {
        __continuoE2eBlockedRequests?: string[];
        __mioCalls?: { overwrite: boolean }[];
      };
      const blocked = (g.__continuoE2eBlockedRequests ??= []);
      const calls = (g.__mioCalls = [] as { overwrite: boolean }[]);
      const cors = { 'access-control-allow-origin': '*' };
      protocol.unhandle('https');
      protocol.handle('https', (req) => {
        const host = new URL(req.url).hostname;
        if (host === 'localhost' || host === '127.0.0.1') return net.fetch(req, { bypassCustomProtocolHandlers: true });
        if (req.method === 'GET' && req.url.endsWith('/main/index.json')) return new Response(index, { headers: cors });
        if (req.method === 'GET' && req.url === manifestUrl) {
          return new Response(JSON.stringify({ id, name, version: '1.1.0' }), { headers: cors });
        }
        blocked.push(`${req.method} ${req.url}`);
        return Response.error();
      });
      const fs = (process as unknown as { getBuiltinModule: (m: string) => typeof import('node:fs') }).getBuiltinModule('node:fs');
      const h = globalThis as unknown as { __mioHolds?: Record<string, Promise<void>>; __mioLog?: unknown[] };
      const log = (h.__mioLog = [] as unknown[]);
      ipcMain.removeHandler('plugins:install-from-git');
      ipcMain.handle(
        'plugins:install-from-git',
        async (_e, input: { url: string; overwrite?: boolean; expectedId?: string }) => {
          calls.push({ overwrite: input.overwrite === true });
          log.push({ url: input.url, overwrite: input.overwrite === true, expectedId: input.expectedId ?? null });
          if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
          // 旧仓库(oldUrl)里是 1.0.5,其它(市场条目仓库)是 1.1.0。
          const old = input.url === oldUrl;
          await h.__mioHolds?.[old ? 'old' : 'other'];
          const version = old ? '1.0.5' : '1.1.0';
          const dir = `${ud}/plugins/${id}`;
          if (!input.overwrite && fs.existsSync(dir)) {
            return { ok: false, code: 'EEXIST', message: 'exists', details: { id, name, version } };
          }
          // 全新安装(目录不在)时建目录并同 main 记为启用;__mioPerms:写进 manifest 的权限声明(授权弹窗用例)。
          if (!input.overwrite) {
            fs.mkdirSync(dir, { recursive: true });
            const enabledFile = `${ud}/plugins/_enabled.json`;
            const enabled = JSON.parse(fs.readFileSync(enabledFile, 'utf8')) as string[];
            if (!enabled.includes(id)) fs.writeFileSync(enabledFile, JSON.stringify([...enabled, id]));
          }
          const permissions = (globalThis as unknown as { __mioPerms?: string[] }).__mioPerms;
          fs.writeFileSync(`${dir}/manifest.json`, JSON.stringify({ id, name, version, ...(permissions ? { permissions } : {}) }));
          fs.writeFileSync(`${dir}/main.js`, main);
          return { ok: true, data: { id, name, version } };
        },
      );
    },
    { index: INDEX, ud, id: ID, name: NAME, main: mainJs('v2'), manifestUrl: MANIFEST_URL, delayMs, oldUrl: OLD_GIT_URL },
  );
}

/** 让 install-from-git 桩停住(old:旧仓库 OLD_GIT_URL;other:其它仓库),直到调用返回的 release。 */
async function holdInstall(app: ElectronApplication, key: 'old' | 'other'): Promise<() => Promise<void>> {
  await app.evaluate((_e, key) => {
    const h = globalThis as unknown as { __mioHolds?: Record<string, Promise<void>>; __mioRelease?: Record<string, () => void> };
    h.__mioHolds ??= {};
    h.__mioRelease ??= {};
    h.__mioHolds[key] = new Promise<void>((r) => (h.__mioRelease![key] = r));
  }, key);
  return () =>
    app.evaluate((_e, key) => {
      (globalThis as unknown as { __mioRelease: Record<string, () => void> }).__mioRelease[key]!();
    }, key);
}

const installLog = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { __mioLog?: unknown[] }).__mioLog ?? []);

async function launch(delayMs: number): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchContinuo(ud);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await waitForTestHooks(win);
  await stubRemote(app, delayMs);
  return { app, win };
}

const installCalls = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { __mioCalls?: { overwrite: boolean }[] }).__mioCalls ?? []);

async function navTab(win: Page, name: RegExp): Promise<void> {
  await win.getByRole('navigation', { name: SETTINGS_NAV }).getByRole('button', { name }).click();
}

test('卡片更新进行中切到别的设置页再回来:仍显示更新中、不能重复触发,完成结果显示在回来后的页面', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch(4000);
  try {
    await expect(win.locator('[data-alpha-sb="v1"]')).toHaveCount(1, { timeout: 20_000 });
    await openSettingsTab(win, MARKETPLACE_TAB);
    await win.getByRole('button', { name: CHECK_UPDATES }).click({ timeout: 20_000 });
    await win.getByRole('button', { name: UPDATE_TO }).click({ timeout: 20_000 });
    await expect(win.getByRole('button', { name: UPDATING })).toBeVisible();

    await navTab(win, PLUGINS_TAB);
    await navTab(win, MARKETPLACE_TAB);
    const busy = win.getByRole('button', { name: UPDATING });
    await expect(busy).toBeVisible({ timeout: 10_000 });
    await expect(busy).toHaveAttribute('aria-disabled', 'true');
    // aria-disabled 的按钮仍可聚焦 / 点击(重复点击由单飞闸门挡):绕过 Playwright 的「可用」检查真实点一次。
    await busy.click({ force: true });

    // 界面上的结果消息(#root 内);同文本还经常驻播报区(视觉隐藏)播报一次
    await expect(win.locator('#root').getByText(UPDATE_DONE)).toBeVisible({ timeout: 20_000 });
    expect(await installCalls(app)).toEqual([{ overwrite: true }]);
    await expect(win.locator('[data-alpha-sb="v2"]')).toHaveCount(1, { timeout: 20_000 });
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

test('市场底部「从 Git URL 安装」装已在列表、版本不同的插件:确认「覆盖并更新」后覆盖安装并重新加载', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch(0);
  try {
    await expect(win.locator('[data-alpha-sb="v1"]')).toHaveCount(1, { timeout: 20_000 });
    await openSettingsTab(win, MARKETPLACE_TAB);
    const input = win.getByPlaceholder('https://github.com/user/plugin-repo.git');
    await input.fill(GIT_URL);
    await input.press('Enter');

    await win.getByRole('button', { name: OVERWRITE }).click({ timeout: 10_000 });
    const section = win.locator('section').filter({ has: input });
    await expect(section.getByText(GIT_UPDATED)).toBeVisible({ timeout: 10_000 });
    await expect(section).not.toContainText(RESTART_HINT);
    await expect(input).toHaveValue('');
    expect(await installCalls(app)).toEqual([{ overwrite: false }, { overwrite: true }]);
    // 覆盖安装带 expectedId(仓库已换成别的插件时 main 拒,不覆盖别的插件)。
    expect((await installLog(app)).at(-1)).toEqual({ url: GIT_URL, overwrite: true, expectedId: ID });
    await expect(win.locator('[data-alpha-sb="v2"]')).toHaveCount(1, { timeout: 20_000 });
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

const NEWER_INSTALLED = /(已安装更新的版本 v1\.1\.0|v1\.1\.0 is already installed, newer than v1\.0\.5|저장소의 v1\.0\.5보다 최신)/;

test('插件页 Git URL 的覆盖确认待答期间在市场卡片把插件更新到更新版本:回来确认后不降级、明确提示', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch(0);
  try {
    await expect(win.locator('[data-alpha-sb="v1"]')).toHaveCount(1, { timeout: 20_000 });
    const releaseOld = await holdInstall(app, 'old');
    const releaseCard = await holdInstall(app, 'other');
    await openSettingsTab(win, PLUGINS_TAB);
    const input = win.getByPlaceholder('https://github.com/user/plugin.git');
    await input.fill(OLD_GIT_URL);
    await input.press('Enter');

    // 旧仓库 clone 期间切到市场,用卡片把插件更新到 v1.1.0;卡片更新进行中旧仓库 clone 返回 →
    // 此刻已安装仍是 v1.0.0,插件页记下待确认「v1.0.0 → v1.0.5」。
    await navTab(win, MARKETPLACE_TAB);
    await win.getByRole('button', { name: CHECK_UPDATES }).click({ timeout: 20_000 });
    await win.getByRole('button', { name: UPDATE_TO }).click({ timeout: 20_000 });
    await expect(win.getByRole('button', { name: UPDATING })).toBeVisible();
    await releaseOld();
    await releaseCard();
    // 界面上的结果消息(#root 内);同文本还经常驻播报区(视觉隐藏)播报一次
    await expect(win.locator('#root').getByText(UPDATE_DONE)).toBeVisible({ timeout: 20_000 });

    await navTab(win, PLUGINS_TAB);
    const dialog = win.locator('.wm-modal-content');
    await expect(dialog).toContainText('v1.0.0', { timeout: 10_000 });
    await dialog.getByRole('button', { name: OVERWRITE }).click();
    await expect(win.locator('#root').getByText(NEWER_INSTALLED)).toBeVisible({ timeout: 10_000 });
    expect((await installLog(app)).filter((c) => (c as { url: string }).url === OLD_GIT_URL)).toEqual([
      { url: OLD_GIT_URL, overwrite: false, expectedId: null },
    ]);
    expect(JSON.parse(readFileSync(path.join(ud, 'plugins', ID, 'manifest.json'), 'utf8')).version).toBe('1.1.0');
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

const CARD_INSTALL = new RegExp(`^(安装|Install|설치) — ${NAME}$`);
const INSTALLED_MSG = /(已安装 E2E Fixture Alpha v1\.1\.0|Installed E2E Fixture Alpha v1\.1\.0|E2E Fixture Alpha v1\.1\.0 설치됨)/;
const STATE_ENABLED = /^(已启用|Enabled|활성화됨)$/;

/** 未安装 alpha 启动(beforeEach 预装的删掉)。 */
async function launchWithoutAlpha(): Promise<{ app: ElectronApplication; win: Page }> {
  rmSync(path.join(ud, 'plugins', ID), { recursive: true, force: true });
  writeFileSync(path.join(ud, 'plugins', '_enabled.json'), '[]');
  return launch(0);
}

test('市场卡片安装后在插件页卸载,回到市场:卡片回到「安装」,不再显示「已安装 … v1.1.0」', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launchWithoutAlpha();
  try {
    await openSettingsTab(win, MARKETPLACE_TAB);
    await win.getByRole('button', { name: CARD_INSTALL }).click({ timeout: 20_000 });
    await expect(win.locator('#root').getByText(INSTALLED_MSG)).toBeVisible({ timeout: 20_000 });
    await expect(win.locator('[data-alpha-sb="v2"]')).toHaveCount(1, { timeout: 20_000 });

    await navTab(win, PLUGINS_TAB);
    const section = win.locator('[data-plugins-section="user"]');
    await section.locator(`[data-plugin-uninstall="${ID}"]`).click({ timeout: 15_000 });
    await win.locator('.wm-modal-content').getByRole('button', { name: /^(卸载|Uninstall|제거)$/ }).click();
    await expect(section.locator(`[data-plugin-uninstall="${ID}"]`)).toHaveCount(0, { timeout: 15_000 });

    await navTab(win, MARKETPLACE_TAB);
    await expect(win.getByRole('button', { name: CARD_INSTALL })).toBeVisible({ timeout: 15_000 });
    await expect(win.locator('#root')).not.toContainText(INSTALLED_MSG);
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

test('安装需要权限的插件:授权弹窗未答复时卡片不显示「已启用」,授权后显示', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launchWithoutAlpha();
  try {
    await app.evaluate(() => {
      (globalThis as unknown as { __mioPerms?: string[] }).__mioPerms = ['fs'];
    });
    await openSettingsTab(win, MARKETPLACE_TAB);
    await win.getByRole('button', { name: CARD_INSTALL }).click({ timeout: 20_000 });
    const dialog = win.locator('.wm-modal-content');
    const grant = dialog.getByRole('button', { name: /^(授权选中|Grant selected|선택 허용)/ });
    await expect(grant).toBeVisible({ timeout: 20_000 });
    await expect(win.locator('#root').getByText(INSTALLED_MSG)).toBeVisible();
    // 插件已登记进列表(卡片按钮为「已安装」)、激活停在授权上。
    await win.waitForTimeout(1000);
    await expect(win.locator('#root').getByText(STATE_ENABLED)).toHaveCount(0);

    await grant.click();
    await expect(dialog).toHaveCount(0);
    await expect(win.locator('#root').getByText(STATE_ENABLED)).toBeVisible({ timeout: 15_000 });
    await expect(win.locator('[data-alpha-sb="v2"]')).toHaveCount(1, { timeout: 20_000 });
  } finally {
    await closeDiscardingUnsaved(app);
  }
});
