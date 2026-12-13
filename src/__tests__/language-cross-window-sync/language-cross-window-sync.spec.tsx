// @vitest-environment jsdom
// 多窗口语言同步:只有发起改动的窗口把语言推给 main;他窗收到 main locale 广播 / 设置同步不反推。见 README。

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';

vi.mock('../../notifications/notify', () => ({ notify: { error: vi.fn() } }));

import { LanguageFromSettings } from '../../plugins/settings/LanguageFromSettings';
import { useSettingsStore } from '../../stores/settings.store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { notify } from '../../notifications/notify';
import {
  createFakeUserSettingsMain,
  flushUserSettings,
  uninstallUserSettingsHost,
  type FakeUserSettingsMain,
} from '../_helpers/fake-user-settings-main';

const LANG = 'general.language';

/** main 的 locale 广播到达本窗(settings.store 的 onChange 落地)。 */
function mainBroadcast(locale: 'en' | 'zh' | 'ko'): void {
  act(() => {
    useSettingsStore.setState({ locale });
  });
}

/** 设置跨窗同步到达本窗(user-settings 广播 → values-store converge,不经 setValue / reset)。 */
function settingsSync(values: Record<string, string>): void {
  act(() => {
    useSettingsValuesStore.setState({ values });
  });
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  useSettingsValuesStore.setState({ values: {} });
  vi.mocked(notify.error).mockClear();
});
afterEach(() => cleanup());

describe('窗口 B(非发起窗口)不反推语言', () => {
  it('系统 ko、两窗 en,A 选回 ko:B 先收到 main locale=ko、后收到删除覆盖 → B 不推 en,停在 ko', async () => {
    const setLocale = vi.fn(() => Promise.resolve());
    useSettingsStore.setState({ locale: 'en', systemLocale: 'ko', setLocale });
    useSettingsValuesStore.setState({ values: { [LANG]: 'en' } });
    render(<LanguageFromSettings />);
    await flush();
    expect(setLocale).not.toHaveBeenCalled();

    mainBroadcast('ko');
    await flush();
    settingsSync({});
    await flush();

    expect(setLocale).not.toHaveBeenCalled();
    expect(useSettingsStore.getState().locale).toBe('ko');
    expect(useSettingsValuesStore.getState().values[LANG]).toBeUndefined();
  });

  it('另一顺序:B 先收到删除覆盖、后收到 main locale=ko → 同样不推', async () => {
    const setLocale = vi.fn(() => Promise.resolve());
    useSettingsStore.setState({ locale: 'en', systemLocale: 'ko', setLocale });
    useSettingsValuesStore.setState({ values: { [LANG]: 'en' } });
    render(<LanguageFromSettings />);

    settingsSync({});
    await flush();
    mainBroadcast('ko');
    await flush();

    expect(setLocale).not.toHaveBeenCalled();
  });

  it('A 把 en 改成 zh:B 先收到 main locale=zh、后收到设置值 zh;或先收到设置值 → 都不推', async () => {
    const setLocale = vi.fn(() => Promise.resolve());
    useSettingsStore.setState({ locale: 'en', systemLocale: 'ko', setLocale });
    useSettingsValuesStore.setState({ values: { [LANG]: 'en' } });
    render(<LanguageFromSettings />);

    mainBroadcast('zh');
    await flush();
    settingsSync({ [LANG]: 'zh' });
    await flush();
    settingsSync({ [LANG]: 'en' });
    await flush();
    mainBroadcast('en');
    await flush();

    expect(setLocale).not.toHaveBeenCalled();
  });
});

