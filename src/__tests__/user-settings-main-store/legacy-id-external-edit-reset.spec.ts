// @vitest-environment jsdom
// BDD: user-settings-main-store / 运行中手改 user-settings.json 写入旧设置 id(terminal.fontSize)后,设置页按新 id
// (terminal.integrated.fontSize)显示该值;此时「恢复默认」必须真的删掉它 —— 文件里不再有旧 id 与新 id,各窗口回到默认。
// 现状:renderer 只删新 id,main 里没有新 id → 无变化;收敛时旧 id 再次迁移成新 id,值又回来,恢复默认静默失效。
// VSCode 依据:ConfigurationMigrationWorkbenchContribution 在 onDidChangeConfiguration(含外部改 settings.json)时把弃用 id
// 迁移到新 id 并删掉旧 id;重置新 id(写 undefined)之后该设置即为默认值。(边界审计第 264 轮)
import { readFile, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';
import { flushUserSettings, uninstallUserSettingsHost } from '../_helpers/fake-user-settings-main';
import type { ContinuoApi } from '../../../electron/preload';
import type { UserSettingsChanged, UserSettingsScopeState } from '../../../electron/shared/user-settings';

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
  h.dir = await tmp.make('legacy-id-reset-');
  _resetUserSettingsForTest();
  localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  await settle();
  uninstallUserSettingsHost();
  vi.restoreAllMocks();
});

describe('运行中手改写入旧设置 id 后恢复默认', () => {
  it('恢复默认删掉该设置:界面回到默认,文件里旧 id 与新 id 都不在', async () => {
    await writeFile(fileOf(), '{}');
    await loadUserSettings();
    const w = await openValuesStore();

    // 应用运行中,用户在外部编辑器里手改文件,写的是旧 id
    await writeFile(fileOf(), '{\n  "terminal.fontSize": 20\n}\n');
    await utimes(fileOf(), 1_700_000_100, 1_700_000_100);
    // 之后在界面改了另一项:main 写入前按磁盘内容重读并广播
    w.useSettingsValuesStore.getState().setValue('editor.fontSize', 15);
    await settle();
    expect(w.useSettingsValuesStore.getState().values['terminal.integrated.fontSize']).toBe(20);

    w.useSettingsValuesStore.getState().reset('terminal.integrated.fontSize');
    await settle();

    expect(w.useSettingsValuesStore.getState().values).toEqual({ 'editor.fontSize': 15 });
    expect(JSON.parse(await readFile(fileOf(), 'utf8'))).toEqual({ 'editor.fontSize': 15 });
  });
});
