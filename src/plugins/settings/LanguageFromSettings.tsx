// topic 16 i18n: Settings values store ↔ main settings store 桥。

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  getStoredSettingValue,
  onLocalSettingReset,
  onLocalSettingSet,
  useSettingsValuesStore,
} from '@/plugins/settings/values-store';
import { useSettingsStore } from '@/stores/settings.store';
import { notify } from '@/notifications/notify';
import { t as translate } from '@/i18n';
import { isLocale, type Locale } from '@shared/i18n-types';
import { createLatestGuard } from '@/lib/latest-wins';
import { GENERAL_LANGUAGE } from './core-setting-specs';

const LANGUAGE_SETTING_ID = GENERAL_LANGUAGE.id;

export function LanguageFromSettings(): ReactNode {
  const setValue = useSettingsValuesStore((s) => s.setValue);
  const setStoreLocale = useSettingsStore((s) => s.setLocale);
  // race(R1):单调请求 token —— 快速切换语言时多个 setLocale 并发,旧请求稍后失败不得
  // 用过期闭包覆盖后发成功的选择。仅最新请求的失败才反馈/回滚。
  const [localeReqGuard] = useState(createLatestGuard);

  // 本组件自己写回设置值(挂载 seed / 失败回滚)时置位:那是把 main 真值同步进存储,不是用户改语言,不再推回 main。
  const writingBack = useRef(false);
  const writeBack = (locale: Locale): void => {
    writingBack.current = true;
    try {
      setValue(LANGUAGE_SETTING_ID, locale);
    } finally {
      writingBack.current = false;
    }
  };

  // 把用户选择推给 main(持久化 settings.json + 广播)。
  // a11y(A122,A50 同族):setStoreLocale 失败(coApi.i18n.setLocale {ok:false}/reject)会 throw,此前 void 丢弃 →
  // 用户改语言后界面仍旧语言但控件显示新值,无反馈。catch 时 notify.error + 把控件值回滚到真实 storeLocale。
  const pushLocale = (next: Locale): void => {
    const isLatest = localeReqGuard.begin();
    setStoreLocale(next).catch(() => {
      // race(R1):乱序的旧请求失败(已有更新的切换发起)直接忽略,不反馈不回滚 —— 否则
      // 先发失败会反向覆盖后发成功。
      if (!isLatest()) return;
      notify.error(translate('settings.general.language.save_failed'));
      // 回滚读 live store locale(不用闭包捕获的旧 storeLocale,catch 异步执行时它可能已过期)。
      writeBack(useSettingsStore.getState().locale);
    });
  };

  // 单向:只有本窗口的用户改动(setValue 改了记录 / 「恢复默认」reset)才推给 main,无条件推(setLocale 幂等,latest 守卫
  // 让它压过在途的切换请求)。不从「存储值 ≠ main locale」或「存储值消失」推断 —— 他窗收到 main 的 locale 广播与设置同步
  // 的顺序不定,先收到 locale 时存储仍是旧值,按差异推会把旧值反推回 main、随后删除覆盖到达后停在旧语言(多窗互推);
  // 跨窗 lost update / 清站点数据让 key 消失也不是用户重置。VSCode 同:显示语言只由发起操作的窗口写单一权威源。
  // BDD: src/__tests__/language-cross-window-sync/
  useEffect(() => {
    const offSet = onLocalSettingSet((id) => {
      if (id !== LANGUAGE_SETTING_ID || writingBack.current) return;
      const next = getStoredSettingValue(id);
      if (isLocale(next)) pushLocale(next);
    });
    const offReset = onLocalSettingReset((id) => {
      if (id === LANGUAGE_SETTING_ID) pushLocale(useSettingsStore.getState().systemLocale);
    });
    return () => {
      offSet();
      offReset();
    };
    // pushLocale / writingBack 读稳定的 store / guard / ref,订阅只需建立一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 首次挂载对齐一次:store locale 已是 main 真值(bootstrap inject)。
  // - 存储有显式值且与 main 不同(降级期间旧版本改过、main 启动对齐保留了较新的设置值)→ 推给 main。
  // - 存储没有该 key → 把 main 的语言写回存储(让控件显示正确选中态)。等于系统默认则不写:那就是默认值,写进去会让
  //   设置行显示「已修改」(中文 / 韩文系统首启从未改过却出现 ↺)。缺省时绝不把 fallback 推给 main(复审 loop R14)。
  // 默认值 = main 的系统默认 locale(首启默认),与注册的语言项 spec.default 同源(languageSettingSpec)。
  useEffect(() => {
    const stored = getStoredSettingValue(LANGUAGE_SETTING_ID);
    const { locale, systemLocale } = useSettingsStore.getState();
    if (stored !== undefined) {
      if (isLocale(stored) && stored !== locale) pushLocale(stored);
    } else if (locale !== systemLocale) {
      writeBack(locale);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
