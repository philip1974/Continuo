// @vitest-environment jsdom
// BDD: user-settings-main-store / 只读(chmod 444)且含非法条目的 user-settings.json 启动时按只读保留原样;运行中用户恢复写位后在界面改一次设置 →
// 原文件(含被丢弃的非法条目)须先隔离成 user-settings.json.corrupt 再写回,不得不留证据就把非法条目抹掉。可写的损坏文件启动即隔离留证,
// 只读时推迟的隔离在解锁后的首次写入前补上(VSCode 从不静默丢弃 settings.json 里它不认识的条目)。(边界审计第 371 轮)
import { chmod, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));

import {
  _resetUserSettingsForTest,
  loadUserSettings,
  updateUserSettings,
} from '../../../electron/main/services/user-settings.service';

const tmp = setupTempDirs();
const fileOf = (): string => path.join(h.dir, 'user-settings.json');
const canTestReadonly = process.platform !== 'win32' && process.getuid?.() !== 0;

beforeEach(async () => {
  h.dir = await tmp.make('settings-corrupt-readonly-unlocked-');
  _resetUserSettingsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  await chmod(fileOf(), 0o644).catch(() => undefined);
  vi.restoreAllMocks();
});

describe('只读的损坏设置文件解锁后首次写入', () => {
  it.skipIf(!canTestReadonly)('先把原文件隔离成 .corrupt,再写回合法条目与新修改', async () => {
    const raw = JSON.stringify({ 'editor.fontSize': 14, 'workbench.colorCustomizations': { 'editor.background': '#000' } });
    await writeFile(fileOf(), raw);
    await chmod(fileOf(), 0o444);
    await loadUserSettings();

    await chmod(fileOf(), 0o644);
    await updateUserSettings('settings', { 'editor.tabSize': 2 }, []);

    expect(JSON.parse(await readFile(fileOf(), 'utf8'))).toEqual({ 'editor.fontSize': 14, 'editor.tabSize': 2 });
    expect(await readdir(h.dir)).toContain('user-settings.json.corrupt');
    expect(await readFile(`${fileOf()}.corrupt`, 'utf8')).toBe(raw);
  });
});
