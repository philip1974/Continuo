// @vitest-environment jsdom
// BDD: settings-list-keyboard —— 设置页 ↑↓ 在设置项之间移动(VSCode settings.action.* 焦点命令)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { SettingsPanel } from '../../plugins/settings/SettingsPanel';
import { CategoryTabContent } from '../../plugins/settings/CategoryTabContent';
import { useSettingsStore } from '../../plugins/settings/store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { SettingTabRegistry } from '../../plugins/registries/SettingTabRegistry';
import { SettingItemRegistry } from '../../plugins/registries/SettingItemRegistry';

// 设置值的权威存储在 main:在 values-store 模块创建之前装上内存版 main。
await vi.hoisted(async () => {
  const { createFakeUserSettingsMain } = await import('../_helpers/fake-user-settings-main');
  createFakeUserSettingsMain().install();
});

function makeItems(): SettingItemRegistry {
  const r = new SettingItemRegistry();
  r.register({ id: 'k.bool', category: 'general', title: 'Bool item', description: 'Bool desc', type: 'boolean', default: false, priority: 1 });
  r.register({
    id: 'k.sel',
    category: 'general',
    title: 'Select item',
    type: 'select',
    default: 'a',
    enum: [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ],
    priority: 2,
  });
  r.register({ id: 'k.num', category: 'general', title: 'Number item', type: 'number', default: 5, priority: 3 });
  return r;
}

function renderPanel() {
  const items = makeItems();
  const tabs = new SettingTabRegistry();
  tabs.register({ id: 'general', title: 'General', render: () => <CategoryTabContent category="general" registry={items} />, priority: 1 });
  tabs.register({ id: 'other', title: 'Other', render: () => 'other', priority: 2 });
  const view = render(<SettingsPanel registry={tabs} itemRegistry={items} />);
  const search = view.getByRole('textbox', { name: /search|搜索|검색/i }) as HTMLInputElement;
  const row = (id: string) => view.container.querySelector<HTMLElement>(`[data-setting-row="${id}"]`)!;
  return { ...view, search, row };
}

