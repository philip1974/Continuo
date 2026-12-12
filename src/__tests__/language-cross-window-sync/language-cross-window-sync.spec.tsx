// @vitest-environment jsdom
// 多窗口语言同步:只有发起改动的窗口把语言推给 main;他窗收到 main locale 广播 / 设置同步不反推。见 README。

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';

vi.mock('../../notifications/notify', () => ({ notify: { error: vi.fn() } }));

import { LanguageFromSettings } from '../../plugins/settings/LanguageFromSettings';
import { useSettingsStore } from '../../stores/settings.store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';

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
});
