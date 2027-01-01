// @vitest-environment jsdom
// BDD: user-settings-main-store / user-settings.json 是指向 dotfiles 仓库的符号链接,但目标文件暂时不存在(仓库切到没有该文件的分支 /
// 被删)→ 首次写入时创建目标文件,链接本身保持不变。VSCode:写 settings.json 按路径打开('w')跟随链接,在链接指向处创建文件;
// 此前 realpath 报 ENOENT 后按链接自身路径原子写,rename 把链接换成普通文件,之后的修改不再进 dotfiles。(边界审计第 369 轮)
import { lstat, mkdir, readFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));

import { _resetUserSettingsForTest, loadUserSettings, updateUserSettings } from '../../../electron/main/services/user-settings.service';

const tmp = setupTempDirs();
const fileOf = (): string => path.join(h.dir, 'user-settings.json');

beforeEach(async () => {
  h.dir = await tmp.make('settings-dangling-link-');
  _resetUserSettingsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('指向不存在文件的符号链接', () => {
  it.skipIf(process.platform === 'win32')('写入在链接目标处创建文件,链接保持不变', async () => {
    const target = path.join(h.dir, 'dotfiles', 'continuo-settings.json');
    await mkdir(path.dirname(target));
    await symlink(target, fileOf());
    await loadUserSettings();

    await updateUserSettings('settings', { 'editor.fontSize': 18 }, []);

    expect((await lstat(fileOf())).isSymbolicLink()).toBe(true);
    expect(JSON.parse(await readFile(target, 'utf8'))).toEqual({ 'editor.fontSize': 18 });
  });
});
