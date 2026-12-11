// @vitest-environment jsdom
// BDD:配置显示语言(见同目录 README)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { LocalePickerModal } from '@/plugins/locale-picker/LocalePickerModal';
import { useLocalePickerStore } from '@/plugins/locale-picker/store';
import { CONFIGURE_LOCALE_COMMAND_ID, configureLocaleCommandSpec, openLocalePicker } from '@/plugins/locale-picker/locale-commands';
import { useThemePickerStore } from '@/plugins/theme-picker/store';
import { openThemePicker } from '@/plugins/theme-picker/theme-commands';
import { useCommandPaletteStore } from '@/plugins/command-palette/store';
import { useQuickOpenStore } from '@/plugins/quick-open/store';
import { onLocalSettingReset, useSettingsValuesStore } from '@/plugins/settings/values-store';
import { GENERAL_LANGUAGE, languageSettingSpec } from '@/plugins/settings/core-setting-specs';
import { notifyLocaleChange, setLocale } from '@/i18n';
import { bootCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

const options = () => screen.queryAllByRole('option');
const selected = () => options().find((o) => o.getAttribute('aria-selected') === 'true')?.getAttribute('data-locale');
const stored = () => useSettingsValuesStore.getState().values[GENERAL_LANGUAGE.id];

function useLocaleNow(l: 'en' | 'zh' | 'ko'): void {
  act(() => {
    setLocale(l);
    notifyLocaleChange();
  });
}

beforeEach(() => {
  useLocaleNow('zh');
  useSettingsValuesStore.getState().reset(GENERAL_LANGUAGE.id);
  useLocalePickerStore.getState().close();
});
afterEach(() => {
  cleanup();
  useLocalePickerStore.getState().close();
  useSettingsValuesStore.getState().reset(GENERAL_LANGUAGE.id);
});

describe('命令', () => {
  it('id / 标题同 VSCode,无类别、无默认键;已注册', () => {
    const spec = configureLocaleCommandSpec();
    expect(spec).toMatchObject({ id: 'workbench.action.configureLocale', titleKey: 'commands.preferences.configure_locale.title' });
    expect(spec.category).toBeUndefined();
    expect(spec.hotkey).toBeUndefined();
    bootCorePlugins();
    expect(coApp.commands.get(CONFIGURE_LOCALE_COMMAND_ID)).toBeDefined();
  });

  it.each([
    ['en', en, 'Configure Display Language', 'Select Display Language'],
    ['zh', zh, '配置显示语言', '选择显示语言'],
    ['ko', ko, '표시 언어 구성', '표시 언어 선택'],
  ] as const)('三语(VSCode 语言包译法):%s', (_l, catalog, title, placeholder) => {
    expect(catalog['commands.preferences.configure_locale.title']).toBe(title);
    expect(catalog['locale_picker.placeholder']).toBe(placeholder);
  });

  it('打开时关掉其它选择器;打开颜色主题选择器也会关掉它(互斥)', () => {
    useQuickOpenStore.setState({ isOpen: true });
    useCommandPaletteStore.setState({ isOpen: true });
    useThemePickerStore.setState({ isOpen: true });
    act(() => openLocalePicker());
    expect(useLocalePickerStore.getState().isOpen).toBe(true);
    expect(useQuickOpenStore.getState().isOpen).toBe(false);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    expect(useThemePickerStore.getState().isOpen).toBe(false);
    act(() => openThemePicker());
    expect(useLocalePickerStore.getState().isOpen).toBe(false);
    act(() => useThemePickerStore.getState().close());
  });
});

describe('选择器', () => {
  it('列出三种界面语言(自称);当前语言标「当前」并初始选中', () => {
    render(<LocalePickerModal />);
    act(() => openLocalePicker());
    expect(options().map((o) => o.getAttribute('data-locale'))).toEqual(['en', 'zh', 'ko']);
    expect(options().map((o) => o.textContent)).toEqual(['English', '中文(简体)当前', '한국어']);
    expect(selected()).toBe('zh');
    expect(screen.getByRole('combobox').getAttribute('placeholder')).toBe('选择显示语言');
  });

  it('Enter 选别的语言 → 写 general.language 并关闭', () => {
    render(<LocalePickerModal />);
    act(() => openLocalePicker());
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
    expect(selected()).toBe('ko');
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(stored()).toBe('ko');
    expect(useLocalePickerStore.getState().isOpen).toBe(false);
  });

  it('单击 English(系统默认语言)→ 不留等于默认值的覆盖,发本窗重置通知(把默认语言推给 main);选当前语言只关闭不写', () => {
    const d = coApp.settingItems.get(GENERAL_LANGUAGE.id) ? null : coApp.settingItems.register(languageSettingSpec('en'));
    const resets: string[] = [];
    const off = onLocalSettingReset((id) => resets.push(id));
    try {
      render(<LocalePickerModal />);
      act(() => openLocalePicker());
      fireEvent.click(options().find((o) => o.getAttribute('data-locale') === 'zh')!);
      expect(stored()).toBeUndefined();
      expect(useLocalePickerStore.getState().isOpen).toBe(false);
      act(() => openLocalePicker());
      fireEvent.click(options().find((o) => o.getAttribute('data-locale') === 'en')!);
      expect(Object.hasOwn(useSettingsValuesStore.getState().values, GENERAL_LANGUAGE.id)).toBe(false);
      expect(resets).toEqual([GENERAL_LANGUAGE.id]);
    } finally {
      off();
      d?.dispose();
    }
  });

  it('可按代码过滤(ko);无匹配 → 提示', () => {
    render(<LocalePickerModal />);
    act(() => openLocalePicker());
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ko' } });
    expect(options().map((o) => o.getAttribute('data-locale'))).toEqual(['ko']);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzzz' } });
    expect(options()).toHaveLength(0);
    expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe('没有匹配的语言');
  });

  it('界面是英文时当前项是 English', () => {
    useLocaleNow('en');
    render(<LocalePickerModal />);
    act(() => openLocalePicker());
    expect(selected()).toBe('en');
    expect(options()[0]!.textContent).toBe('EnglishCurrent');
  });
});
