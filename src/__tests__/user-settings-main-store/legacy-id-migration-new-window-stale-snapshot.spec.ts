// @vitest-environment jsdom
// BDD: user-settings-main-store / 运行中手改设置文件写进旧 id(terminal.fontSize = 12),窗口 A 的一次写入触发重读,随后迁移写盘失败,
// main 内存里留着旧 id(A 按迁移后显示新 id = 12)。之后用户再手改文件,把那一行改成新 id terminal.integrated.fontSize = 20(删掉旧 id),
// 然后新开窗口 B:B 的首帧快照是 main 尚未重读的内存(仍只有旧 id),按它算出的启动迁移「新 id = 12、删旧 id」不带前置条件,
// main 先按磁盘重读到新 id = 20,再照样把新 id 写成 12 —— 用户最后一次显式写入的 20 被迁移覆盖。
// 期望:文件最终 terminal.integrated.fontSize = 20、无 terminal.fontSize,两个窗口都显示 20。
// VSCode 依据:ConfigurationMigrationWorkbenchContribution 按迁移那一刻的当前配置 inspect 旧 / 新 id;此刻只有新 id(用户值)→ 不迁移、
// 不改新 id。运行中迁移(migrateOnMain)已带前置条件(48b0987b1 / ac24a51c6),启动迁移仍按快照无条件写入。(边界审计第 273 轮)
import { readFile, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';
import { flushUserSettings, uninstallUserSettingsHost } from '../_helpers/fake-user-settings-main';
import type { ContinuoApi } from '../../../electron/preload';
import type { UserSettingsChanged, UserSettingsScopeState } from '../../../electron/shared/user-settings';

const h = vi.hoisted(() => ({ dir: '', failWrites: false }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));
vi.mock('../../../electron/main/lib/atomic-write', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../../electron/main/lib/atomic-write')>();
  return {
    ...orig,
    atomicWriteJsonCapped: (...args: Parameters<typeof orig.atomicWriteJsonCapped>) =>
      h.failWrites
        ? Promise.reject(Object.assign(new Error('EIO: i/o error, write'), { code: 'EIO' }))
        : orig.atomicWriteJsonCapped(...args),
  };
});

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

// 在途的 main 调用(真实 fs 的耗时随负载变化:按在途调用排空,不按固定轮数等)
const inflight = new Set<Promise<unknown>>();
async function drain(): Promise<void> {
  for (;;) {
    await flushUserSettings();
    if (inflight.size === 0) return;
    await Promise.allSettled([...inflight]);
  }
}

/** 一个窗口的 preload:调用真实 main 服务,出入参经 structuredClone(同 IPC)。 */
function realHost(): Host {
  const wrap = <T>(fn: () => Promise<T>) => {
    const p = call(fn);
    inflight.add(p);
    void p.finally(() => inflight.delete(p));
    return p;
  };
  const call = async <T>(fn: () => Promise<T>) => {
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
  h.dir = await tmp.make('legacy-id-new-window-');
  h.failWrites = false;
  _resetUserSettingsForTest();
  localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  h.failWrites = false;
  await settle();
  uninstallUserSettingsHost();
  vi.restoreAllMocks();
});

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

describe('main 内存留着旧 id 时用户手改成新 id,随后新开窗口', () => {
  it('新窗口按过时快照算出的启动迁移不覆盖用户刚写的新 id', async () => {
    await writeFile(fileOf(), '{}');
    await loadUserSettings();
    const a = await openValuesStoreWith(realHost());

    // 手改文件写进旧 id;A 的写入触发重读,这次写入与随后的迁移都写盘失败 → main 内存留着旧 id
    await editFile({ [OLD]: 12 }, 1_700_000_100);
    h.failWrites = true;
    a.useSettingsValuesStore.getState().setValue('editor.fontSize', 15);
    await drain();
    h.failWrites = false;
    expect(getUserSettingsSnapshot().settings.record).toEqual({ [OLD]: 12 });
    expect(a.useSettingsValuesStore.getState().values[NEW]).toBe(12);

    // 用户把那一行改成新 id = 20,然后新开窗口 B
    await editFile({ [NEW]: 20 }, 1_700_000_200);
    const b = await openValuesStoreWith(realHost());
    await drain();
    for (let i = 0; i < 3; i++) await settle();
    await drain();

    const disk = JSON.parse(await readFile(fileOf(), 'utf8')) as Record<string, unknown>;
    expect(disk[NEW]).toBe(20);
    expect(disk[OLD]).toBeUndefined();
    expect(a.useSettingsValuesStore.getState().values[NEW]).toBe(20);
    expect(b.useSettingsValuesStore.getState().values[NEW]).toBe(20);
  });
});
