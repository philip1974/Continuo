// @vitest-environment jsdom
// BDD: setting-enum-descriptions —— 枚举设置每个选项的说明(VSCode enumDescriptions)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { SettingItemRow } from '../../plugins/settings/SettingItemRow';
import { SettingItemRegistry, type SettingItemSpec } from '../../plugins/registries/SettingItemRegistry';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import * as specs from '../../plugins/settings/core-setting-specs';
import { notifyLocaleChange, setLocale } from '../../i18n';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

await vi.hoisted(async () => {
  const { createFakeUserSettingsMain } = await import('../_helpers/fake-user-settings-main');
  createFakeUserSettingsMain().install();
});

const SPEC: SettingItemSpec = {
  id: 'x.mode',
  category: 'general',
  title: 'Mode',
  type: 'select',
  default: 'a',
  enum: [
    { value: 'a', label: 'A', description: 'Alpha mode.' },
    { value: 'b', label: 'B', description: 'Beta mode.' },
    { value: 'c', label: 'C' },
  ],
};

/** 说明区里当前可见的那条(其余 visibility:hidden)。 */
function shownDescription(container: HTMLElement): string | null {
  const pane = container.querySelector('[data-setting-enum-description]');
  if (pane === null) return null;
  const visible = [...pane.children].filter((el) => !el.className.includes('invisible'));
  expect(visible.length).toBeLessThanOrEqual(1);
  return visible[0]?.textContent ?? '';
}

const radio = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === label)!;

beforeEach(() => {
  useSettingsValuesStore.setState({ values: {} });
});
afterEach(() => {
  cleanup();
  act(() => {
    setLocale('zh');
    notifyLocaleChange();
  });
});

describe('setting-enum-descriptions · 说明区', () => {
  it('默认显示当前值的说明;改值后跟着换', () => {
    const { container } = render(<SettingItemRow spec={SPEC} />);
    expect(shownDescription(container)).toBe('Alpha mode.');
    act(() => {
      fireEvent.click(radio(container, 'B'));
    });
    expect(shownDescription(container)).toBe('Beta mode.');
  });

  it('悬停某个选项显示它的说明;移出控件回到当前值', () => {
    const { container } = render(<SettingItemRow spec={SPEC} />);
    fireEvent.mouseEnter(radio(container, 'B'));
    expect(shownDescription(container)).toBe('Beta mode.');
    fireEvent.mouseLeave(container.querySelector('[role="radiogroup"]')!);
    expect(shownDescription(container)).toBe('Alpha mode.');
  });

  // VSCode 键盘移动聚焦项时详情区换成聚焦项:此前鼠标停在 B 上、键盘把选中项移到 C,说明仍是 B 的
  it('悬停后用键盘改选中项 → 说明换成新选中项', () => {
    const { container } = render(<SettingItemRow spec={SPEC} />);
    fireEvent.mouseEnter(radio(container, 'B'));
    act(() => {
      fireEvent.keyDown(radio(container, 'A'), { key: 'End' });
    });
    expect(radio(container, 'C').getAttribute('aria-checked')).toBe('true');
    expect(shownDescription(container)).toBe('');
    act(() => {
      fireEvent.keyDown(radio(container, 'C'), { key: 'Home' });
    });
    expect(shownDescription(container)).toBe('Alpha mode.');
  });

  it('当前值 / 悬停项没有说明 → 说明区留空(不显示别的选项的说明)', () => {
    const { container } = render(<SettingItemRow spec={SPEC} />);
    fireEvent.mouseEnter(radio(container, 'C'));
    expect(shownDescription(container)).toBe('');
  });

  it('说明叠放在同一格(高度取最高一条,切换不跳动),隐藏的用 invisible', () => {
    const { container } = render(<SettingItemRow spec={SPEC} />);
    const pane = container.querySelector('[data-setting-enum-description]')!;
    expect(pane.className).toContain('grid');
    for (const el of pane.children) expect(el.className).toContain('[grid-area:1/1]');
    expect(pane.children).toHaveLength(2);
  });

  it('所有选项都没说明 → 不渲染说明区', () => {
    const plain: SettingItemSpec = { ...SPEC, enum: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] };
    const { container } = render(<SettingItemRow spec={plain} />);
    expect(container.querySelector('[data-setting-enum-description]')).toBeNull();
  });

  it('每个选项 aria-description = 说明(读屏切换时读出)', () => {
    const { container } = render(<SettingItemRow spec={SPEC} />);
    expect(radio(container, 'A').getAttribute('aria-description')).toBe('Alpha mode.');
    expect(radio(container, 'B').getAttribute('aria-description')).toBe('Beta mode.');
    expect(radio(container, 'C').hasAttribute('aria-description')).toBe(false);
  });

  it('descriptionKey 优先于字面量,随界面语言切换', () => {
    const { container } = render(<SettingItemRow spec={specs.FILES_AUTO_SAVE} />);
    expect(shownDescription(container)).toBe(zh['settings.editor.files_auto_save.off.desc']);
    act(() => {
      setLocale('ko');
      notifyLocaleChange();
    });
    expect(shownDescription(container)).toBe(ko['settings.editor.files_auto_save.off.desc']);
  });
});