describe('发起窗口照常推给 main', () => {
  it('本窗 setValue / updateValue 改语言 → 推新值;选回系统语言(删覆盖)→ 推系统语言', async () => {
    const setLocale = vi.fn(() => Promise.resolve());
    useSettingsStore.setState({ locale: 'ko', systemLocale: 'ko', setLocale });
    render(<LanguageFromSettings />);

    act(() => useSettingsValuesStore.getState().setValue(LANG, 'en'));
    await waitFor(() => expect(setLocale).toHaveBeenLastCalledWith('en'));
    mainBroadcast('en');

    act(() => useSettingsValuesStore.getState().reset(LANG));
    await waitFor(() => expect(setLocale).toHaveBeenLastCalledWith('ko'));
    expect(setLocale).toHaveBeenCalledTimes(2);
  });

  it('在途切到 zh 时又选回当前界面语言 en → 仍推 en(压过在途请求)', async () => {
    const setLocale = vi.fn(() => new Promise<void>(() => {}));
    useSettingsStore.setState({ locale: 'en', systemLocale: 'ko', setLocale });
    useSettingsValuesStore.setState({ values: { [LANG]: 'en' } });
    render(<LanguageFromSettings />);

    act(() => useSettingsValuesStore.getState().setValue(LANG, 'zh'));
    await waitFor(() => expect(setLocale).toHaveBeenLastCalledWith('zh'));
    act(() => useSettingsValuesStore.getState().setValue(LANG, 'en'));
    await waitFor(() => expect(setLocale).toHaveBeenLastCalledWith('en'));
  });

  it('main 拒绝 → 回滚写回真实语言,回滚本身不再推 main', async () => {
    const setLocale = vi.fn(() => Promise.reject(new Error('ipc down')));
    useSettingsStore.setState({ locale: 'en', systemLocale: 'ko', setLocale });
    useSettingsValuesStore.setState({ values: { [LANG]: 'en' } });
    render(<LanguageFromSettings />);

    act(() => useSettingsValuesStore.getState().setValue(LANG, 'zh'));
    await waitFor(() => expect(useSettingsValuesStore.getState().values[LANG]).toBe('en'));
    await flush();
    expect(setLocale).toHaveBeenCalledTimes(1);
  });

  it('main 拒绝且 main 真实语言 = 系统语言 → 回滚删除覆盖(不写「等于默认」的覆盖),也不推 main', async () => {
    const setLocale = vi.fn(() => Promise.reject(new Error('settings.json 写盘失败')));
    useSettingsStore.setState({ locale: 'ko', systemLocale: 'ko', setLocale });
    render(<LanguageFromSettings />);

    act(() => useSettingsValuesStore.getState().setValue(LANG, 'zh'));
    await waitFor(() => expect(notify.error).toHaveBeenCalled());
    await flush();

    expect(Object.hasOwn(useSettingsValuesStore.getState().values, LANG)).toBe(false);
    expect(setLocale).toHaveBeenCalledTimes(1);
  });
});

