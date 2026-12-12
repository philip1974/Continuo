// 多窗口下语言选回系统默认:所有窗口停在系统语言,user-settings.json 无覆盖、main settings.json 为系统语言。
// 此前非发起窗口先收到 main 的 locale 广播、存储仍是旧值时把旧语言反推回 main,随后删除覆盖到达 → 两窗停在旧语言
//(时序竞争,第 338 轮 A1 6 次 3 次复现)。BDD: src/__tests__/language-cross-window-sync/
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/electron-app';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import { readUserSettingsFile } from './helpers/user-settings-file';

const dirs: string[] = [];
test.afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function openSecondWindow(app: ElectronApplication): Promise<Page> {
  const dir = mkdtempSync(path.join(tmpdir(), 'locale-mw-ws-'));
  dirs.push(dir);
  const next = app.waitForEvent('window');
  // e2e 下应用菜单被禁用,走 macOS open-file 入口开新窗口(同 setting-input-debounce.spec)
  await app.evaluate(({ app: electronApp }, p) => {
    electronApp.emit('open-file', { preventDefault: () => undefined }, p);
  }, dir);
  const page = await next;
  await page.waitForLoadState('domcontentloaded');
  await waitForAppReady(page);
  await waitForTestHooks(page);
  return page;
}

const LANG_TAG: Record<string, string> = { en: 'en', 'zh-CN': 'zh', ko: 'ko' };
const htmlLang = (page: Page) => page.evaluate(() => document.documentElement.lang);
const mainLocale = (userDataDir: string): unknown => {
  try {
    return (JSON.parse(readFileSync(path.join(userDataDir, 'settings.json'), 'utf8')) as { locale?: unknown }).locale;
  } catch {
    return undefined;
  }
};
const run = (page: Page, id: string) => page.evaluate((c) => globalThis.__continuoTest!.executeCommand(c), id);

test('两窗:改成别的语言后用语言选择器选回系统语言 → 两窗都停在系统语言,两处存储一致', async ({
  electronApp,
  window,
  userDataDir,
}) => {
  test.setTimeout(120_000);
  await waitForTestHooks(window);
  const system = LANG_TAG[await htmlLang(window)]!;
  const other = system === 'en' ? 'zh' : 'en';
  const w2 = await openSecondWindow(electronApp);
  await window.bringToFront();

  for (let round = 0; round < 3; round += 1) {
    // A1 复现前置:主窗缩放 / 明暗往返(制造设置广播流量)
    for (const id of [
      'workbench.action.zoomIn',
      'workbench.action.zoomOut',
      'workbench.action.toggleLightDarkThemes',
      'workbench.action.toggleLightDarkThemes',
    ]) {
      expect(await run(window, id)).toBe(true);
    }
    await window.evaluate((l) => globalThis.__continuoTest!.setSettingValue('general.language', l), other);
    for (const p of [window, w2]) await expect.poll(() => htmlLang(p).then((t) => LANG_TAG[t])).toBe(other);

    expect(await run(window, 'workbench.action.configureLocale')).toBe(true);
    const input = window.getByRole('combobox');
    await input.fill(system);
    await input.press('Enter');

    for (const p of [window, w2]) await expect.poll(() => htmlLang(p).then((t) => LANG_TAG[t])).toBe(system);
    // 竞争窗口过后仍停在系统语言(此前会走 other → system → other 并停在 other)
    await window.waitForTimeout(1_000);
    for (const p of [window, w2]) expect(LANG_TAG[await htmlLang(p)]).toBe(system);
    await expect.poll(() => Object.hasOwn(readUserSettingsFile(userDataDir) ?? { 'general.language': 0 }, 'general.language')).toBe(false);
    await expect.poll(() => mainLocale(userDataDir)).toBe(system);
  }
});
