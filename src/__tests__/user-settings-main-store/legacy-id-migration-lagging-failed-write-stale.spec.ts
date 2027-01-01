// @vitest-environment jsdom
// BDD: user-settings-main-store / 运行中手改设置文件写入旧 id(terminal.fontSize),条目恰好到上限。窗口 A 改一项已有设置 → main 重读、
// 提交成功,A 按回复把迁移(写新 id、删旧 id)发给 main。窗口 B 主线程忙(广播与回复都滞后),几乎同时新增了一项 → 超出条目上限被拒;
// B 的这次失败并没有触发重读(重读已由 A 完成)。A 随后对该设置「恢复默认」。B 恢复后先处理到带旧 id 的重读广播,紧接着是自己的失败回复:
// 「在途期间收到过更新的广播」成立,B 就按此刻(早已过时的)记录把迁移再发一次,把用户刚恢复默认的值写回。
// 期望:恢复默认之后,文件与两个窗口都没有 terminal.integrated.fontSize。
// VSCode 依据:ConfigurationMigrationWorkbenchContribution 按迁移时的当前配置 inspect 旧 id,旧 id 已不存在就不写;
// 重置新 id 之后该设置即为默认值。(边界审计第 268 轮)
import { readFile, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';
import { flushUserSettings, uninstallUserSettingsHost } from '../_helpers/fake-user-settings-main';
import type { ContinuoApi } from '../../../electron/preload';
import { USER_SETTINGS_ENTRIES_MAX } from '../../../electron/shared/user-settings';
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

/** 主线程忙的窗口:hold 期间收到的广播与写入回复先攒着,release 时按到达顺序逐条交给窗口处理(同 IPC:每条消息一个任务)。 */
function laggingHost(): { host: Host; hold: () => void; release: () => Promise<void> } {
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
    release: async () => {
      holding = false;
      for (const deliver of held.splice(0)) {
        deliver();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    },
  };
}

async function openValuesStoreWith(host: Host) {
  vi.resetModules();
  const w = globalThis as unknown as { window: { api?: Record<string, unknown> } };
  w.window.api = { ...(w.window.api ?? {}), userSettings: host };
  return import('../../plugins/settings/values-store');
}

describe('运行中手改写入旧设置 id、滞后窗口的写入因超上限失败(不是触发重读的那次)', () => {
  it('滞后窗口写入失败后不按过时记录迁移,不把已恢复默认的值写回', async () => {
    await writeFile(fileOf(), '{}');
    await loadUserSettings();
    const a = await openValuesStore();
    const lag = laggingHost();
    const b = await openValuesStoreWith(lag.host);

    const edited: Record<string, number> = { 'terminal.fontSize': 20, 'editor.fontSize': 14 };
    for (let i = 2; i < USER_SETTINGS_ENTRIES_MAX; i++) edited[`ext.key${i}`] = 1;
    await writeFile(fileOf(), JSON.stringify(edited));
    await utimes(fileOf(), 1_700_000_100, 1_700_000_100);

    lag.hold();
    // A 改已有项(条目数不变)→ main 重读外部改动并提交;B 同时新增一项 → 超出条目上限被拒
    a.useSettingsValuesStore.getState().setValue('editor.fontSize', 15);
    b.useSettingsValuesStore.getState().setValue('editor.tabSize', 2);
    await settle();
    expect(a.useSettingsValuesStore.getState().values['terminal.integrated.fontSize']).toBe(20);

    a.useSettingsValuesStore.getState().reset('terminal.integrated.fontSize');
    await settle();
    expect(JSON.parse(await readFile(fileOf(), 'utf8'))['terminal.integrated.fontSize']).toBeUndefined();

    await lag.release();
    for (let i = 0; i < 3; i++) await settle();

    const disk = JSON.parse(await readFile(fileOf(), 'utf8')) as Record<string, unknown>;
    expect(disk['terminal.integrated.fontSize']).toBeUndefined();
    expect(disk['terminal.fontSize']).toBeUndefined();
    expect(a.useSettingsValuesStore.getState().values['terminal.integrated.fontSize']).toBeUndefined();
    expect(b.useSettingsValuesStore.getState().values['terminal.integrated.fontSize']).toBeUndefined();
  });
});
