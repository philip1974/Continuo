// @vitest-environment jsdom
// BDD: language-cross-window-sync / 窗口 B 启动期间窗口 A「恢复默认」语言:B 的 getLocale 已返回旧语言、删除覆盖的设置同步
//   (或快照)先于 B 的挂载对齐到达、main 的新 locale 广播晚于挂载 → B 挂载对齐不得把陈旧的 getLocale 结果写回成显式覆盖。
//   期望:所有窗口停在发起窗口选的语言(系统语言 ko),user-settings.json 无覆盖,与 main settings.json 一致(README 契约);
//   否则文件留下 en 覆盖、main 为 ko,下次启动挂载对齐把 en 推回 main,用户的「恢复默认」被撤销。
//   VSCode:显示语言只由发起窗口写单一权威源,别的窗口启动不会回写旧值。(边界审计第 276 轮)
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';

vi.mock('../../notifications/notify', () => ({ notify: { error: vi.fn(), warn: vi.fn() } }));

import {
  createFakeUserSettingsMain,
  flushUserSettings,
  uninstallUserSettingsHost,
  type FakeUserSettingsMain,
} from '../_helpers/fake-user-settings-main';

const LANG = 'general.language';

async function openWindow(main: FakeUserSettingsMain) {
  vi.resetModules();
  main.install();
  return {
    LanguageFromSettings: (await import('../../plugins/settings/LanguageFromSettings')).LanguageFromSettings,
    settings: (await import('../../stores/settings.store')).useSettingsStore,
    values: (await import('../../plugins/settings/values-store')).useSettingsValuesStore,
  };
}

afterEach(() => {
  cleanup();
  uninstallUserSettingsHost();
});

describe('启动期挂载对齐不把陈旧语言写回存储', () => {
  it('系统 ko、原覆盖 en:B 启动拿到 locale=en 后,A 恢复默认(删覆盖 → 推 ko);删除同步先于 B 挂载、locale=ko 广播晚于挂载 → 最终文件无覆盖、B 不推陈旧语言', async () => {
    const main = createFakeUserSettingsMain({ settings: { record: { [LANG]: 'en' } } });
    // 窗口 B:values-store 读到快照(en);bootstrap getLocale 返回 main 当前语言 en
    const b = await openWindow(main);
    const setLocale = vi.fn(async (l: 'en' | 'zh' | 'ko') => b.settings.setState({ locale: l }));
    b.settings.setState({ locale: 'en', currentGen: 0, systemLocale: 'ko', setLocale });

    // 窗口 A「恢复默认」:删除覆盖经 main 提交并广播到 B(A 随后才 setLocale(ko),main 写 settings.json 期间 getLocale 仍为 en)
    main.externalUpdate('settings', {}, [LANG]);
    await flushUserSettings();
    expect(b.values.getState().values[LANG]).toBeUndefined();

    // B 的 React 首次提交:LanguageFromSettings 挂载对齐
    render(<b.LanguageFromSettings />);
    await act(flushUserSettings);

    // main 提交 ko 后广播到 B
    act(() => b.settings.setState({ locale: 'ko', currentGen: 1 }));
    await act(flushUserSettings);
    await act(flushUserSettings);

    // 挂载对齐可以按存储(无覆盖 = 系统语言)推 main(第 277 轮:user-settings 较新时缺 key 由 renderer 推),但绝不推陈旧的 en
    expect(setLocale.mock.calls.every(([l]) => l === 'ko')).toBe(true);
    expect(b.settings.getState().locale).toBe('ko');
    expect(main.record('settings')[LANG]).toBeUndefined();
    expect(b.values.getState().values[LANG]).toBeUndefined();
  });
});