describe('设置写盘失败(user-settings 回滚)时不推 main:存储与 main 保持一致', () => {
  type Mods = {
    LanguageFromSettings: typeof import('../../plugins/settings/LanguageFromSettings').LanguageFromSettings;
    settings: typeof import('../../stores/settings.store').useSettingsStore;
    values: typeof import('../../plugins/settings/values-store').useSettingsValuesStore;
  };
  /** 一个装了内存版 main 设置存储的窗口(values-store 创建时读它的快照)。 */
  async function openWindow(main: FakeUserSettingsMain): Promise<Mods> {
    vi.resetModules();
    main.install();
    return {
      LanguageFromSettings: (await import('../../plugins/settings/LanguageFromSettings')).LanguageFromSettings,
      settings: (await import('../../stores/settings.store')).useSettingsStore,
      values: (await import('../../plugins/settings/values-store')).useSettingsValuesStore,
    };
  }
  afterEach(() => uninstallUserSettingsHost());

  it('zh → en 时 user-settings 写盘失败 → 存储回滚到 zh,main 不切到 en(界面 / 存储 / main 都是 zh)', async () => {
    const main = createFakeUserSettingsMain({ settings: { record: { [LANG]: 'zh' } } });
    const m = await openWindow(main);
    const setLocale = vi.fn(async (l: 'en' | 'zh' | 'ko') => m.settings.setState({ locale: l }));
    m.settings.setState({ locale: 'zh', systemLocale: 'ko', setLocale });
    render(<m.LanguageFromSettings />);
    await flushUserSettings();

    main.failNextUpdate('IPC_HANDLER_ERROR');
    act(() => m.values.getState().setValue(LANG, 'en'));
    await act(flushUserSettings);
    await act(flushUserSettings);

    expect(m.values.getState().values[LANG]).toBe('zh');
    expect(setLocale).not.toHaveBeenCalled();
    expect(m.settings.getState().locale).toBe('zh');
  });

  it('连续切 en(写盘成功)→ ko(写盘失败)→ main 只收到 en,与回滚后的存储 en 一致', async () => {
    const main = createFakeUserSettingsMain({ settings: { record: { [LANG]: 'zh' } } });
    const m = await openWindow(main);
    const setLocale = vi.fn(async (l: 'en' | 'zh' | 'ko') => m.settings.setState({ locale: l }));
    m.settings.setState({ locale: 'zh', systemLocale: 'ko', setLocale });
    render(<m.LanguageFromSettings />);
    await flushUserSettings();

    act(() => m.values.getState().setValue(LANG, 'en'));
    main.failNextUpdate('IPC_HANDLER_ERROR');
    act(() => m.values.getState().setValue(LANG, 'ko'));
    await act(flushUserSettings);
    await act(flushUserSettings);

    expect(m.values.getState().values[LANG]).toBe('en');
    expect(setLocale.mock.calls).toEqual([['en']]);
    expect(m.settings.getState().locale).toBe('en');
  });

  it('「恢复默认」删除覆盖写盘失败 → 覆盖回滚,main 不切到系统语言', async () => {
    const main = createFakeUserSettingsMain({ settings: { record: { [LANG]: 'zh' } } });
    const m = await openWindow(main);
    const setLocale = vi.fn(async (l: 'en' | 'zh' | 'ko') => m.settings.setState({ locale: l }));
    m.settings.setState({ locale: 'zh', systemLocale: 'ko', setLocale });
    render(<m.LanguageFromSettings />);
    await flushUserSettings();

    main.failNextUpdate('IPC_HANDLER_ERROR');
    act(() => m.values.getState().reset(LANG));
    await act(flushUserSettings);
    await act(flushUserSettings);

    expect(m.values.getState().values[LANG]).toBe('zh');
    expect(setLocale).not.toHaveBeenCalled();
  });

  // ---- 写盘慢 / 回复延迟 / 一次性失败的交错(第 340 轮 A1) ----

  type L = 'en' | 'zh' | 'ko';
  function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }
  /** 内存版 main i18n:按调用顺序串行落盘(同 settings.service 的互斥锁);script 决定第 n 次 setLocale 拒绝 / 等待。 */
  function fakeMainLocale(
    m: Mods,
    initial: L,
    script: (l: L, n: number) => { reject?: boolean; wait?: Promise<unknown> } = () => ({}),
  ) {
    let current: L = initial;
    let n = 0;
    let queue: Promise<unknown> = Promise.resolve();
    const setLocale = vi.fn((l: L): Promise<void> => {
      const step = script(l, n++);
      const done = queue
        .then(() => step.wait)
        .then(() => {
          if (step.reject) throw new Error('settings.json 写盘失败');
          current = l;
          m.settings.setState({ locale: l });
        });
      queue = done.then(
        () => undefined,
        () => undefined,
      );
      return done;
    });
    m.settings.setState({ locale: initial, systemLocale: 'ko', setLocale });
    return { setLocale, locale: () => current };
  }
  async function settle(): Promise<void> {
    for (let i = 0; i < 4; i++) await act(flushUserSettings);
  }

  it('「恢复默认」删除在途(写盘慢)时再次重置 / 选择器选回系统语言,随后第一次删除写盘失败 → 不推系统语言,存储 / 文件 / main 都停在 en', async () => {
    const main = createFakeUserSettingsMain({ settings: { record: { [LANG]: 'en' } } });
    const m = await openWindow(main);
    const fm = fakeMainLocale(m, 'en');
    render(<m.LanguageFromSettings />);
    await flushUserSettings();

    const slow = deferred();
    main.scriptUpdates(() => ({ wait: slow.promise, fail: 'IPC_HANDLER_ERROR' }));
    act(() => m.values.getState().reset(LANG)); // 设置行「恢复默认」:内存 key 已删,写盘未回复
    // 语言选择器选系统语言 ko(界面仍是 en)→ updateValue 等于默认 → 再次 reset:这次无写入,不能当成已提交。
    act(() => m.values.getState().reset(LANG));
    await settle();
    expect(fm.setLocale).not.toHaveBeenCalled();

    slow.resolve();
    await settle();

    expect(fm.setLocale).not.toHaveBeenCalled();
    expect(m.values.getState().values[LANG]).toBe('en');
    expect(main.record('settings')[LANG]).toBe('en');
    expect(fm.locale()).toBe('en');
  });

  it('连选 en、zh:en 写盘成功后 setLocale(en) 被拒、zh 写盘回复仍在途 → 不把 zh 回滚成 main 旧语言;最终存储 / 文件 / main 都是 zh', async () => {
    const main = createFakeUserSettingsMain();
    const m = await openWindow(main);
    const fm = fakeMainLocale(m, 'ko', (l) => ({ reject: l === 'en' }));
    render(<m.LanguageFromSettings />);
    await flushUserSettings();

    const zhSlow = deferred();
    main.scriptUpdates((n) => (n === 1 ? { wait: zhSlow.promise } : {}));
    act(() => {
      m.values.getState().setValue(LANG, 'en');
      m.values.getState().setValue(LANG, 'zh');
    });
    await settle();
    zhSlow.resolve();
    await settle();

    expect(m.values.getState().values[LANG]).toBe('zh');
    expect(main.record('settings')[LANG]).toBe('zh');
    expect(fm.locale()).toBe('zh');
    expect(m.settings.getState().locale).toBe('zh');
  });

  it('main 拒绝后回滚写回也写盘失败 → 再推一次,最终存储 / 文件 / main 一致', async () => {
    const main = createFakeUserSettingsMain({ settings: { record: { [LANG]: 'en' } } });
    const m = await openWindow(main);
    const fm = fakeMainLocale(m, 'en', (_l, n) => ({ reject: n === 0 }));
    render(<m.LanguageFromSettings />);
    await flushUserSettings();

    main.scriptUpdates((n) => (n === 1 ? { fail: 'IPC_HANDLER_ERROR' } : {})); // 第 2 次写入 = 回滚写回
    act(() => m.values.getState().setValue(LANG, 'zh'));
    await settle();

    expect(m.values.getState().values[LANG]).toBe('zh');
    expect(main.record('settings')[LANG]).toBe('zh');
    expect(fm.locale()).toBe('zh');
    expect(fm.setLocale.mock.calls).toEqual([['zh'], ['zh']]);
  });

  it('随机交错(固定种子):任意 set / reset 序列 × 写盘成败与延迟 × setLocale 成败与延迟 → 存储 == 文件 == main(无覆盖时 main == 系统语言)', async () => {
    // mulberry32:固定种子,失败时打印 trial 与操作轨迹便于复现。
    let seed = 0x5eed1100;
    const rand = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
    /** 延迟 k 个微任务(k 随机),确定性地打乱回复顺序与用户操作的相对时机。 */
    const ticks = async (k: number): Promise<void> => {
      for (let i = 0; i < k; i++) await Promise.resolve();
    };

    for (let trial = 0; trial < 100; trial++) {
      cleanup();
      const initial = pick<L | undefined>([undefined, 'en', 'zh']);
      const main = createFakeUserSettingsMain({ settings: { record: initial ? { [LANG]: initial } : {} } });
      const m = await openWindow(main);
      // 一次性失败:紧接在一次失败之后的同类调用必定成功(持续故障不在收敛承诺内,见 README)。
      let lastUpdateFailed = false;
      let lastPushRejected = false;
      const fm = fakeMainLocale(m, initial ?? 'ko', () => {
        const reject = !lastPushRejected && rand() < 0.3;
        lastPushRejected = reject;
        return { reject, wait: ticks(Math.floor(rand() * 8)) };
      });
      render(<m.LanguageFromSettings />);
      await flushUserSettings();
      main.scriptUpdates(() => {
        const fail = !lastUpdateFailed && rand() < 0.3;
        lastUpdateFailed = fail;
        return { fail: fail ? 'IPC_HANDLER_ERROR' : undefined, wait: ticks(Math.floor(rand() * 8)) };
      });

      const trace: string[] = [];
      const nOps = 1 + Math.floor(rand() * 5);
      for (let i = 0; i < nOps; i++) {
        const op = pick(['en', 'zh', 'ko', 'reset'] as const);
        trace.push(op);
        act(() => {
          if (op === 'reset') m.values.getState().reset(LANG);
          else m.values.getState().setValue(LANG, op);
        });
        await act(() => ticks(Math.floor(rand() * 10)));
      }
      await settle();
      await settle();

      const stored = m.values.getState().values[LANG];
      const where = `trial ${trial} initial=${String(initial)} ops=${trace.join(',')}`;
      expect(stored, where).toBe(main.record('settings')[LANG]);
      expect(fm.locale(), where).toBe(stored ?? 'ko');
      expect(m.settings.getState().locale, where).toBe(fm.locale());
    }
  }, 60_000);
});
