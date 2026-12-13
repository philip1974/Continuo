// 改语言时写盘失败:界面语言、设置值(user-settings.json)、main settings.json 保持一致(第 339 轮 A1)。
// - user-settings.json 写失败 → 设置值回滚,main / 界面也不切换(此前 main 已切到新语言,与回滚后的设置值长期不一致,
//   随后在语言选择器里选设置页显示的语言也不生效)。
// - main settings.json 写失败 → 回滚到 main 真实语言;它等于系统语言时删除覆盖(此前写成「等于默认」的显式覆盖)。
// 写失败的造法:把目标文件换成非空目录,原子写的 rename 失败(仅在本用例的临时 userData 内)。
// BDD: src/__tests__/language-cross-window-sync/
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/electron-app';
import { waitForTestHooks } from './helpers/app-ready';
import { readUserSettingsFile, USER_SETTINGS_FILE } from './helpers/user-settings-file';

const LANG_TAG: Record<string, string> = { en: 'en', 'zh-CN': 'zh', ko: 'ko' };
const LOCALES = ['en', 'zh', 'ko'] as const;
const uiLocale = (page: Page) => page.evaluate(() => document.documentElement.lang).then((t) => LANG_TAG[t]);
const storedLocale = (page: Page) =>
  page.evaluate(() => globalThis.__continuoTest!.getSettingValue('general.language'));
const setLocale = (page: Page, l: string) =>
  page.evaluate((v) => globalThis.__continuoTest!.setSettingValue('general.language', v), l);
const mainLocale = (userDataDir: string): unknown => {
  try {
    return (JSON.parse(readFileSync(path.join(userDataDir, 'settings.json'), 'utf8')) as { locale?: unknown }).locale;
  } catch {
    return undefined;
  }
};

/** 把 userData 下的文件换成非空目录(之后原子写 rename 失败);返回恢复函数。 */
function blockWrites(userDataDir: string, file: string): () => void {
  const p = path.join(userDataDir, file);
  rmSync(p, { recursive: true, force: true });
  mkdirSync(p);
  writeFileSync(path.join(p, 'keep'), 'x');
  return () => rmSync(p, { recursive: true, force: true });
}

test('user-settings.json 写盘失败:设置值回滚,界面 / main 也不切换;恢复可写后选择器选语言照常生效', async ({
  window,
  userDataDir,
}) => {
  test.setTimeout(90_000);
  await waitForTestHooks(window);
  const system = (await uiLocale(window))!;
  const [first, second] = LOCALES.filter((l) => l !== system) as [string, string];

  await setLocale(window, first);
  await expect.poll(() => uiLocale(window)).toBe(first);
  await expect.poll(() => readUserSettingsFile(userDataDir)?.['general.language']).toBe(first);
  await expect.poll(() => mainLocale(userDataDir)).toBe(first);

  const unblock = blockWrites(userDataDir, USER_SETTINGS_FILE);
  try {
    await setLocale(window, second);
    await expect.poll(() => storedLocale(window)).toBe(first);
    await window.waitForTimeout(2_000);
    expect(await uiLocale(window)).toBe(first);
    expect(await storedLocale(window)).toBe(first);
    expect(mainLocale(userDataDir)).toBe(first);
  } finally {
    unblock();
  }

  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.configureLocale'))).toBe(true);
  const input = window.getByRole('combobox');
  await input.fill(second);
  await input.press('Enter');
  await expect.poll(() => uiLocale(window)).toBe(second);
  await expect.poll(() => storedLocale(window)).toBe(second);
  await expect.poll(() => readUserSettingsFile(userDataDir)?.['general.language']).toBe(second);
  await expect.poll(() => mainLocale(userDataDir)).toBe(second);
});

test('main settings.json 写盘失败且 main 语言 = 系统语言:回滚删除覆盖,不留「等于默认」的覆盖', async ({
  window,
  userDataDir,
}) => {
  test.setTimeout(60_000);
  await waitForTestHooks(window);
  const system = (await uiLocale(window))!;
  const other = LOCALES.find((l) => l !== system)!;
  expect(await storedLocale(window)).toBeUndefined();

  const unblock = blockWrites(userDataDir, 'settings.json');
  try {
    await setLocale(window, other);
    // 等写设置值 → 推 main 被拒 → 回滚走完
    await window.waitForTimeout(2_000);
    expect(await uiLocale(window)).toBe(system);
    expect(await storedLocale(window)).toBeUndefined();
    expect(Object.hasOwn(readUserSettingsFile(userDataDir) ?? {}, 'general.language')).toBe(false);
  } finally {
    unblock();
  }
});
