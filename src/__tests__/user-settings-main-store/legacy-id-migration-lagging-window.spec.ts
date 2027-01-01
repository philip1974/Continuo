// @vitest-environment jsdom
// BDD: user-settings-main-store / 运行中手改设置文件写入旧 id(terminal.fontSize)后,各窗口读到都会把迁移发给 main。若某个窗口
// 处理广播滞后(主线程忙),它的迁移(按它读到时的旧记录算出的「写新 id = 20、删旧 id」)会排在别的窗口随后的「恢复默认」之后才到 main,
// 把用户刚恢复默认的值写回来。期望:恢复默认之后,迟到的迁移不再写回(旧 id 已不在文件里,迁移无事可做),文件与各窗口都回到默认。
// VSCode 依据:ConfigurationMigrationWorkbenchContribution 按迁移时的当前配置 inspect 旧 id,旧 id 已不存在就不写;
// 重置新 id 之后该设置即为默认值。(边界审计第 265 轮)(边界审计第 265 轮)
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

/** 处理广播滞后的窗口:hold 期间收到的广播先攒着,release 时按原顺序交给窗口处理。 */
function laggingHost(): { host: Host; hold: () => void; release: () => void } {
  const base = realHost();
  const held: Array<() => void> = [];
  let holding = false;
  const host: Host = {
    ...base,
    onChanged: (cb) =>
      base.onChanged((p) => {
        if (holding) held.push(() => cb(p));
        else cb(p);
      }),
  };
  return {
    host,
    hold: () => {
      holding = true;
    },
    release: () => {
      holding = false;
      for (const deliver of held.splice(0)) deliver();
    },
  };
}

async function openValuesStoreWith(host: Host) {
  vi.resetModules();
  const w = globalThis as unknown as { window: { api?: Record<string, unknown> } };
  w.window.api = { ...(w.window.api ?? {}), userSettings: host };
  return import('../../plugins/settings/values-store');
}

describe('运行中手改写入旧设置 id、另一窗口处理广播滞后', () => {
  it('滞后窗口迟到的迁移不把已恢复默认的值写回', async () => {
    await writeFile(fileOf(), '{}');
    await loadUserSettings();
    const a = await openValuesStore();
    const lag = laggingHost();
    const b = await openValuesStoreWith(lag.host);

    lag.hold();
    await writeFile(fileOf(), '{\n  "terminal.fontSize": 20\n}\n');
    await utimes(fileOf(), 1_700_000_100, 1_700_000_100);
    a.useSettingsValuesStore.getState().setValue('editor.fontSize', 15);
    await settle();
    expect(a.useSettingsValuesStore.getState().values['terminal.integrated.fontSize']).toBe(20);

    a.useSettingsValuesStore.getState().reset('terminal.integrated.fontSize');
    await settle();
    expect(JSON.parse(await readFile(fileOf(), 'utf8'))).toEqual({ 'editor.fontSize': 15 });

    lag.release();
    await settle();

    expect(JSON.parse(await readFile(fileOf(), 'utf8'))).toEqual({ 'editor.fontSize': 15 });
    expect(a.useSettingsValuesStore.getState().values).toEqual({ 'editor.fontSize': 15 });
    expect(b.useSettingsValuesStore.getState().values).toEqual({ 'editor.fontSize': 15 });
  });
});
