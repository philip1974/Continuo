// topic 16 i18n: Settings values store ↔ main settings store 桥。

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  getStoredSettingValue,
  settingsBootRecordIncomplete,
  onLocalSettingReset,
  onLocalSettingSet,
  useSettingsValuesStore,
  whenSettingsWritesSettled,
} from '@/plugins/settings/values-store';
import { useSettingsStore } from '@/stores/settings.store';
import { notify } from '@/notifications/notify';
import { t as translate } from '@/i18n';
import { isLocale, type Locale } from '@shared/i18n-types';
import { createLatestGuard } from '@/lib/latest-wins';
import { GENERAL_LANGUAGE } from './core-setting-specs';

const LANGUAGE_SETTING_ID = GENERAL_LANGUAGE.id;

// 一次用户改动后,「main 拒绝 → 回滚写回存储也失败」最多再对齐几轮:一次性故障能收敛,持续故障不无限重试
//(此时已提示错误;下次改语言或重启时挂载对齐会再推)。
const RETRY_BUDGET = 2;

/**
 * 不变式(BDD: src/__tests__/language-cross-window-sync/README.md):
 * I1 只有本窗用户改动(setValue 改了记录 / reset)或挂载对齐才推 main;跨窗同步、main 广播、本组件的回滚写回都不触发。
 * I2 推的是「本窗 user-settings 写入全部落定后的存储值」(无覆盖 = 系统语言),不是某次写入的值 —— 所以写失败回滚、
 *    同 key 多次在途写入以任意顺序成败、「值未变 / 已删除」的 no-op,结论都只取决于 user-settings.json 的最终内容。
 * I3 latest 守卫在用户改动发起时占位:落定后不是最新改动就什么都不做(推送与拒绝回滚都只由最新改动执行)。
 * I4 main 拒绝 → 把 main 真实语言写回存储(等于系统语言则删覆盖),写回落定后再对齐一轮(写回失败则重推),受 RETRY_BUDGET 限制。
 */
export function LanguageFromSettings(): ReactNode {
  const setValue = useSettingsValuesStore((s) => s.setValue);
  const resetValue = useSettingsValuesStore((s) => s.reset);
  const setStoreLocale = useSettingsStore((s) => s.setLocale);
  const [guard] = useState(createLatestGuard);
  // 在途的 setLocale 数:有在途推送时即使存储值 == 当前界面语言也要推(压过在途的切换,main 按调用顺序串行落盘)。
  const pushing = useRef(0);

  // 本组件自己写回设置值(挂载 seed / 失败回滚)时置位:那是把 main 真值同步进存储,不是用户改语言,不触发对齐(I1)。
  // main 真实语言 = 系统语言(设置项默认值)时删除覆盖而不是写成显式值(同 updateValue / 挂载写回):否则 main 拒绝后的回滚
  // 留下「等于默认」的覆盖,设置行显示「已修改」、`@modified` 列出它。
  const writingBack = useRef(false);
  const writeBack = (locale: Locale): void => {
    writingBack.current = true;
    try {
      if (locale === useSettingsStore.getState().systemLocale) resetValue(LANGUAGE_SETTING_ID);
      else setValue(LANGUAGE_SETTING_ID, locale);
    } finally {
      writingBack.current = false;
    }
  };

  // 把存储里的语言对齐到 main(持久化 settings.json + 广播)。
  // a11y(A122,A50 同族):setLocale 失败(coApi.i18n.setLocale {ok:false}/reject)会 throw → notify.error + 把存储回滚到
  // main 真实语言(读 live store locale,不用闭包捕获的旧值)。
  const reconcile = (budget: number): void => {
    const isLatest = guard.begin();
    void (async () => {
      await whenSettingsWritesSettled();
      if (!isLatest()) return;
      const stored = getStoredSettingValue(LANGUAGE_SETTING_ID);
      const { locale, systemLocale } = useSettingsStore.getState();
      const desired = isLocale(stored) ? stored : systemLocale;
      if (desired === locale && pushing.current === 0) return;
      pushing.current += 1;
      try {
        await setStoreLocale(desired);
      } catch {
        // race(R1):已有更新的改动 → 它负责对齐,旧请求的失败不反馈不回滚(否则会盖掉用户之后的选择)。
        if (!isLatest()) return;
        notify.error(translate('settings.general.language.save_failed'));
        writeBack(useSettingsStore.getState().locale);
        if (budget > 0) reconcile(budget - 1);
      } finally {
        pushing.current -= 1;
      }
    })();
  };

  // 单向(I1):只有本窗口的用户改动才对齐 main。不从「存储值 ≠ main locale」或「存储值消失」推断 —— 他窗收到 main 的
  // locale 广播与设置同步的顺序不定,先收到 locale 时存储仍是旧值,按差异推会把旧值反推回 main、随后删除覆盖到达后停在
  // 旧语言(多窗互推);跨窗 lost update / 清站点数据让 key 消失也不是用户重置。VSCode 同:显示语言只由发起操作的窗口写
  // 单一权威源。等写入落定再推(I2):写盘失败时存储回滚到旧值,先推会让 main / 界面停在新语言、与存储长期不一致。
  // BDD: src/__tests__/language-cross-window-sync/
  useEffect(() => {
    const offSet = onLocalSettingSet((id) => {
      if (id === LANGUAGE_SETTING_ID && !writingBack.current) reconcile(RETRY_BUDGET);
    });
    const offReset = onLocalSettingReset((id) => {
      if (id === LANGUAGE_SETTING_ID && !writingBack.current) reconcile(RETRY_BUDGET);
    });
    return () => {
      offSet();
      offReset();
    };
    // reconcile / writingBack 读稳定的 store / guard / ref,订阅只需建立一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 首次挂载对齐一次:store locale 已是 main 真值(bootstrap inject)。
  // - 存储有显式值且与 main 不同(降级期间旧版本改过、main 启动对齐保留了较新的设置值)→ 推给 main。
  // - 存储没有该 key → 把 main 的语言写回存储(让控件显示正确选中态)。等于系统默认则不写:那就是默认值,写进去会让
  //   设置行显示「已修改」(中文 / 韩文系统首启从未改过却出现 ↺)。缺省时绝不把 fallback 推给 main(复审 loop R14)。
  //   只在启动记录不完整(首次从旧版本迁入 / 读盘失败 / 无 main)时补写。user-settings.json 本来就在时缺 key = 用户「恢复默认」的
  //   结果(main settings.json 较新的情形 main 启动时已并进来,见 adoptNewerLocale):按存储对齐 main(推系统语言)。本窗启动拿到的
  //   main 语言可能是那次恢复默认推送落盘前的旧值,写回会把恢复默认撤销;恢复默认后推 main 之前退出时也由此收敛。
  // 默认值 = main 的系统默认 locale(首启默认),与注册的语言项 spec.default 同源(languageSettingSpec)。
  useEffect(() => {
    const stored = getStoredSettingValue(LANGUAGE_SETTING_ID);
    const { locale, systemLocale } = useSettingsStore.getState();
    if (stored !== undefined) {
      if (isLocale(stored) && stored !== locale) reconcile(RETRY_BUDGET);
    } else if (locale !== systemLocale) {
      if (settingsBootRecordIncomplete()) writeBack(locale);
      else reconcile(RETRY_BUDGET);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
