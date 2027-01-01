// @vitest-environment jsdom
// BDD: user-settings-main-store / 运行中手改设置文件写入旧 id(terminal.fontSize)后,本窗口的下一次修改让 main 重读了文件,
// 但这次修改本身被拒(条目超上限 PAYLOAD_TOO_LARGE)。main 仍把重读到的记录广播出去(各窗口按新 id 显示 20),回复却是失败,
// 于是没有任何窗口把旧 id 迁移掉,旧 id 留在文件里。随后对该设置「恢复默认」:只删新 id 的回复里还带着旧 id,迁移把 20 写回新 id,
// 恢复默认失效。期望:恢复默认后文件里新旧 id 都不在,界面回到默认。
// VSCode 依据:ConfigurationMigrationWorkbenchContribution 在每次 onDidChangeConfiguration(含外部改文件重载)时迁移弃用 id,
// 不取决于触发重载的那次写入是否成功;重置新 id 之后该设置即为默认值。(边界审计第 266 轮)(边界审计第 266 轮)
import { readFile, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';
import { flushUserSettings, uninstallUserSettingsHost } from '../_helpers/fake-user-settings-main';
import type { ContinuoApi } from '../../../electron/preload';
import type { UserSettingsChanged, UserSettingsScopeState } from '../../../electron/shared/user-settings';
import { USER_SETTINGS_ENTRIES_MAX } from '../../../electron/shared/user-settings';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));

import {
  USER_SETTINGS_FILE_NAMES,
  _resetUserSettingsForTest,
  getUserSettingsSnapshot,
  importUserSettings,
  loadUserSettings,
  onUserSettingsChanged,
  updateUserSettings,
} from '../../../electron/main/services/user-settings.service';

type Host = ContinuoApi['userSettings'];

const tmp = setupTempDirs();
const fileOf = (): string => path.join(h.dir, USER_SETTINGS_FILE_NAMES.settings);

/** 一个窗口的 preload:调用真实 main 服务,出入参经 structuredClone(同 IPC)。 */
function realHost(): Host {
  const wrap = async <T>(fn: () => Promise<T>) => {
    try {
      return { ok: true as const, data: structuredClone(await fn()) };
    } catch (err) {
      const e = err as { code?: string; message?: string };
      return { ok: false as const, code: e.code ?? 'IPC_HANDLER_ERROR', message: e.message ?? String(err) };
    }
  };
  return {
    snapshot: () => structuredClone(getUserSettingsSnapshot()),
    update: (scope, set, remove, expect) =>
      wrap(() => updateUserSettings(scope, structuredClone(set), [...remove], expect && structuredClone(expect))),
    importLegacy: (scope, record) => wrap(() => importUserSettings(scope, structuredClone(record))),
    onChanged: (cb: (p: UserSettingsChanged) => void) =>
      onUserSettingsChanged((scope, state: UserSettingsScopeState) => cb(structuredClone({ scope, ...state }))),
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await updateUserSettings('settings', {}, []);
    await flushUserSettings();
  }
}

async function openValuesStore() {
  vi.resetModules();
  const w = globalThis as unknown as { window: { api?: Record<string, unknown> } };
  w.window.api = { ...(w.window.api ?? {}), userSettings: realHost() };
  return import('../../plugins/settings/values-store');
}

beforeEach(async () => {
  h.dir = await tmp.make('legacy-id-failed-write-');
  _resetUserSettingsForTest();
  localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  await settle();
  uninstallUserSettingsHost();
  vi.restoreAllMocks();
});

describe('运行中手改写入旧设置 id、触发重读的那次修改被拒', () => {
  it('之后恢复默认,旧 id 的值不会被迁回新 id', async () => {
    await writeFile(fileOf(), '{}');
    await loadUserSettings();
    const a = await openValuesStore();

    // 外部手改:条目恰好到上限,其中一条是旧 id
    const edited: Record<string, number> = { 'terminal.fontSize': 20 };
    for (let i = 1; i < USER_SETTINGS_ENTRIES_MAX; i++) edited[`ext.key${i}`] = 1;
    await writeFile(fileOf(), JSON.stringify(edited));
    await utimes(fileOf(), 1_700_000_100, 1_700_000_100);

    // 本窗口新增一条 → main 重读外部改动,新增因超上限被拒
    a.useSettingsValuesStore.getState().setValue('editor.fontSize', 15);
    await settle();
    expect(a.useSettingsValuesStore.getState().values['terminal.integrated.fontSize']).toBe(20);

    a.useSettingsValuesStore.getState().reset('terminal.integrated.fontSize');
    await settle();

    const disk = JSON.parse(await readFile(fileOf(), 'utf8')) as Record<string, unknown>;
    expect(disk['terminal.integrated.fontSize']).toBeUndefined();
    expect(disk['terminal.fontSize']).toBeUndefined();
    expect(a.useSettingsValuesStore.getState().values['terminal.integrated.fontSize']).toBeUndefined();
  });
});
