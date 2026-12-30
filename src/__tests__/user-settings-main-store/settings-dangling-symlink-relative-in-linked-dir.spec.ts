// @vitest-environment jsdom
// BDD: user-settings-main-store / user-settings.json 链到 dotfiles 里的另一个链接,后者用相对路径 `../settings.json` 指向尚不存在的文件,
// 而它所在的目录是经目录链接访问的(~/.config/continuo → ~/dotfiles/continuo 这类)。首次写入应在系统沿链接解析到的位置创建文件,之后经
// user-settings.json 能读回。VSCode:按路径 'w' 打开由系统解析链接,`..` 相对链接所在的真实目录;此前按字面路径拼接,`..` 跨过了
// 目录链接,文件建到别处,链接仍悬空,写入报成功,重启后设置丢失。(边界审计第 370 轮)
import { mkdir, readFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));

import { _resetUserSettingsForTest, loadUserSettings, updateUserSettings } from '../../../electron/main/services/user-settings.service';

const tmp = setupTempDirs();
const fileOf = (): string => path.join(h.dir, 'user-settings.json');

beforeEach(async () => {
  h.dir = await tmp.make('settings-dangling-relative-');
  _resetUserSettingsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('经目录链接访问的相对悬空链接', () => {
  it.skipIf(process.platform === 'win32')('写入落在系统解析到的目标处,经设置文件路径能读回', async () => {
    const realRepo = path.join(h.dir, 'volume', 'dotfiles');
    await mkdir(path.join(realRepo, 'continuo'), { recursive: true });
    // ~/.config/continuo 是指向仓库子目录的目录链接;其中的 link 以 `../settings.json` 指向仓库根下尚不存在的文件
    const configAlias = path.join(h.dir, 'config-continuo');
    await symlink(path.join(realRepo, 'continuo'), configAlias);
    await symlink('../settings.json', path.join(realRepo, 'continuo', 'link'));
    await symlink(path.join(configAlias, 'link'), fileOf());
    await loadUserSettings();

    await updateUserSettings('settings', { 'editor.fontSize': 18 }, []);

    const viaLink = await readFile(fileOf(), 'utf8').catch(() => null);
    expect(viaLink).not.toBeNull();
    expect(JSON.parse(viaLink ?? 'null')).toEqual({ 'editor.fontSize': 18 });
    expect(JSON.parse(await readFile(path.join(realRepo, 'settings.json'), 'utf8'))).toEqual({ 'editor.fontSize': 18 });
  });
});
