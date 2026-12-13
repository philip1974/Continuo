// 设置项列表的键盘导航(BDD: src/__tests__/settings-list-keyboard/)。对齐 VSCode 设置编辑器:
//   - preferences.contribution.ts:settings.action.focusSearchFromSettings(第一行 ↑ → 搜索框)、
//     settings.action.focusSettingControl(行上 Enter → 控件)、settings.action.focusLevelUp(Esc:控件 → 行 → 目录);
//   - listWidget.ts KeyboardController:↑↓ 移动行焦点后 DOM 焦点回到列表(行);input / textarea 里的按键不处理。
// 纯 DOM 逻辑,由 SettingsPanel 内容区的 onKeyDown 委托调用。

import type { KeyboardEvent } from 'react';
import { isImeComposing } from '@/design/ime';
import { isEditableTarget } from '@/lib/context-menu-key';

/** 一个设置项的行(SettingItemRow / TrustedDomainsSettingRow 的根,tabIndex=-1)。 */
export const SETTING_ROW_SELECTOR = '[data-setting-row]';
/** 行内编辑控件(开关 / 输入框 / 分段控件里当前可 Tab 的那一项):行上 Enter、重置后焦点移到这里。 */
export const SETTING_ROW_CONTROL_SELECTOR = 'input, [role="switch"], [role="radio"][tabindex="0"]';

export function hasKeyModifier(e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): boolean {
  return e.altKey || e.ctrlKey || e.metaKey || e.shiftKey;
}

/** 容器内第一行(搜索框 ↓ / Enter 的落点);没有行 → null。 */
export function firstSettingRow(container: HTMLElement | null): HTMLElement | null {
  return container?.querySelector<HTMLElement>(SETTING_ROW_SELECTOR) ?? null;
}

interface SettingsListKeyboardOptions {
  /** 第一行上 ↑(VSCode focusSearchFromSettings)。 */
  readonly focusSearch: () => void;
  /** 行上 Esc 上移一级(VSCode focusLevelUp:行 → 目录)。 */
  readonly focusLevelUp: () => void;
}

/**
 * 设置内容区(容器 = e.currentTarget)的按键:处理了就 preventDefault。控件自己已处理(defaultPrevented,如分段控件的
 * 方向键)、带修饰键、输入法组字中、焦点不在设置行内(如插件自绘页、菜单)都不处理。
 */
export function handleSettingsListKeyDown(e: KeyboardEvent<HTMLElement>, opts: SettingsListKeyboardOptions): void {
  if (e.defaultPrevented || hasKeyModifier(e) || isImeComposing(e.nativeEvent)) return;
  const target = e.target as HTMLElement;
  const row = target.closest<HTMLElement>(SETTING_ROW_SELECTOR);
  // React 合成事件会从 portal(右键菜单)冒泡上来:只认 DOM 上真在本容器里的行。
  if (row === null || !e.currentTarget.contains(row)) return;
  const onRow = target === row;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    // 输入框的 ↑↓ 归输入框(数字框步进 / 文本框光标),同 VSCode 列表忽略 input 元素的按键
    if (!onRow && isEditableTarget(target)) return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(SETTING_ROW_SELECTOR)];
    const i = rows.indexOf(row);
    const next = rows[e.key === 'ArrowDown' ? i + 1 : i - 1];
    e.preventDefault();
    if (next !== undefined) next.focus();
    else if (!onRow) row.focus(); // 控件在首 / 末行:回到本行(VSCode:列表焦点不动,DOM 焦点回列表)
    else if (e.key === 'ArrowUp') opts.focusSearch();
    return;
  }
  if (e.key === 'Enter' && onRow) {
    const control = row.querySelector<HTMLElement>(SETTING_ROW_CONTROL_SELECTOR);
    if (control === null) return;
    e.preventDefault();
    control.focus();
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    if (onRow) opts.focusLevelUp();
    else row.focus();
  }
}