const key = (el: Element, k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(el, { key: k, ...init });

beforeEach(() => {
  useSettingsStore.setState({ activeTabId: null, pendingSearchQuery: null });
  useSettingsValuesStore.setState({ values: {} });
});
afterEach(() => cleanup());

describe('settings-list-keyboard · 搜索框 → 列表', () => {
  it('搜索框 ↓ → 焦点到第一行', () => {
    const { search, row } = renderPanel();
    search.focus();
    key(search, 'ArrowDown');
    expect(document.activeElement).toBe(row('k.bool'));
  });

  it('搜索框 Enter → 焦点到第一行(VSCode focusSettingsFromSearchOnEnter)', () => {
    const { search, row } = renderPanel();
    search.focus();
    key(search, 'Enter');
    expect(document.activeElement).toBe(row('k.bool'));
  });

  it('输入法组字中的 ↓ / 带修饰键的 ↓ 不离开搜索框', () => {
    const { search } = renderPanel();
    search.focus();
    key(search, 'ArrowDown', { isComposing: true } as KeyboardEventInit);
    key(search, 'ArrowDown', { altKey: true });
    expect(document.activeElement).toBe(search);
  });
});

describe('settings-list-keyboard · 行间移动', () => {
  it('行上 ↓ / ↑ 移到相邻行;最后一行 ↓ 不动;第一行 ↑ → 搜索框', () => {
    const { search, row } = renderPanel();
    row('k.bool').focus();
    key(row('k.bool'), 'ArrowDown');
    expect(document.activeElement).toBe(row('k.sel'));
    key(row('k.sel'), 'ArrowDown');
    expect(document.activeElement).toBe(row('k.num'));
    key(row('k.num'), 'ArrowDown');
    expect(document.activeElement).toBe(row('k.num'));
    key(row('k.num'), 'ArrowUp');
    expect(document.activeElement).toBe(row('k.sel'));
    key(row('k.sel'), 'ArrowUp');
    key(row('k.bool'), 'ArrowUp');
    expect(document.activeElement).toBe(search);
  });

  it('带 ⌘ / Ctrl / Alt / Shift 的 ↓ 不移动', () => {
    const { row } = renderPanel();
    row('k.bool').focus();
    for (const mod of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey'] as const) key(row('k.bool'), 'ArrowDown', { [mod]: true });
    expect(document.activeElement).toBe(row('k.bool'));
  });

  it('行内开关上 ↓ → 下一行本身', () => {
    const { row } = renderPanel();
    const sw = row('k.bool').querySelector<HTMLElement>('[role="switch"]')!;
    sw.focus();
    key(sw, 'ArrowDown');
    expect(document.activeElement).toBe(row('k.sel'));
  });

  it('第一行的开关上 ↑ → 本行(不跳过本行直接去搜索框)', () => {
    const { row } = renderPanel();
    const sw = row('k.bool').querySelector<HTMLElement>('[role="switch"]')!;
    sw.focus();
    key(sw, 'ArrowUp');
    expect(document.activeElement).toBe(row('k.bool'));
  });

  it('数字框里的 ↑ / ↓ 留给输入框,不移动行', () => {
    const { row } = renderPanel();
    const input = row('k.num').querySelector<HTMLInputElement>('input')!;
    input.focus();
    key(input, 'ArrowUp');
    expect(document.activeElement).toBe(input);
  });

  it('分段控件上 ↓ 仍切换选项(radiogroup 自用 ↑↓),不移动行', () => {
    const { row } = renderPanel();
    const radio = row('k.sel').querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')!;
    radio.focus();
    act(() => {
      key(radio, 'ArrowDown');
    });
    const checked = row('k.sel').querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')!;
    expect(checked.textContent).toBe('B');
    expect(document.activeElement).toBe(checked);
  });
});

describe('settings-list-keyboard · Enter / Esc 层级', () => {
  it('行上 Enter → 行内编辑控件', () => {
    const { row } = renderPanel();
    row('k.bool').focus();
    key(row('k.bool'), 'Enter');
    expect(document.activeElement).toBe(row('k.bool').querySelector('[role="switch"]'));
    row('k.sel').focus();
    key(row('k.sel'), 'Enter');
    expect(document.activeElement).toBe(row('k.sel').querySelector('[role="radio"][aria-checked="true"]'));
    row('k.num').focus();
    key(row('k.num'), 'Enter');
    expect(document.activeElement).toBe(row('k.num').querySelector('input'));
  });

  it('控件上 Esc → 回到本行', () => {
    const { row } = renderPanel();
    const input = row('k.num').querySelector<HTMLInputElement>('input')!;
    input.focus();
    key(input, 'Escape');
    expect(document.activeElement).toBe(row('k.num'));
  });

  it('行上 Esc → 当前分类导航项;导航项 Esc → 搜索框', () => {
    const { row, search, container } = renderPanel();
    row('k.sel').focus();
    key(row('k.sel'), 'Escape');
    const nav = container.querySelector<HTMLElement>('[data-setting-tab="general"]')!;
    expect(document.activeElement).toBe(nav);
    key(nav, 'Escape');
    expect(document.activeElement).toBe(search);
  });

  it('搜索中(导航禁用)行上 Esc → 搜索框', () => {
    const { row, search } = renderPanel();
    fireEvent.change(search, { target: { value: 'item' } });
    row('k.num').focus();
    key(row('k.num'), 'Escape');
    expect(document.activeElement).toBe(search);
  });

  it('搜索结果里同样可 ↓ 从搜索框进到第一条结果', () => {
    const { row, search } = renderPanel();
    fireEvent.change(search, { target: { value: 'number' } });
    search.focus();
    key(search, 'ArrowDown');
    expect(document.activeElement).toBe(row('k.num'));
  });
});

describe('settings-list-keyboard · 行的可访问性', () => {
  it('行 role=group,可访问名 = 标题、描述 = 设置描述', () => {
    const { row, getByRole } = renderPanel();
    expect(getByRole('group', { name: 'Bool item' })).toBe(row('k.bool'));
    const describedBy = row('k.bool').getAttribute('aria-describedby')!;
    expect(document.getElementById(describedBy)?.textContent).toBe('Bool desc');
  });
});
