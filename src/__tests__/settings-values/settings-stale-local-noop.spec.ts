// @vitest-environment jsdom
// BDD: settings-values / 本窗口有写入在途时,别的窗口改了某设置项(广播已到、因在途写入暂缓应用),用户在本窗口随即对同一项
// 重置 / 写值:这次操作是最后一次修改,必须写到 main(user-settings.json)并成为最终值。实际:store 拿暂缓前的旧内存
// 判断「无变化」直接 no-op,不发 IPC,在途写入回复后整体收敛到别窗的值,用户的重置 / 写值丢失。
// VSCode 依据:configurationService.updateValue / 设置编辑器重置总是把值写进 settings.json(按文件现内容编辑),
// 不拿本窗内存短路;后执行的修改覆盖先执行的。(边界审计第 242 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createFakeUserSettingsMain,
  flushUserSettings,
  uninstallUserSettingsHost,
  type FakeUserSettingsMain,
} from '../_helpers/fake-user-settings-main';

type ValuesStoreModule = typeof import('../../plugins/settings/values-store');

async function openWindow(main: FakeUserSettingsMain): Promise<ValuesStoreModule> {
  vi.resetModules();
  main.install();
  return import('../../plugins/settings/values-store');
}

/** 本窗口第一次写入卡在 main 里(写盘慢),返回放行函数。 */
function holdFirstUpdate(main: FakeUserSettingsMain): () => void {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  main.scriptUpdates((n) => (n === 0 ? { wait: gate } : {}));
  return release;
}

afterEach(() => {
  uninstallUserSettingsHost();
});

describe('写入在途时收到别窗修改,随后对同一项的操作不被旧内存短路', () => {
  it('别窗改了主题后在本窗重置主题 → 最终为默认(main 中无该键)', async () => {
    const main = createFakeUserSettingsMain();
    const a = await openWindow(main);
    const release = holdFirstUpdate(main);
    a.useSettingsValuesStore.getState().setValue('editor.fontSize', 16);
    // 别的窗口把主题改成 light,main 已提交并广播到本窗(本窗写入仍在途)
    main.externalUpdate('settings', { 'general.theme': 'light' });
    await flushUserSettings();
    // 用户在本窗口重置主题(最后一次修改)
    a.useSettingsValuesStore.getState().reset('general.theme');
    release();
    await flushUserSettings();
    expect(main.record('settings')).toEqual({ 'editor.fontSize': 16 });
    expect(a.useSettingsValuesStore.getState().values).toEqual({ 'editor.fontSize': 16 });
  });

  it('别窗删了某项后在本窗写回原值 → 最终为本窗写的值', async () => {
    const main = createFakeUserSettingsMain({ settings: { record: { 'general.theme': 'light' } } });
    const a = await openWindow(main);
    const release = holdFirstUpdate(main);
    a.useSettingsValuesStore.getState().setValue('editor.fontSize', 16);
    main.externalUpdate('settings', {}, ['general.theme']);
    await flushUserSettings();
    a.useSettingsValuesStore.getState().setValue('general.theme', 'light');
    release();
    await flushUserSettings();
    expect(main.record('settings')).toEqual({ 'editor.fontSize': 16, 'general.theme': 'light' });
    expect(a.useSettingsValuesStore.getState().values).toEqual({ 'editor.fontSize': 16, 'general.theme': 'light' });
  });
});
