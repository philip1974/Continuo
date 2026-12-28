// @vitest-environment jsdom
// BDD: user-settings-main-store / 运行中手改设置文件写入旧 id(terminal.fontSize)后,窗口 A 的修改让 main 重读并由 A 迁移。窗口 B
// 主线程忙、广播与回复都滞后,期间 B 自己也发出了一次修改(在途)。A 随后对该设置「恢复默认」。B 恢复后先处理到那条带旧 id 的旧广播,
// 此刻 B 有在途写入,于是按旧记录把迁移(写新 id = 20、删旧 id)发给 main,把用户刚恢复默认的值写回。
// 期望:恢复默认之后迟到的迁移不再写回,文件与两个窗口都没有 terminal.integrated.fontSize。
// VSCode 依据:ConfigurationMigrationWorkbenchContribution 按迁移时的当前配置 inspect 旧 id,旧 id 已不存在就不写;
// 重置新 id 之后该设置即为默认值。(边界审计第 267 轮)(边界审计第 267 轮)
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

/** 主线程忙的窗口:hold 期间收到的广播与写入回复先攒着,release 时按到达顺序交给窗口处理。 */
function laggingHost(): { host: Host; hold: () => void; release: () => void } {
  const base = realHost();
  const held: Array<() => void> = [];
  let holding = false;
  const host: Host = {
    ...base,
    update: async (scope, set, remove, expect) => {
      const r = await base.update(scope, set, remove, expect);
      if (!holding) return r;
      return new Promise((resolve) => held.push(() => resolve(r)));
    },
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

describe('运行中手改写入旧设置 id、另一窗口滞后且自己有在途写入', () => {
  it('滞后窗口按旧广播迟到的迁移不把已恢复默认的值写回', async () => {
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

    // B 在滞后期间也改了一项(回复同样滞后,B 有在途写入)
    b.useSettingsValuesStore.getState().setValue('editor.tabSize', 2);
    await settle();

    a.useSettingsValuesStore.getState().reset('terminal.integrated.fontSize');
    await settle();
    expect(JSON.parse(await readFile(fileOf(), 'utf8'))).toEqual({ 'editor.fontSize': 15, 'editor.tabSize': 2 });

    lag.release();
    await settle();
    await vi.waitFor(async () => {
      await settle();
      expect(b.useSettingsValuesStore.getState().values['editor.tabSize']).toBe(2);
    });
    await settle();

    expect(JSON.parse(await readFile(fileOf(), 'utf8'))).toEqual({ 'editor.fontSize': 15, 'editor.tabSize': 2 });
    expect(a.useSettingsValuesStore.getState().values).toEqual({ 'editor.fontSize': 15, 'editor.tabSize': 2 });
    expect(b.useSettingsValuesStore.getState().values).toEqual({ 'editor.fontSize': 15, 'editor.tabSize': 2 });
  });
});
