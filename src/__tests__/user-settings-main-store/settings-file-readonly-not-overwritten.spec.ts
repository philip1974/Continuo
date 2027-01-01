// @vitest-environment jsdom
// BDD: user-settings-main-store / 用户把 user-settings.json 设成只读(chmod 444 锁住设置)后在界面改设置 → 写入失败并报错,
// 文件内容与只读权限都不变,内存记录不变。VSCode:settings.json 只读时 configurationEditing 写入失败(NoPermissions / 文件只读),
// 不会绕过只读位改写文件;此前原子写在同目录建临时文件再 rename 盖掉只读文件,内容被改、权限被换成 0600(可写),用户的锁定失效。(边界审计第 369 轮)
import { chmod, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));

import {
  _resetUserSettingsForTest,
  getUserSettingsSnapshot,
  loadUserSettings,
  updateUserSettings,
} from '../../../electron/main/services/user-settings.service';

const tmp = setupTempDirs();
const fileOf = (): string => path.join(h.dir, 'user-settings.json');
const canTestReadonly = process.platform !== 'win32' && process.getuid?.() !== 0;

beforeEach(async () => {
  h.dir = await tmp.make('settings-readonly-');
  _resetUserSettingsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  await chmod(fileOf(), 0o644).catch(() => undefined);
  vi.restoreAllMocks();
});

describe('只读的设置文件', () => {
  it.skipIf(!canTestReadonly)('界面修改被拒,文件内容与只读权限不变,内存记录不变', async () => {
    const original = '{ "editor.fontSize": 18 }';
    await writeFile(fileOf(), original);
    await chmod(fileOf(), 0o444);
    await loadUserSettings();

    await expect(updateUserSettings('settings', { 'editor.wordWrap': 'on' }, [])).rejects.toBeTruthy();

    expect(await readFile(fileOf(), 'utf8')).toBe(original);
    expect((await stat(fileOf())).mode & 0o777).toBe(0o444);
    expect(getUserSettingsSnapshot().settings.record).toEqual({ 'editor.fontSize': 18 });
  });
});
