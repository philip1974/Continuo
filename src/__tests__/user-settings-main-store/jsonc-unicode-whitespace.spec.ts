// @vitest-environment jsdom
// BDD: user-settings-main-store / 手改 user-settings.json 时在值之间留下全角空格(U+3000,中文输入法常见)或不换行空格(U+00A0):
// 按 JSONC 照常读入,不算语法错误;之后界面改设置照常写盘。
// 现状:这类空白让 JSON.parse 失败 → 按语法错误处理,本次运行全部设置是默认值,界面上的任何修改都被拒(SETTINGS_FILE_INVALID)。
// VSCode 依据:src/vs/base/common/json.ts 的 isWhitespace 把 NBSP / U+1680 / U+2000–U+200B / U+202F / U+205F / U+3000 / BOM 都算空白,
// isLineBreak 含 U+2028 / U+2029;settings.json 经 ConfigurationModelParser(json.visit)按它解析,这样的文件没有解析错误。(边界审计第 264 轮)
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));

import {
  USER_SETTINGS_FILE_NAMES,
  _resetUserSettingsForTest,
  getUserSettingsSnapshot,
  loadUserSettings,
  updateUserSettings,
} from '../../../electron/main/services/user-settings.service';

const tmp = setupTempDirs();
const fileOf = (): string => path.join(h.dir, USER_SETTINGS_FILE_NAMES.settings);

beforeEach(async () => {
  h.dir = await tmp.make('jsonc-unicode-ws-');
  _resetUserSettingsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('JSONC 空白与 VSCode 一致', () => {
  it.each([
    ['全角空格 U+3000', '\u3000'],
    ['不换行空格 U+00A0', '\u00a0'],
  ])('值之间有%s → 照常读入,界面修改照常写盘', async (_name, ws) => {
    await writeFile(fileOf(), `{\n  "editor.fontSize": 18,${ws}\n  "general.theme": "light"\n}\n`);
    await loadUserSettings();
    expect(getUserSettingsSnapshot().settings.record).toEqual({ 'editor.fontSize': 18, 'general.theme': 'light' });

    await updateUserSettings('settings', { 'editor.wordWrap': 'on' }, []);
    expect(JSON.parse(await readFile(fileOf(), 'utf8'))).toEqual({
      'editor.fontSize': 18,
      'general.theme': 'light',
      'editor.wordWrap': 'on',
    });
  });
});
