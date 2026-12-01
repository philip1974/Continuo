// @vitest-environment jsdom
// BDD: screen-reader-structure 第 4 条 —— 活动栏「资源管理器」按钮的可访问名称固定,开 / 关只走状态(aria-pressed),
// 不随状态改名(否则读屏念「隐藏资源管理器,已按下」双重表达);悬浮提示仍说明点了做什么。同栏搜索 / 运行和调试一致
//(VSCode compositeBarActions updateChecked:名称不变,状态走 aria-expanded / aria-selected)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

vi.mock('../../plugins/PluginManager', () => ({ getUserPluginManager: () => null, setUserPluginManager: vi.fn() }));
vi.mock('../../shell/dock/dock-api-ref', () => ({
  openOrFocusPanel: vi.fn(),
  setDockApi: vi.fn(),
  getDockApi: vi.fn(),
  focusPanel: vi.fn(),
  subscribeDockApi: vi.fn(() => () => {}),
  runWhenDockLayoutReady: vi.fn(),
}));
vi.mock('../../lib/toggle-settings-panel', () => ({ toggleSettingsPanel: vi.fn() }));

import { IconSidebar } from '../../shell/IconSidebar';
import { useLayoutUiStore } from '../../stores/layout-ui.store';
import { getLocale, notifyLocaleChange, setLocale, t, type Locale } from '../../i18n';

let original: Locale;
beforeEach(() => {
  original = getLocale();
  useLayoutUiStore.setState({ sidebarOpen: true, sidebarWidth: 280 });
});
afterEach(() => {
  cleanup();
  act(() => {
    setLocale(original);
    notifyLocaleChange();
  });
});

describe('活动栏资源管理器按钮', () => {
  it.each(['zh', 'en', 'ko'] as const)('%s:侧栏开 / 关时名称都是「资源管理器」,状态只在 aria-pressed', (locale) => {
    act(() => {
      setLocale(locale);
      notifyLocaleChange();
    });
    render(<IconSidebar />);
    const explorer = screen.getByRole('button', { name: t('shell.iconbar.explorer') });
    expect(explorer.getAttribute('aria-pressed')).toBe('true');
    expect(explorer.getAttribute('title')).toBe(t('shell.iconbar.hide_explorer'));

    act(() => useLayoutUiStore.setState({ sidebarOpen: false }));
    expect(screen.getByRole('button', { name: t('shell.iconbar.explorer') })).toBe(explorer);
    expect(explorer.getAttribute('aria-pressed')).toBe('false');
    expect(explorer.getAttribute('title')).toBe(t('shell.iconbar.show_explorer'));
    expect(screen.queryByRole('button', { name: t('shell.iconbar.show_explorer') })).toBeNull();
  });

  it('同栏搜索 / 运行和调试同样:名称固定,状态走 aria-pressed', () => {
    render(<IconSidebar />);
    for (const key of ['shell.iconbar.search', 'shell.iconbar.run_debug'] as const) {
      expect(screen.getByRole('button', { name: t(key) }).getAttribute('aria-pressed')).toBe('false');
    }
  });
});
