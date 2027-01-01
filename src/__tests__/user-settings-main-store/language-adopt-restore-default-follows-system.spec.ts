// @vitest-environment jsdom
// BDD: user-settings-main-store / 语言「恢复默认」= 跟随系统语言:恢复默认后正常退出(设置页先删 general.language 再推 main 系统语言,
// settings.json 较新),之后系统语言变了,下次启动界面跟随新系统语言,不把旧系统语言钉成显式覆盖。与恢复默认后又改过别的设置
//(user-settings.json 较新)结论一致,不取决于两份文件谁的 mtime 新。VSCode 依据:未设 locale 时显示语言跟随 OS。(边界审计第 280 轮)
import { readFile, utimes } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';

const h = vi.hoisted(() => ({ dir: '', sys: 'en-US' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir, getLocale: () => h.sys } }));

import {
  _resetUserSettingsForTest,
  adoptNewerLocale,
  loadUserSettings,
  updateUserSettings,
} from '../../../electron/main/services/user-settings.service';
import {
  _resetSettingsForTest,
  commitSetLocaleGen,
  getCurrentLocale,
  getSystemDefaultLocale,
  loadSettings,
  setCurrentLocale,
} from '../../../electron/main/services/settings.service';
import { isLocale } from '../../../electron/shared/i18n-types';

const tmp = setupTempDirs();
const userSettingsFile = (): string => path.join(h.dir, 'user-settings.json');
const localeFile = (): string => path.join(h.dir, 'settings.json');

// 同 electron/main/index.ts 启动顺序
async function boot(): Promise<void> {
  _resetUserSettingsForTest();
  _resetSettingsForTest();
  await Promise.all([loadSettings(), loadUserSettings()]);
  const adopt = await adoptNewerLocale(getCurrentLocale(), getSystemDefaultLocale(), localeFile());
  if (adopt !== null && isLocale(adopt)) commitSetLocaleGen(await setCurrentLocale(adopt));
}

// 真实顺序里 settings.json 后写;粗粒度 mtime 的文件系统上两次写可能同一时刻,显式拉开保证确定
async function localeFileWrittenLast(): Promise<void> {
  const older = new Date(Date.now() - 60_000);
  await utimes(userSettingsFile(), older, older);
  await utimes(localeFile(), new Date(), new Date());
}

beforeEach(async () => {
  h.dir = await tmp.make('language-adopt-restore-default-');
  h.sys = 'en-US';
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

it('恢复默认后正常退出、系统语言改成中文 → 启动跟随中文,general.language 仍无覆盖', async () => {
  await boot();
  await updateUserSettings('settings', { 'general.language': 'zh' }, []);
  await setCurrentLocale('zh');
  // 恢复默认:设置页先删覆盖、写入落定后推系统语言给 main(LanguageFromSettings reconcile)
  await updateUserSettings('settings', {}, ['general.language']);
  await setCurrentLocale('en');
  await localeFileWrittenLast();
  h.sys = 'zh-CN';

  await boot();

  expect(JSON.parse(await readFile(userSettingsFile(), 'utf8'))).toEqual({});
  expect(getCurrentLocale()).toBe('zh');
});
