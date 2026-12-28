// @vitest-environment jsdom
// BDD: language-cross-window-sync / user-settings.json 本来就在(非首次迁入、读盘正常)但没有 general.language 覆盖,而 main
//   settings.json 的 locale(ko)≠ 系统语言(en),且 settings.json 比 user-settings.json 旧(adoptNewerLocale 按「user-settings
//   较新 → 不动,由 renderer 把 general.language 推给 main」跳过)。典型来源:关着应用时手改 user-settings.json 删掉该项;或「恢复
//   默认」删掉覆盖后、推 main 之前窗口关闭 / 应用退出。期望:挂载对齐后设置控件的有效值(覆盖 ?? 系统语言)与界面语言一致
//  (要么把系统语言推给 main,要么把 main 的语言写回存储)。现状(ee12e5bd2 起):挂载补写只在启动记录不完整时做,这里
//   既不写回也不推 → 控件显示 English(默认),界面一直是韩文,重启也不收敛。ee12e5bd2 之前写回 ko,二者一致。
//   VSCode:设置界面显示的就是生效的显示语言,单一权威源。(回归,ee12e5bd2)(边界审计第 277 轮)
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

describe('启动记录完整但缺语言覆盖、main 语言 ≠ 系统语言:挂载后控件与界面语言一致', () => {
  it('系统 en、main ko、user-settings.json 只有别的设置:有效设置值 == main locale', async () => {
    const main = createFakeUserSettingsMain({ settings: { record: { 'editor.fontSize': 15 } } });
    const w = await openWindow(main);
    const setLocale = vi.fn(async (l: 'en' | 'zh' | 'ko') => w.settings.setState({ locale: l }));
    w.settings.setState({ locale: 'ko', currentGen: 0, systemLocale: 'en', setLocale });

    render(<w.LanguageFromSettings />);
    await act(flushUserSettings);
    await act(flushUserSettings);

    const stored = w.values.getState().values[LANG];
    const effective = typeof stored === 'string' ? stored : w.settings.getState().systemLocale;
    expect(effective).toBe(w.settings.getState().locale);
    expect(main.record('settings')[LANG] ?? 'en').toBe(w.settings.getState().locale);
  });
});
