// @vitest-environment jsdom
// BDD: user-settings-main-store / 启动对齐语言时 settings.json 存在但读不出(EACCES):main 只是拿系统语言兜底(当前态未知),
// 不得把这个兜底当成「settings.json 较新的语言」写进 user-settings.json、删掉用户显式选的语言(adoptNewerLocale 文档:读盘失败 → 不动)。
// 场景:用户先改别的设置、最后在设置页选中文(先写 general.language 再推 main → settings.json 较新),正常退出;下次启动 settings.json
// 暂时不可读。期望 general.language 仍是 zh。VSCode 依据:argv.json 读不出时只用默认语言显示,不回写用户的 locale 设置。(边界审计第 280 轮)
import { chmod, readFile, utimes } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir, getLocale: () => 'en-US' } }));

import {
  _resetUserSettingsForTest,
  adoptNewerLocale,
  loadUserSettings,
  updateUserSettings,
} from '../../../electron/main/services/user-settings.service';
import {
  _resetSettingsForTest,
  getCurrentLocale,
  getSystemDefaultLocale,
  loadSettings,
  setCurrentLocale,
} from '../../../electron/main/services/settings.service';

const tmp = setupTempDirs();
const userSettingsFile = (): string => path.join(h.dir, 'user-settings.json');
const localeFile = (): string => path.join(h.dir, 'settings.json');

// 同 electron/main/index.ts 启动顺序:两份存储并行读入,再按较新者对齐语言
async function boot(): Promise<void> {
  _resetUserSettingsForTest();
  _resetSettingsForTest();
  await Promise.all([loadSettings(), loadUserSettings()]);
  await adoptNewerLocale(getCurrentLocale(), getSystemDefaultLocale(), localeFile());
}

// 真实顺序里 settings.json 后写;粗粒度 mtime 的文件系统上两次写可能同一时刻,显式拉开保证确定
async function localeFileWrittenLast(): Promise<void> {
  const older = new Date(Date.now() - 60_000);
  await utimes(userSettingsFile(), older, older);
  await utimes(localeFile(), new Date(), new Date());
}

beforeEach(async () => {
  h.dir = await tmp.make('language-adopt-unreadable-');
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  await chmod(localeFile(), 0o644).catch(() => undefined);
  vi.restoreAllMocks();
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'settings.json 读不出 → 用户显式选的语言留在 general.language',
  async () => {
    await boot();
    await updateUserSettings('settings', { 'editor.fontSize': 12 }, []);
    await updateUserSettings('settings', { 'general.language': 'zh' }, []);
    await setCurrentLocale('zh');
    await localeFileWrittenLast();
    await chmod(localeFile(), 0o000);

    await boot();

    expect(JSON.parse(await readFile(userSettingsFile(), 'utf8'))).toEqual({
      'editor.fontSize': 12,
      'general.language': 'zh',
    });
  },
);
