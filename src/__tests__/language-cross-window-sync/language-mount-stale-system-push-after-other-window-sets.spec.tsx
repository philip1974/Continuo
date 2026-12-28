// @vitest-environment jsdom
// BDD: language-cross-window-sync / 系统 en、原覆盖 zh。窗口 A「恢复默认」(删覆盖 → 推 en),随即又选 ko(写入 ko → 推 ko)。窗口 B 恰在
//   这期间启动:快照是删覆盖之后的(无覆盖),bootstrap getLocale 拿到的是 A 推 en 之前的 zh,A 写入 ko 的设置同步还在路上。
//   期望:B 挂载对齐不推任何不是 user-settings.json 最终结果(ko)的语言 —— B 推出的语言到达 main 晚于 A 的 ko 时会把 main 改回去,
//   界面停在别的语言而设置里是 ko,用户的显式选择被撤销。VSCode:显示语言只由发起操作的窗口写单一权威源,别的窗口启动不回写。
//   现状(b743ce987 起):启动记录完整、无覆盖且 main 语言 ≠ 系统语言 → 挂载对齐按陈旧快照推系统语言 en(b743ce987 之前不推)。
//   同族既有:快照里还是旧的显式覆盖时(A 选 zh 后又恢复默认,删除同步晚到),挂载对齐同样推陈旧的 zh。(回归,b743ce987)(边界审计第 279 轮)(边界审计第 279 轮)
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
type Locale = 'en' | 'zh' | 'ko';

/** 新窗口:user-settings 广播到达本窗可以暂扣(模拟 IPC 在途),release 后按顺序送达。 */
async function openWindow(main: FakeUserSettingsMain) {
  vi.resetModules();
  const base = main.host();
  const held: Array<() => void> = [];
  let holding = false;
  const host: typeof base = {
    ...base,
    onChanged: (cb) => base.onChanged((p) => (holding ? held.push(() => cb(p)) : cb(p))),
  };
  const w = globalThis as unknown as { window: { api?: Record<string, unknown> } };
  w.window.api = { ...(w.window.api ?? {}), userSettings: host };
  return {
    LanguageFromSettings: (await import('../../plugins/settings/LanguageFromSettings')).LanguageFromSettings,
    settings: (await import('../../stores/settings.store')).useSettingsStore,
    values: (await import('../../plugins/settings/values-store')).useSettingsValuesStore,
    hold: () => {
      holding = true;
    },
    release: () => {
      holding = false;
      for (const deliver of held.splice(0)) deliver();
    },
  };
}

afterEach(() => {
  cleanup();
  uninstallUserSettingsHost();
});

describe('启动期挂载对齐不按陈旧快照推语言', () => {
  it('A 恢复默认后又选 ko,B 启动时快照无覆盖、getLocale=zh、ko 的同步在途 → B 不推 ko 以外的语言', async () => {
    const main = createFakeUserSettingsMain({ settings: { record: { [LANG]: 'zh' } } });
    // A「恢复默认」:删覆盖经 main 提交(A 随后推 en,main 尚未处理)
    main.externalUpdate('settings', {}, [LANG]);

    // B 启动:快照无覆盖;getLocale 返回 main 此刻的 zh
    const b = await openWindow(main);
    const pushed: Locale[] = [];
    const setLocale = vi.fn(async (l: Locale) => {
      pushed.push(l);
    });
    b.settings.setState({ locale: 'zh', currentGen: 0, systemLocale: 'en', setLocale });
    expect(b.values.getState().values[LANG]).toBeUndefined();

    // A 选 ko:main 提交并广播,到 B 的同步在途
    b.hold();
    main.externalUpdate('settings', { [LANG]: 'ko' });

    // B 的 React 首次提交:挂载对齐
    render(<b.LanguageFromSettings />);
    await act(flushUserSettings);
    await act(flushUserSettings);
    act(() => b.release());
    await act(flushUserSettings);

    expect(main.record('settings')[LANG]).toBe('ko');
    expect(b.values.getState().values[LANG]).toBe('ko');
    // B 推出的语言(若有)只能是设置里的最终结果;推陈旧的系统语言 en 会在晚于 A 的 ko 到达 main 时撤销用户的选择
    expect(pushed.filter((l) => l !== 'ko')).toEqual([]);
  });
});