describe('setting-enum-descriptions · 注册表', () => {
  const base = (description: unknown, descriptionKey?: unknown) =>
    ({ ...SPEC, enum: [{ value: 'a', label: 'A', description, descriptionKey }] }) as unknown as SettingItemSpec;

  it('不带说明的旧插件 spec 照常注册', () => {
    const r = new SettingItemRegistry();
    expect(() => r.register({ ...SPEC, enum: [{ value: 'a', label: 'A' }] })).not.toThrow();
  });

  it('说明须是字符串、不超长,否则拒绝注册', () => {
    const r = new SettingItemRegistry();
    expect(() => r.register(base(42))).toThrow(/description/);
    expect(() => r.register(base('x'.repeat(2049)))).toThrow(/description/);
    expect(() => r.register(base(undefined, {}))).toThrow(/descriptionKey/);
    expect(() => r.register(base('x'.repeat(2048), 'k.desc'))).not.toThrow();
  });
});

describe('setting-enum-descriptions · 内置设置', () => {
  const selects = Object.values(specs).filter(
    (v): v is SettingItemSpec => typeof v === 'object' && v !== null && (v as SettingItemSpec).type === 'select',
  );

  it('每个内置 select 设置的每个选项都有 descriptionKey,三语 catalog 都有且非空', () => {
    expect(selects.length).toBeGreaterThanOrEqual(15);
    const missing: string[] = [];
    for (const s of selects) {
      for (const o of s.enum ?? []) {
        const k = o.descriptionKey;
        if (k === undefined) {
          missing.push(`${s.id}:${o.value} 无 descriptionKey`);
          continue;
        }
        for (const [name, cat] of [['en', en], ['zh', zh], ['ko', ko]] as const) {
          const text = (cat as Record<string, string>)[k];
          if (!text) missing.push(`${s.id}:${o.value} ${name} 缺 ${k}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('en 说明照 VSCode enumDescriptions 原文', () => {
    const descOf = (s: SettingItemSpec, value: string) =>
      (en as Record<string, string>)[s.enum!.find((o) => o.value === value)!.descriptionKey!];
    expect(descOf(specs.FILES_AUTO_SAVE, 'off')).toBe('An editor with changes is never automatically saved.');
    expect(descOf(specs.EDITOR_ACCESSIBILITY_SUPPORT, 'auto')).toBe('Use platform APIs to detect when a Screen Reader is attached.');
    expect(descOf(specs.TERMINAL_CONFIRM_ON_EXIT, 'hasChildProcesses')).toBe(
      'Confirm if there are any terminals that have child processes.',
    );
    expect(descOf(specs.SEARCH_EDITOR_DOUBLE_CLICK, 'selectWord')).toBe('Double-clicking selects the word under the cursor.');
  });
});
