// values-store 的测试替身底座:用例 vi.mock values-store 时只想替换 useSettingValue(按 fallback / 自定取值),但编辑器扩展
// (括号着色、色块、复制带高亮、Emmet 等)还会调 getStoredSettingValue / useSettingsValuesStore —— 替身里缺它们时 vitest 抛
// 「No "getStoredSettingValue" export is defined on the mock」,CodeMirror 把插件当崩溃卸掉、日志刷屏(第八十一轮审计)。
// 用法:vi.mock('…/values-store', async () => ({ ...(await import('../_helpers/values-store-mock')).emptyValuesStore(), useSettingValue: … }))。
import { create } from 'zustand';
import type { SettingsValueState } from '@/plugins/settings/values-store';
import type { SettingItemValue } from '@/plugins/registries/SettingItemRegistry';
import { coApp } from '@/plugins/co-app';

/** 空设置记录(什么都没存 = 各处走默认值)的 values-store 等价实现;setValue / reset 只改内存,不持久化。 */
export function emptyValuesStore() {
  const useSettingsValuesStore = create<SettingsValueState>((set, get) => ({
    values: {},
    setValue: (id, value) => set((s) => ({ values: { ...s.values, [id]: value } })),
    // 同真 store:等于已注册 spec 的默认值 → 删覆盖
    updateValue: (id, value) => {
      if (value === coApp.settingItems.get(id)?.default) get().reset(id);
      else get().setValue(id, value);
    },
    reset: (id) =>
      set((s) => {
        const values = { ...s.values };
        delete values[id];
        return { values };
      }),
  }));
  return {
    useSettingsValuesStore,
    getStoredSettingValue: (id: string): SettingItemValue | undefined => {
      const values = useSettingsValuesStore.getState().values;
      return Object.hasOwn(values, id) ? values[id] : undefined;
    },
    useSettingValue: <T,>(_id: string, fallback: T): T => fallback,
  };
}
