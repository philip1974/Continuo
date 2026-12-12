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
});
