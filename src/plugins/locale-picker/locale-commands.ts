// 配置显示语言(VSCode localizationsActions ConfigureDisplayLanguageAction:workbench.action.configureLocale,无类别、无默认键):
// 打开 Quick Pick 列出界面语言(标签是该语言的自称,同设置页「语言」与 VSCode 语言包的 localizedLanguageName),当前语言标「当前」
// 且初始选中;Enter / 单击写设置 general.language —— 与在设置页改语言同一路径(立即生效;VSCode 装语言包后要重启,Continuo 不用)。
// BDD: src/__tests__/configure-locale/

import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { GENERAL_LANGUAGE } from '@/plugins/settings/core-setting-specs';
import { getLocale } from '@/i18n';
import { useQuickOpenStore } from '@/plugins/quick-open/store';
import { useCommandPaletteStore } from '@/plugins/command-palette/store';
import { useOpenRecentStore } from '@/plugins/open-recent/store';
import { useThemePickerStore } from '@/plugins/theme-picker/store';
import { useLocalePickerStore } from './store';

export const CONFIGURE_LOCALE_COMMAND_ID = 'workbench.action.configureLocale';

/** 选择器的语言项(顺序同设置页「语言」下拉)。 */
export function localeItems(): readonly { readonly value: string; readonly label: string }[] {
  return GENERAL_LANGUAGE.enum ?? [];
}

/** 打开显示语言选择器(与其它选择器互斥),选中行落在当前语言。 */
export function openLocalePicker(): void {
  useQuickOpenStore.getState().close();
  useCommandPaletteStore.getState().close();
  useOpenRecentStore.getState().close();
  useThemePickerStore.getState().close();
  useLocalePickerStore.getState().open();
  const current = getLocale();
  useLocalePickerStore.setState({ selectedIndex: Math.max(0, localeItems().findIndex((i) => i.value === current)) });
}

export function configureLocaleCommandSpec(): CommandSpec {
  return {
    id: CONFIGURE_LOCALE_COMMAND_ID,
    title: 'Configure Display Language',
    titleKey: 'commands.preferences.configure_locale.title',
    fn: openLocalePicker,
  };
}
