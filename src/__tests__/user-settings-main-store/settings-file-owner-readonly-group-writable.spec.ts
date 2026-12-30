// @vitest-environment jsdom
// BDD: user-settings-main-store / user-settings.json 对文件属主只读、但组或其他人有写位(如 0464 / 0446)→ 当前用户本无权写它,界面修改
// 应失败,文件内容与权限不变。VSCode:写 settings.json 按路径打开写入,系统按属主位拒绝(EACCES),不会改写文件;此前只读判断看
// 「任一写位」,属主无写位时仍走原子写 rename 盖掉文件,内容被改、权限被换成 0600。(边界审计第 370 轮)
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
  h.dir = await tmp.make('settings-owner-readonly-');
  _resetUserSettingsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  await chmod(fileOf(), 0o644).catch(() => undefined);
  vi.restoreAllMocks();
});

describe('属主只读、组可写的设置文件', () => {
  it.skipIf(!canTestReadonly)('界面修改被拒,文件内容与权限不变', async () => {
    const original = '{ "editor.fontSize": 18 }';
    await writeFile(fileOf(), original);
    await chmod(fileOf(), 0o464);
    await loadUserSettings();

    await expect(updateUserSettings('settings', { 'editor.wordWrap': 'on' }, [])).rejects.toBeTruthy();

    expect(await readFile(fileOf(), 'utf8')).toBe(original);
    expect((await stat(fileOf())).mode & 0o777).toBe(0o464);
    expect(getUserSettingsSnapshot().settings.record).toEqual({ 'editor.fontSize': 18 });
  });
});
