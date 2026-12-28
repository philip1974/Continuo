// @vitest-environment jsdom
// BDD: user-settings-main-store / 运行中手改设置文件,先同时写了旧 id(terminal.fontSize = 11)与新 id(terminal.integrated.fontSize = 22):
// 窗口 A 写入触发重读,按「新 id 已有值以新 id 为准」把旧 id 删掉。窗口 B 主线程忙,这条重读广播滞后。随后用户又手改文件,把新 id
// 那一行改回旧 id = 11(只剩旧 id),A 再写入一次触发重读(A 的回复也滞后)。B 恢复后才按第一条广播(新旧都在)算出「删旧 id」的迁移,
// 前置条件只核对了旧 id(仍是 11,满足)、没核对新 id 是否还在 → main 把此刻唯一的值删掉,A 按当前配置算出的「旧 id → 新 id」迁移
// 随之不满足前置条件,设置回到默认。
// 期望:文件最终 terminal.integrated.fontSize = 11、无 terminal.fontSize,两个窗口都显示 11。
// VSCode 依据:ConfigurationMigrationWorkbenchContribution 按迁移那一刻的当前配置 inspect 旧 / 新 id 再决定写什么;此刻只有旧 id → 迁成新 id。
// (边界审计第 269 轮;48b0987b1 起每条广播都迁移才出现,之前只由收到回复的窗口迁移)(边界审计第 269 轮)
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

const OLD = 'terminal.fontSize';
const NEW = 'terminal.integrated.fontSize';

async function editFile(record: Record<string, unknown>, mtime: number): Promise<void> {
  await writeFile(fileOf(), `${JSON.stringify(record, null, 2)}\n`);
  await utimes(fileOf(), mtime, mtime);
}

describe('运行中手改设置文件、新旧 id 先同时存在后只剩旧 id,滞后窗口按旧广播迁移', () => {
  it('滞后的「删旧 id」迁移不删掉此刻唯一的旧 id 值,最终迁成新 id', async () => {
    await writeFile(fileOf(), '{}');
    await loadUserSettings();
    const lagA = laggingHost();
    const lagB = laggingHost();
    const a = await openValuesStoreWith(lagA.host);
    const b = await openValuesStoreWith(lagB.host);

    await editFile({ [OLD]: 11, [NEW]: 22 }, 1_700_000_100);
    lagB.hold();
    a.useSettingsValuesStore.getState().setValue('editor.fontSize', 15);
    await settle();
    const afterFirst = JSON.parse(await readFile(fileOf(), 'utf8')) as Record<string, unknown>;
    expect(afterFirst[OLD]).toBeUndefined();
    expect(afterFirst[NEW]).toBe(22);

    // 用户把新 id 那一行改回旧 id
    const edited: Record<string, unknown> = { ...afterFirst, [OLD]: 11 };
    delete edited[NEW];
    await editFile(edited, 1_700_000_200);
    lagA.hold();
    a.useSettingsValuesStore.getState().setValue('editor.tabSize', 3);
    await settle();

    await lagB.release();
    await settle();
    await lagA.release();
    for (let i = 0; i < 3; i++) await settle();

    const disk = JSON.parse(await readFile(fileOf(), 'utf8')) as Record<string, unknown>;
    expect(disk[NEW]).toBe(11);
    expect(disk[OLD]).toBeUndefined();
    expect(a.useSettingsValuesStore.getState().values[NEW]).toBe(11);
    expect(b.useSettingsValuesStore.getState().values[NEW]).toBe(11);
  });
});
