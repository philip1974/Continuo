// @vitest-environment jsdom
// BDD: user-settings-main-store / 只读且损坏的 user-settings.json 被用户在外部改好(解锁 + 写成合法内容)后,在界面改一次设置 → 直接写回,
//   不得把用户刚改好的合法文件当损坏文件隔离成 .corrupt。
//   场景:启动时文件只读且含非法条目(推迟隔离);运行中用户 chmod 644 并把内容改成合法 JSON;随后在界面改 editor.tabSize。
//   期望:按磁盘新内容重读后合并写回;目录里不出现 user-settings.json.corrupt(文件已不损坏,推迟的隔离应随重读作废)。
//   实际:推迟隔离标记在外部改动触发的重读里没有清掉,首次写入前把好文件改名成 .corrupt。
//   依据:VSCode 只在读到无法解析的 settings.json 时提示 / 不改写,文件修好后按正常文件处理,不会额外留「损坏」副本。(边界审计第 372 轮)
import { chmod, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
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
  h.dir = await tmp.make('settings-corrupt-readonly-fixed-');
  _resetUserSettingsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  await chmod(fileOf(), 0o644).catch(() => undefined);
  vi.restoreAllMocks();
});

describe('只读损坏设置文件在外部被改好后', () => {
  it.skipIf(!canTestReadonly)('首次写入不把改好的文件隔离成 .corrupt', async () => {
    await writeFile(fileOf(), JSON.stringify({ 'editor.fontSize': 14, 'workbench.colorCustomizations': { a: 1 } }));
    await chmod(fileOf(), 0o444);
    await loadUserSettings();

    await chmod(fileOf(), 0o644);
    await writeFile(fileOf(), JSON.stringify({ 'editor.fontSize': 16 }));
    // 确保签名(修改时间)与加载时不同,触发重读
    const later = new Date(Date.now() + 5000);
    await utimes(fileOf(), later, later);
    await updateUserSettings('settings', { 'editor.tabSize': 2 }, []);

    expect(JSON.parse(await readFile(fileOf(), 'utf8'))).toEqual({ 'editor.fontSize': 16, 'editor.tabSize': 2 });
    expect(await readdir(h.dir)).not.toContain('user-settings.json.corrupt');
  });
});
