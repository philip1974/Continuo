// 显示语言选择器(VSCode workbench.action.configureLocale 的 Quick Pick):列出界面语言(自称),可输入过滤(自称或代码);当前语言行尾标
//「当前」(VSCode「(当前)」),Enter / 单击写入 general.language 并关闭(选当前语言 → 只关闭),Esc / 点遮罩关闭。列表机制走共享
// usePickerList。BDD: src/__tests__/configure-locale/

import { useMemo } from 'react';
import { Input, Modal } from '@/design';
import { useLocale, useT } from '@/i18n';
import { MAX_SEARCH_QUERY_LEN, normalizeSearchQuery } from '@/lib/search-query';
import { lowerIfNeeded } from '../../../electron/shared/lower-if-needed';
import { useSettingsValuesStore } from '@/plugins/settings/values-store';
import { GENERAL_LANGUAGE } from '@/plugins/settings/core-setting-specs';
import { usePickerList } from '../picker/use-picker-list';
import { focusPickerInput } from '../picker/picker-dialog-focus';
import { pickerRowClassName, pickerRowSecondaryClassName } from '../picker/picker-row';
import { PickerVisibleCount } from '../picker/picker-visible-count';
import { fuzzyFilter } from '../command-palette/fuzzy';
import { localeItems } from './locale-commands';
import { useLocalePickerStore } from './store';

export function LocalePickerModal() {
  const isOpen = useLocalePickerStore((s) => s.isOpen);
  const close = useLocalePickerStore((s) => s.close);
  const t = useT();
  if (!isOpen) return null;
  return (
    <Modal visible onFocus={focusPickerInput} onClose={close} size="lg" placement="top" className="!p-0 !rounded-md" aria-label={t('locale_picker.input_aria')}>
      <LocalePickerBody />
    </Modal>
  );
}

function LocalePickerBody() {
  const t = useT();
  const query = useLocalePickerStore((s) => s.query);
  const selectedIndex = useLocalePickerStore((s) => s.selectedIndex);
  const close = useLocalePickerStore((s) => s.close);
  const setQuery = useLocalePickerStore((s) => s.setQuery);
  const moveSelection = useLocalePickerStore((s) => s.moveSelection);
  const clampSelection = useLocalePickerStore((s) => s.clampSelection);
  const setValue = useSettingsValuesStore((s) => s.updateValue);
  const current = useLocale();

  const items = useMemo(
    () => localeItems().map((i) => ({ ...i, lower: lowerIfNeeded(`${i.label} ${i.value}`.normalize('NFC')) })),
    [],
  );
  const filtered = useMemo(() => fuzzyFilter(items, normalizeSearchQuery(query), (i) => i.lower), [items, query]);

  const accept = (value: string): void => {
    close();
    if (value !== current) setValue(GENERAL_LANGUAGE.id, value);
  };

  const { scrollRef, virtualItems, comboboxProps, listboxProps, getOptionProps } = usePickerList({
    idPrefix: 'locale-picker',
    count: filtered.length,
    selectedIndex,
    rowHeight: 28,
    overscan: 4,
    moveSelection,
    clampSelection,
    onEnter: (index) => {
      const item = filtered[index];
      if (item) accept(item.value);
    },
  });

  return (
    <div className="flex flex-col">
      <div className="border-b border-line p-2">
        <Input
          size="sm"
          data-autofocus
          aria-label={t('locale_picker.input_aria')}
          {...comboboxProps}
          placeholder={t('locale_picker.placeholder')}
          value={query}
          maxLength={MAX_SEARCH_QUERY_LEN}
          onChange={(e) => setQuery(e.target.value)}
        />
        <PickerVisibleCount count={filtered.length} emptyText={t('locale_picker.no_match')} />
      </div>
      <div ref={scrollRef} className="max-h-[min(420px,calc(100vh-8rem))] overflow-y-auto py-1">
        {filtered.length === 0 ? (
          <div className="px-3 py-4 text-center text-xs text-fg-dim">
            {t('locale_picker.no_match')}
          </div>
        ) : (
          <ul {...listboxProps} aria-label={t('locale_picker.list_aria')}>
            {virtualItems.map((vRow) => {
              const item = filtered[vRow.index]!;
              const selected = vRow.index === selectedIndex;
              return (
                <li
                  key={item.value}
                  {...getOptionProps(vRow)}
                  className={pickerRowClassName(selected)}
                  data-locale={item.value}
                  onClick={() => accept(item.value)}
                >
                  <span lang={item.value} className="min-w-0 flex-1 truncate">
                    {item.label}
                  </span>
                  {item.value === current && (
                    <span className={`shrink-0 text-2xs ${pickerRowSecondaryClassName(selected)}`}>
                      {t('locale_picker.current')}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
