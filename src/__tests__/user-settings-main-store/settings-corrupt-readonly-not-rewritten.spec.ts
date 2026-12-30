// @vitest-environment jsdom
// BDD: user-settings-main-store / 只读(chmod 444)的 user-settings.json 内容损坏(顶层不是对象)→ 启动加载时不得绕过只读位把它挪走并写回
// 一个可写的新文件,文件内容与只读权限保持不变。VSCode:只读的 settings.json 不会被改写(写入报 NoPermissions);此前损坏隔离先 rename 走
// 原文件、再原子写抢救结果,只读锁被换成 0600 的普通文件。(边界审计第 370 轮)
import { chmod, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));

import { _resetUserSettingsForTest, loadUserSettings } from '../../../electron/main/services/user-settings.service';

const tmp = setupTempDirs();
const fileOf = (): string => path.join(h.dir, 'user-settings.json');
const canTestReadonly = process.platform !== 'win32' && process.getuid?.() !== 0;

beforeEach(async () => {
  h.dir = await tmp.make('settings-corrupt-readonly-');
  _resetUserSettingsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  await chmod(fileOf(), 0o644).catch(() => undefined);
  vi.restoreAllMocks();
});

describe('只读且损坏的设置文件', () => {
  it.skipIf(!canTestReadonly)('加载时不被改写,内容与只读权限不变', async () => {
    const original = '[1, 2]';
    await writeFile(fileOf(), original);
    await chmod(fileOf(), 0o444);

    await loadUserSettings();

    expect(await readFile(fileOf(), 'utf8')).toBe(original);
    expect((await stat(fileOf())).mode & 0o777).toBe(0o444);
  });
});
