// @vitest-environment jsdom
// BDD: settings-panel
// 测 SettingsPanel UI 行为(左导航 + 右内容 + 空态 + 动态注册);
// store API(activeTabId / setActiveTabId,无 isOpen / open / close)。
//
// 此 spec 在实装前会 red:
//   src/plugins/settings/SettingsPanel.tsx 不存在
//   store.ts 旧 isOpen / open / close API 已被移除

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, cleanup, act } from '@testing-library/react';

const announceMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/announce', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/announce')>()),
  announce: announceMock,
}));

import {
  SETTINGS_SEARCH_ANNOUNCE_DELAY_MS,
  SettingsPanel,
  buildSearchableSettingItems,
  buildSettingSearchHaystack,
  groupSearchResults,
  settingsNavClassName,
  settingsTabButtonClassName,
  selectMatchedSettingItems,
} from '../../plugins/settings/SettingsPanel';
import { useSettingsStore } from '../../plugins/settings/store';
import { SettingTabRegistry } from '../../plugins/registries/SettingTabRegistry';
import { SettingItemRegistry } from '../../plugins/registries/SettingItemRegistry';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import {
  EDITOR_FONT_SIZE,
  EDITOR_LINE_HEIGHT,
  TERMINAL_CURSOR_STYLE,
  TERMINAL_FONT_SIZE,
} from '../../plugins/settings/core-setting-specs';

beforeEach(() => {
  useSettingsStore.setState({ activeTabId: null, pendingSearchQuery: null });
});
afterEach(() => cleanup());

function makeReg(): SettingTabRegistry {
  const r = new SettingTabRegistry();
  r.register({ id: 'general', title: '通用', render: () => '通用内容', priority: 10 });
  r.register({ id: 'editor', title: '编辑器', render: () => '编辑器内容', priority: 20 });
  r.register({ id: 'plugins', title: '插件', render: () => '插件内容', priority: 30 });
  return r;
}

// ────────────────────────────────────────────────────────────
// 渲染:有 tab 时
// ────────────────────────────────────────────────────────────

describe('SettingsPanel · 基础渲染', () => {
  it('搜索框 placeholder label 复用,aria-label 与 placeholder 不重复查 catalog', () => {
    const src = readFileSync(join(process.cwd(), 'src/plugins/settings/SettingsPanel.tsx'), 'utf8');

    expect(src).toContain('const searchPlaceholderLabel = t(');
    expect(src).toContain('aria-label={searchPlaceholderLabel}');
    expect(src).toContain('placeholder={searchPlaceholderLabel}');
    expect(src).not.toContain("aria-label={t('settings.panel.search_placeholder')}");
    expect(src).not.toContain("placeholder={t('settings.panel.search_placeholder')}");
  });

  // 挂载 ≠ 用户打开 / 激活:重启恢复时设置面板在非活动组也会挂载,自己聚焦搜索框会抢走活动编辑器的焦点并把所在组变成
  // 活动组。打开 / 激活时的聚焦由 dock 入口(focusPanelContentWhenReady / 点 tab / 恢复后聚焦活动面板)负责。
  it('挂载时不自己聚焦搜索框(不抢已有焦点)', () => {
    const elsewhere = document.createElement('button');
    document.body.appendChild(elsewhere);
    elsewhere.focus();
    const { container } = render(<SettingsPanel registry={makeReg()} />);
    expect(container.querySelector('input')).not.toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it('渲染所有 tab + 默认选首项(priority 升序)', () => {
    const { container } = render(<SettingsPanel registry={makeReg()} />);
    const navBtns = container.querySelectorAll('nav button');
    expect(navBtns.length).toBe(3);
    expect(navBtns[0]?.textContent).toBe('通用');
    expect(container.textContent).toContain('通用内容');
  });

  // a11y(A5,A1 同族):设置面板搜索框须有 aria-label 可访问名(屏幕阅读器)。
  it('a11y · 搜索 Input 有 aria-label 可访问名', () => {
    const { container } = render(<SettingsPanel registry={makeReg()} />);
    const input = container.querySelector('input') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    const ariaLabel = input!.getAttribute('aria-label') ?? '';
    expect(ariaLabel.length).toBeGreaterThan(0);
    expect(ariaLabel).toBe(input!.getAttribute('placeholder'));
  });

  it('点击 tab → 切换右侧内容 + 写 store.activeTabId', () => {
    const { container } = render(<SettingsPanel registry={makeReg()} />);
    const navBtns = container.querySelectorAll('nav button');
    fireEvent.click(navBtns[1]!);
    expect(container.textContent).toContain('编辑器内容');
    expect(useSettingsStore.getState().activeTabId).toBe('editor');
  });

  // a11y(A11):tab 导航 active 项须用 aria-current=page 暴露选中态(原只用 className)。
  it('a11y · 当前 tab 有 aria-current=page,其余无', () => {
    const { container } = render(<SettingsPanel registry={makeReg()} />);
    const navBtns = Array.from(container.querySelectorAll('nav button'));
    // 默认选首项(通用)
    expect(navBtns[0]!.getAttribute('aria-current')).toBe('page');
    expect(navBtns[1]!.getAttribute('aria-current')).toBeNull();
    // 切到第二项 → aria-current 跟随
    fireEvent.click(navBtns[1]!);
    const after = Array.from(container.querySelectorAll('nav button'));
    expect(after[1]!.getAttribute('aria-current')).toBe('page');
    expect(after[0]!.getAttribute('aria-current')).toBeNull();
  });

  // a11y(A17,A12 同族):搜索模式下左侧 nav 仅 pointer-events-none(鼠标禁用)但键盘仍可
  // Tab/Enter → nav 按钮须 disabled,与视觉禁用一致。
  it('a11y · 搜索模式下 nav 按钮 disabled(键盘也不可触发)', () => {
    const { container } = render(<SettingsPanel registry={makeReg()} />);
    const navBtns = () => Array.from(container.querySelectorAll<HTMLButtonElement>('nav button'));
    expect(navBtns().every((b) => !b.disabled)).toBe(true); // 非搜索:可用
    // 输入搜索 → inSearch=true
    const searchInput = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'theme' } });
    expect(navBtns().length).toBeGreaterThan(0);
    expect(navBtns().every((b) => b.disabled)).toBe(true); // 搜索:全 disabled
  });

  it('store 预置 activeTabId → 渲染时直接选中该 tab', () => {
    useSettingsStore.setState({ activeTabId: 'plugins' });
    const { container } = render(<SettingsPanel registry={makeReg()} />);
    expect(container.textContent).toContain('插件内容');
  });

  it('activeTabId 指向已 unregister 的 id → 兜底首项', () => {
    useSettingsStore.setState({ activeTabId: 'no-such-tab' });
    const { container } = render(<SettingsPanel registry={makeReg()} />);
    expect(container.textContent).toContain('通用内容');
  });

  it('分类按钮焦点环内嵌(满宽按钮在 overflow-y-auto 导航里,外偏移轮廓左右被裁;同资源管理器行 / 快捷键行)', () => {
    for (const active of [true, false]) {
      expect(settingsTabButtonClassName(active).split(' ')).toContain('focus-visible:-outline-offset-1');
    }
  });

  it('nav 和 tab className 不通过数组 join 重建', () => {
    const joinSpy = vi.spyOn(Array.prototype, 'join');

    try {
      expect(settingsNavClassName(false)).toContain('opacity-100');
      expect(settingsNavClassName(true)).toContain('pointer-events-none opacity-40');
      expect(settingsTabButtonClassName(true)).toContain('border-accent bg-hover text-fg');
      expect(settingsTabButtonClassName(false)).toContain(
        'border-transparent text-fg-muted hover:bg-hover/50',
      );
      expect(joinSpy).not.toHaveBeenCalled();
    } finally {
      joinSpy.mockRestore();
    }
  });
});

// ────────────────────────────────────────────────────────────
// 空态
// ────────────────────────────────────────────────────────────

describe('SettingsPanel · 空态', () => {
  it('无 tab 注册 → 显示"暂无设置项"', () => {
    const { container } = render(<SettingsPanel registry={new SettingTabRegistry()} />);
    expect(container.textContent).toContain('暂无设置项');
  });
});

// ────────────────────────────────────────────────────────────
// 动态 register / unregister
// ────────────────────────────────────────────────────────────

describe('SettingsPanel · 动态 registry', () => {
  it('运行时 register 新 tab → 列表自动更新', () => {
    const reg = new SettingTabRegistry();
    const { container } = render(<SettingsPanel registry={reg} />);
    expect(container.querySelectorAll('nav button').length).toBe(0);
    act(() => {
      reg.register({
        id: 'late',
        title: '晚到',
        render: () => '内容',
      });
    });
    expect(container.querySelectorAll('nav button').length).toBe(1);
  });

  it('运行时 dispose 当前 active tab 的 disposable → 兜底首项', () => {
    const reg = new SettingTabRegistry();
    reg.register({ id: 'general', title: '通用', render: () => '通用内容', priority: 10 });
    const editorD = reg.register({
      id: 'editor',
      title: '编辑器',
      render: () => '编辑器内容',
      priority: 20,
    });
    useSettingsStore.setState({ activeTabId: 'editor' });
    const { container } = render(<SettingsPanel registry={reg} />);
    expect(container.textContent).toContain('编辑器内容');
    act(() => editorD.dispose());
    expect(container.textContent).toContain('通用内容');
  });
});

// ────────────────────────────────────────────────────────────
// store API 形态(决策 #2:关 panel 不 reset)
// ────────────────────────────────────────────────────────────

// ────────────────────────────────────────────────────────────
// 搜索模式
// ────────────────────────────────────────────────────────────

describe('SettingsPanel · 搜索模式', () => {
  function makeItemReg(): SettingItemRegistry {
    const r = new SettingItemRegistry();
    r.register({
      id: 'general.theme',
      category: 'general',
      title: '主题',
      description: 'Light / Dark',
      type: 'select',
      default: 'dark',
      enum: [
        { value: 'dark', label: 'Dark' },
        { value: 'light', label: 'Light' },
      ],
    });
    r.register({
      id: 'editor.fontSize',
      category: 'editor',
      title: '字号',
      description: '编辑器字体大小',
      type: 'number',
      default: 14,
    });
    r.register({
      id: 'plugins.foo.bar',
      category: 'pluginland',
      title: 'Plugin Bar',
      type: 'boolean',
      default: false,
    });
    return r;
  }

  beforeEach(() => {
    useSettingsValuesStore.setState({ values: {} });
  });

  it('搜索匹配单次遍历 searchable,不先 filter 再 map', () => {
    const itemA = {
      id: 'general.theme',
      category: 'general',
      title: '主题',
      type: 'boolean',
      default: false,
    } as const;
    const itemB = {
      id: 'editor.fontSize',
      category: 'editor',
      title: '字号',
      type: 'number',
      default: 14,
    } as const;
    const searchable = [
      { item: itemA, haystack: 'general theme' },
      { item: itemB, haystack: 'editor font size' },
    ] as const;
    const filterSpy = vi.spyOn(Array.prototype, 'filter');

    try {
      const matched = selectMatchedSettingItems(searchable, 'theme');
      const filterCallsOnSearchable = filterSpy.mock.contexts.filter(
        (ctx) => ctx === searchable,
      ).length;

      expect(filterCallsOnSearchable).toBe(0);
      expect(matched).toEqual([itemA]);
      expect(selectMatchedSettingItems.toString()).not.toContain('matched.push(');
    } finally {
      filterSpy.mockRestore();
    }
  });

  it('空 searchable 搜索 → 稳定空匹配结果,不 lower-case query', () => {
    const lowerSpy = vi.spyOn(String.prototype, 'toLowerCase');

    try {
      expect(selectMatchedSettingItems([], 'theme')).toEqual([]);
      expect(selectMatchedSettingItems([], 'theme')).toBe(selectMatchedSettingItems([], 'other'));
      expect(lowerSpy).not.toHaveBeenCalled();
    } finally {
      lowerSpy.mockRestore();
    }
  });

  it('小写 query 搜索不调用 toLowerCase', () => {
    const item = {
      id: 'general.theme',
      category: 'general',
      title: '主题',
      type: 'boolean',
      default: false,
    } as const;
    const searchable = [{ item, haystack: 'theme general' }];
    const lowerSpy = vi.spyOn(String.prototype, 'toLowerCase');

    try {
      expect(selectMatchedSettingItems(searchable, 'theme')).toEqual([item]);
      expect(lowerSpy.mock.contexts.some((ctx) => String(ctx) === 'theme')).toBe(false);
      expect(selectMatchedSettingItems(searchable, 'THEME')).toEqual([item]);
    } finally {
      lowerSpy.mockRestore();
    }
  });

  it('非空 searchable 无匹配 → 复用稳定空匹配结果', () => {
    const item = {
      id: 'general.theme',
      category: 'general',
      title: '主题',
      type: 'boolean',
      default: false,
    } as const;
    const searchable = [{ item, haystack: 'theme general' }];

    const a = selectMatchedSettingItems(searchable, 'not-found');
    const b = selectMatchedSettingItems(searchable, 'still-not-found');

    expect(a).toEqual([]);
    expect(b).toBe(a);
  });

  it('非空 searchable 无匹配路径不预分配 matched 数组', () => {
    const src = readFileSync(join(process.cwd(), 'src/plugins/settings/SettingsPanel.tsx'), 'utf8');

    expect(src).toContain('let matched: SettingItemSpec[] | null = null;');
    expect(src).not.toContain('const matched = new Array<SettingItemSpec>(searchable.length);');
  });

  it('搜索 haystack 列表构造预分配数组,不调用 items.map', () => {
    const items = [
      {
        id: 'general.theme',
        category: 'general',
        title: '主题',
        description: 'Light / Dark',
        type: 'boolean',
        default: false,
      },
      {
        id: 'editor.fontSize',
        category: 'editor',
        title: '字号',
        type: 'number',
        default: 14,
      },
    ] as const;
    const mapSpy = vi.spyOn(items, 'map');

    try {
      const searchable = buildSearchableSettingItems(items);
      expect(searchable.map((entry) => entry.item.id)).toEqual([
        'general.theme',
        'editor.fontSize',
      ]);
      expect(searchable[0]?.haystack).toContain('light / dark');
      expect(mapSpy).not.toHaveBeenCalled();
    } finally {
      mapSpy.mockRestore();
    }
  });

  // 边界审计第 100 轮:枚举选项的显示名 / 值参与搜索(VSCode SettingMatches 含 enum)
  it('搜索源含枚举选项的显示名与值', () => {
    const hay = buildSettingSearchHaystack({
      id: 'x.mode',
      category: 'general',
      title: 'Mode',
      type: 'select',
      default: 'off',
      enum: [
        { value: 'onFocusChange', label: 'On Focus Change' },
        { value: 'off', label: 'Never' },
      ],
    });
    expect(hay).toContain('on focus change');
    expect(hay).toContain('onfocuschange');
    expect(hay).toContain('never');
  });

  it('已小写搜索 haystack 源不调用 toLowerCase', () => {
    const lowerSpy = vi.spyOn(String.prototype, 'toLowerCase');

    try {
      expect(
        buildSettingSearchHaystack({
          id: 'general.theme',
          category: 'general',
          title: 'theme',
          description: 'switch mode',
          type: 'boolean',
          default: false,
        }),
      ).toBe('theme switch mode general.theme theme switch mode');
      expect(
        lowerSpy.mock.contexts.some(
          (ctx) => String(ctx) === 'theme switch mode general.theme theme switch mode',
        ),
      ).toBe(false);
      expect(
        buildSettingSearchHaystack({
          id: 'General.Theme',
          category: 'general',
          title: 'Theme',
          description: 'Switch Mode',
          type: 'boolean',
          default: false,
        }),
      ).toBe('theme switch mode general.theme theme switch mode');
    } finally {
      lowerSpy.mockRestore();
    }
  });

  it('空设置项 → 稳定空 searchable 列表', () => {
    expect(buildSearchableSettingItems([])).toEqual([]);
    expect(buildSearchableSettingItems([])).toBe(buildSearchableSettingItems([]));
  });

  it('搜索结果分组不通过 Array.from(entries).map 生成中间数组', () => {
    const itemA = {
      id: 'general.theme',
      category: 'general',
      title: '主题',
      type: 'boolean',
      default: false,
    } as const;
    const itemB = {
      id: 'editor.fontSize',
      category: 'editor',
      title: '字号',
      type: 'number',
      default: 14,
    } as const;
    const arrayFromSpy = vi.spyOn(Array, 'from');

    try {
      const buckets = groupSearchResults([itemA, itemB]);
      expect(arrayFromSpy).not.toHaveBeenCalled();
      expect(buckets.map((bucket) => bucket.key)).toEqual(['general', 'editor']);
      expect(buckets[0]?.items).toEqual([itemA]);
      expect(buckets[1]?.items).toEqual([itemB]);
      expect(groupSearchResults.toString()).not.toContain('buckets.push(');
      expect(groupSearchResults.toString()).not.toContain('.push(');
    } finally {
      arrayFromSpy.mockRestore();
    }
  });

  it('单个搜索结果分组走快路径,不构造 Map', () => {
    const item = {
      id: 'editor.fontSize',
      category: 'editor',
      title: '字号',
      type: 'number',
      default: 14,
    } as const;
    const mapGetSpy = vi.spyOn(Map.prototype, 'get');

    try {
      const buckets = groupSearchResults([item]);
      expect(buckets).toHaveLength(1);
      expect(buckets[0]?.key).toBe('editor');
      expect(buckets[0]?.items).toEqual([item]);
      expect(mapGetSpy).not.toHaveBeenCalled();
    } finally {
      mapGetSpy.mockRestore();
    }
  });

  it('同一 category 的多条搜索结果复用输入 items,不构造 Map', () => {
    const itemA = {
      id: 'editor.fontSize',
      category: 'editor',
      title: '字号',
      type: 'number',
      default: 14,
    } as const;
    const itemB = {
      id: 'editor.tabSize',
      category: 'editor',
      title: 'Tab',
      type: 'number',
      default: 2,
    } as const;
    const items = [itemA, itemB];
    const OriginalMap = globalThis.Map;
    let mapCtorCount = 0;
    class CountingMap<K, V> extends OriginalMap<K, V> {
      constructor(entries?: readonly (readonly [K, V])[] | null) {
        mapCtorCount += 1;
        super(entries);
      }
    }
    globalThis.Map = CountingMap as MapConstructor;

    try {
      const buckets = groupSearchResults(items);

      expect(buckets).toEqual([{ key: 'editor', label: '编辑器', items }]);
      expect(buckets[0]?.items).toBe(items);
      expect(mapCtorCount).toBe(0);
    } finally {
      globalThis.Map = OriginalMap;
    }
  });

  it('空搜索结果分组走快路径,不构造 Map', () => {
    const OriginalMap = globalThis.Map;
    let mapCtorCount = 0;
    class CountingMap<K, V> extends OriginalMap<K, V> {
      constructor(entries?: readonly (readonly [K, V])[] | null) {
        mapCtorCount += 1;
        super(entries);
      }
    }
    globalThis.Map = CountingMap as MapConstructor;

    try {
      expect(groupSearchResults([])).toEqual([]);
      expect(groupSearchResults([])).toBe(groupSearchResults([]));
      expect(mapCtorCount).toBe(0);
    } finally {
      globalThis.Map = OriginalMap;
    }
  });

  it('搜索 haystack 包含本地化字段/id/raw fallback,且不通过数组 join 拼接', () => {
    const joinSpy = vi.spyOn(Array.prototype, 'join');
    try {
      const haystack = buildSettingSearchHaystack({
        id: 'editor.fontSize',
        category: 'editor',
        title: 'Font Size Raw',
        description: 'Raw Description',
        type: 'number',
        default: 14,
      });

      expect(joinSpy).not.toHaveBeenCalled();
      expect(haystack).toContain('font size raw');
      expect(haystack).toContain('raw description');
      expect(haystack).toContain('editor.fontsize');
    } finally {
      joinSpy.mockRestore();
    }
  });

  // 第 92 轮:在搜索结果里切换界面语言,按新语言文案重新过滤 → 刚操作的行消失、焦点掉到 body
  it('搜索结果里切换界面语言:不重新过滤,结果行留在原处(改查询后才按新语言匹配)', async () => {
    const { setLocale: set, notifyLocaleChange } = await import('../../i18n');
    const setLocale = (l: 'zh' | 'en'): void => {
      set(l);
      notifyLocaleChange();
    };
    const items = new SettingItemRegistry();
    items.register({
      id: 'general.language',
      category: 'general',
      title: 'Language',
      titleKey: 'settings.general.language.title',
      type: 'select',
      default: 'zh',
      enum: [
        { value: 'zh', label: '中文' },
        { value: 'en', label: 'English' },
      ],
    });
    setLocale('zh');
    try {
      const { container } = render(<SettingsPanel registry={makeReg()} itemRegistry={items} />);
      const input = container.querySelector('input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: '语言' } });
      expect(container.querySelectorAll('[data-setting-row="general.language"]')).toHaveLength(1);
      const heading = () => container.querySelector('h3')?.textContent;
      expect(heading()).toBe('通用');
      act(() => setLocale('en'));
      expect(container.querySelectorAll('[data-setting-row="general.language"]')).toHaveLength(1);
      // 分组标题跟着换语言(不重新过滤 ≠ 不重新翻译)
      expect(heading()).toBe('General');
      fireEvent.change(input, { target: { value: '语言 ' } });
      fireEvent.change(input, { target: { value: '语' } });
      expect(container.querySelectorAll('[data-setting-row="general.language"]')).toHaveLength(0);
    } finally {
      act(() => setLocale('zh'));
    }
  });

  it('搜索框输入 → 左 nav 半透明 + 右侧渲染搜索结果', () => {
    const { container } = render(
      <SettingsPanel registry={makeReg()} itemRegistry={makeItemReg()} />,
    );
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '主题' } });
    expect(container.textContent).toMatch(/匹配\s*1\s*项/);
    expect(container.querySelector('nav')!.className).toContain('opacity-40');
  });

  // a11y(A54):匹配数量 / 无结果经常驻播报区播报(VSCode renderResultCountMessages → aria.status)。计数行随搜索结果区
  // 挂载,自身做 live region 时与内容同一次提交出现,从空查询开始搜索的第一次结果读屏不播报。
  it('a11y · 结果计数经常驻播报区播报:从空查询开始的第一次也播,输入停下后才播一次,计数行本身不是 live region', () => {
    vi.useFakeTimers();
    try {
      announceMock.mockClear();
      const { container } = render(
        <SettingsPanel registry={makeReg()} itemRegistry={makeItemReg()} />,
      );
      const input = container.querySelector('input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: '主' } });
      fireEvent.change(input, { target: { value: '主题' } });
      expect(announceMock).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(SETTINGS_SEARCH_ANNOUNCE_DELAY_MS));
      expect(announceMock).toHaveBeenCalledTimes(1);
      expect(announceMock.mock.calls[0]![0]).toMatch(/匹配\s*1\s*项/);
      expect(container.querySelector('[role=status], [aria-live]')).toBeNull();

      fireEvent.change(input, { target: { value: 'zzz_no_match' } });
      act(() => vi.advanceTimersByTime(SETTINGS_SEARCH_ANNOUNCE_DELAY_MS));
      expect(announceMock).toHaveBeenCalledTimes(2);
      expect(announceMock.mock.calls[1]![0]).toContain('未找到匹配');

      // 离开搜索:待播的计数作废
      fireEvent.change(input, { target: { value: '主题' } });
      fireEvent.change(input, { target: { value: '' } });
      act(() => vi.advanceTimersByTime(SETTINGS_SEARCH_ANNOUNCE_DELAY_MS));
      expect(announceMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // VSCode settingsEditor2:目录切换分类后 settingsTree.scrollTop = 0;输入触发的搜索完成后(onDidFinishSearch)同样归零。
  it('切换分类、查询改变(进入 / 换词 / 离开搜索)后内容区回到顶部;同一查询内结果刷新不归零', () => {
    const itemReg = makeItemReg();
    const { container } = render(<SettingsPanel registry={makeReg()} itemRegistry={itemReg} />);
    const content = container.querySelector('nav')!.nextElementSibling as HTMLElement;
    const input = container.querySelector('input') as HTMLInputElement;
    const navBtns = () => container.querySelectorAll('nav button');

    content.scrollTop = 500;
    fireEvent.click(navBtns()[1]!);
    expect(content.scrollTop).toBe(0);

    // 点当前分类:不算切换
    content.scrollTop = 300;
    fireEvent.click(navBtns()[1]!);
    expect(content.scrollTop).toBe(300);

    fireEvent.change(input, { target: { value: 'a' } });
    expect(content.scrollTop).toBe(0);
    content.scrollTop = 200;
    fireEvent.change(input, { target: { value: 'a ' } }); // 规范化后查询不变
    expect(content.scrollTop).toBe(200);
    act(() => {
      itemReg.register({ id: 'plugins.late.a', title: 'Late A', type: 'boolean', default: false, category: 'pluginland' });
    });
    expect(content.scrollTop).toBe(200);
    fireEvent.change(input, { target: { value: 'ab' } });
    expect(content.scrollTop).toBe(0);

    content.scrollTop = 200;
    fireEvent.change(input, { target: { value: '' } });
    expect(content.scrollTop).toBe(0);
  });

  it('match 命中 title / description / id', () => {
    const { container } = render(
      <SettingsPanel registry={makeReg()} itemRegistry={makeItemReg()} />,
    );
    const input = container.querySelector('input') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '编辑器字体' } });
    expect(container.textContent).toContain('字号');

    fireEvent.change(input, { target: { value: 'plugins.foo' } });
    expect(container.textContent).toContain('Plugin Bar');
  });

  it('无匹配 → 「未找到匹配」', () => {
    const { container } = render(
      <SettingsPanel registry={makeReg()} itemRegistry={makeItemReg()} />,
    );
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'zzz_no_match' } });
    expect(container.textContent).toContain('未找到匹配');
  });

  it('搜索结果按 category 分桶,内置 category 有中文 label,自定义 fallback raw', () => {
    const { container } = render(
      <SettingsPanel registry={makeReg()} itemRegistry={makeItemReg()} />,
    );
    const input = container.querySelector('input') as HTMLInputElement;
    // 搜 全部 → general/editor/pluginland 三个 bucket
    fireEvent.change(input, { target: { value: '' } });
    // 空 query 应离开搜索模式
    expect(container.textContent).not.toContain('匹配');

    // 搜 a 命中所有(包含 description / title)
    fireEvent.change(input, { target: { value: 'a' } });
    const headers = Array.from(container.querySelectorAll('h3')).map((h) => h.textContent);
    // pluginland 是自定义 category,fallback raw 显示
    expect(headers).toContain('pluginland');
    // 内置 category 应显示中文 label
    if (container.textContent!.includes('字号')) {
      expect(headers).toContain('编辑器');
    }
  });

  it('清空搜索 → 回普通模式,左 nav 不再半透明', () => {
    const { container } = render(
      <SettingsPanel registry={makeReg()} itemRegistry={makeItemReg()} />,
    );
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '主题' } });
    expect(container.querySelector('nav')!.className).toContain('opacity-40');

    fireEvent.change(input, { target: { value: '' } });
    expect(container.querySelector('nav')!.className).not.toContain('opacity-40');
  });

  // 对齐 VSCode 设置编辑器搜索框:有内容时 Esc 清空并就地消费(不冒泡到外层 Esc 处理);空时不拦截。
  it('搜索框有内容时 Esc 清空并阻止冒泡;空时不拦截', () => {
    const outer = vi.fn();
    const { container } = render(
      <div onKeyDown={(e) => outer(e.key)}>
        <SettingsPanel registry={makeReg()} itemRegistry={makeItemReg()} />
      </div>,
    );
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '主题' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('');
    expect(container.querySelector('nav')!.className).not.toContain('opacity-40');
    expect(outer).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(outer).toHaveBeenCalledWith('Escape');
  });

  it('输入法组字中的 Esc 不清空搜索', () => {
    const { container } = render(
      <SettingsPanel registry={makeReg()} itemRegistry={makeItemReg()} />,
    );
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '主题' } });
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(input.value).toBe('主题');
  });

  // VSCode 设置编辑器 `@id:a,b`(settingsTreeModels parseQuery idRegex + matchesAnyId):逗号分隔的设置 id,`*` 结尾按前缀;
  // 其余文字照常子串匹配。
  it('@id: 过滤:只列出给定 id 的设置项(* 结尾按前缀),与其余文字同时生效', () => {
    const { container } = render(
      <SettingsPanel registry={makeReg()} itemRegistry={makeItemReg()} />,
    );
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '@id:editor.fontSize,general.theme,no.such' } });
    expect(container.textContent).toMatch(/匹配\s*2\s*项/);
    expect(container.textContent).toContain('字号');
    expect(container.textContent).toContain('主题');
    expect(container.textContent).not.toContain('Plugin Bar');

    fireEvent.change(input, { target: { value: '@id:plugins.*' } });
    expect(container.textContent).toMatch(/匹配\s*1\s*项/);
    expect(container.textContent).toContain('Plugin Bar');

    fireEvent.change(input, { target: { value: '@id:editor.fontSize,general.theme 主题' } });
    expect(container.textContent).toMatch(/匹配\s*1\s*项/);
    expect(container.textContent).not.toContain('字号');
  });

  // VSCode preferencesService.openSettings({ query }) → 设置编辑器搜索框填入查询并聚焦(focusSearch: true)。
  it('带查询打开(requestSearchQuery):挂载时 / 已打开时都把查询填进搜索框并聚焦,只取用一次', () => {
    useSettingsStore.getState().requestSearchQuery('@id:general.theme');
    const { container } = render(
      <SettingsPanel registry={makeReg()} itemRegistry={makeItemReg()} />,
    );
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('@id:general.theme');
    expect(document.activeElement).toBe(input);
    expect(container.textContent).toMatch(/匹配\s*1\s*项/);
    expect(useSettingsStore.getState().pendingSearchQuery).toBeNull();

    // 已打开:焦点在别处、搜索框里是别的词 → 再请求一次照样填入并聚焦
    fireEvent.change(input, { target: { value: '字号' } });
    input.blur();
    act(() => useSettingsStore.getState().requestSearchQuery('@id:plugins.foo.bar'));
    expect(input.value).toBe('@id:plugins.foo.bar');
    expect(document.activeElement).toBe(input);
    expect(container.textContent).toContain('Plugin Bar');
  });

  it('全空白 query 视为非搜索模式', () => {
    const { container } = render(
      <SettingsPanel registry={makeReg()} itemRegistry={makeItemReg()} />,
    );
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '   ' } });
    expect(container.textContent).not.toContain('匹配');
    expect(container.textContent).not.toContain('未找到');
  });
});

describe('useSettingsStore · API 形态', () => {
  it('只有 activeTabId / setActiveTabId,无 isOpen/open/close', () => {
    const state = useSettingsStore.getState() as unknown as Record<string, unknown>;
    expect('activeTabId' in state).toBe(true);
    expect('setActiveTabId' in state).toBe(true);
    expect('isOpen' in state).toBe(false);
    expect('open' in state).toBe(false);
    expect('close' in state).toBe(false);
  });

  it('setActiveTabId 写入状态', () => {
    useSettingsStore.getState().setActiveTabId('foo');
    expect(useSettingsStore.getState().activeTabId).toBe('foo');
  });

  it('setActiveTabId 写入相同 id 时不通知订阅者', () => {
    useSettingsStore.setState({ activeTabId: 'foo' });
    const listener = vi.fn();
    const unsubscribe = useSettingsStore.subscribe(listener);

    try {
      useSettingsStore.getState().setActiveTabId('foo');

      expect(useSettingsStore.getState().activeTabId).toBe('foo');
      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('panel unmount 后 activeTabId 仍保留(决策 #2)', () => {
    const reg = makeReg();
    const { container, unmount } = render(<SettingsPanel registry={reg} />);
    fireEvent.click(container.querySelectorAll('nav button')[2]!); // plugins
    expect(useSettingsStore.getState().activeTabId).toBe('plugins');
    unmount();
    // store 不变 — 重新打开还在 plugins
    expect(useSettingsStore.getState().activeTabId).toBe('plugins');
  });
});

// ────────────────────────────────────────────────────────────
// 搜索:多词(AND)、关键词别名、@modified(对齐 VSCode preferencesSearch SettingMatches / settingsTreeModels parseQuery)
// ────────────────────────────────────────────────────────────

describe('SettingsPanel · 搜索按词匹配与 @modified', () => {
  const ids = (list: readonly { id: string }[]): string[] => list.map((s) => s.id);
  const core = () =>
    buildSearchableSettingItems([EDITOR_FONT_SIZE, EDITOR_LINE_HEIGHT, TERMINAL_FONT_SIZE, TERMINAL_CURSOR_STYLE]);

  beforeEach(() => {
    useSettingsValuesStore.setState({ values: {} });
  });

  // VSCode SettingMatches:查询按空格拆词,每个词都须命中(词序无关)。整串 includes 时 `editor font` 无结果。
  it('多个词按空白拆开、每个词都须命中(AND),词序无关', () => {
    const searchable = core();
    expect(ids(selectMatchedSettingItems(searchable, 'editor font'))).toEqual(['editor.fontSize']);
    expect(ids(selectMatchedSettingItems(searchable, 'font editor'))).toEqual(['editor.fontSize']);
    expect(ids(selectMatchedSettingItems(searchable, 'terminal   font'))).toEqual(['terminal.integrated.fontSize']);
    expect(ids(selectMatchedSettingItems(searchable, 'editor cursor'))).toEqual([]);
  });

  // VSCode 设置 schema 的 keywords:同义说法参与搜索。中文标题是「字号」,搜「字体大小」也要找到。
  it('关键词别名:中文「字体大小」找到编辑器与终端的字号', () => {
    expect(ids(selectMatchedSettingItems(core(), '字体大小'))).toEqual([
      'editor.fontSize',
      'terminal.integrated.fontSize',
    ]);
    expect(ids(selectMatchedSettingItems(core(), '终端 字体大小'))).toEqual(['terminal.integrated.fontSize']);
  });

  it('@modified 只列已修改的设置项,可与其余词、@id: 组合', () => {
    const searchable = core();
    const modified = new Set(['editor.fontSize', 'terminal.integrated.cursorStyle']);
    const isModified = (id: string) => modified.has(id);
    expect(ids(selectMatchedSettingItems(searchable, '@modified', isModified))).toEqual([
      'editor.fontSize',
      'terminal.integrated.cursorStyle',
    ]);
    expect(ids(selectMatchedSettingItems(searchable, '@modified font', isModified))).toEqual(['editor.fontSize']);
    expect(ids(selectMatchedSettingItems(searchable, 'font @modified', isModified))).toEqual(['editor.fontSize']);
    expect(
      ids(selectMatchedSettingItems(searchable, '@modified @id:terminal.*', isModified)),
    ).toEqual(['terminal.integrated.cursorStyle']);
    // 不是独立的 @modified 词(如 @modifiedx)不当过滤
    expect(ids(selectMatchedSettingItems(searchable, '@modifiedx', isModified))).toEqual([]);
  });

  it('界面:输入 @modified 列出有 override 的设置项;在结果里重置不会让该行立刻消失(VSCode 只刷新该行)', () => {
    const reg = new SettingItemRegistry();
    reg.register(EDITOR_FONT_SIZE);
    reg.register(TERMINAL_FONT_SIZE);
    useSettingsValuesStore.setState({ values: { 'editor.fontSize': 16 } });
    const { container } = render(<SettingsPanel registry={makeReg()} itemRegistry={reg} />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '@modified' } });
    expect(container.textContent).toMatch(/匹配\s*1\s*项/);
    const row = container.querySelector('[data-setting-row="editor.fontSize"]');
    expect(row).not.toBeNull();
    expect(container.querySelector('[data-setting-row="terminal.integrated.fontSize"]')).toBeNull();
    act(() => useSettingsValuesStore.getState().reset('editor.fontSize'));
    expect(container.querySelector('[data-setting-row="editor.fontSize"]')).not.toBeNull();
    // 重新搜索才按新的已修改集合过滤
    fireEvent.change(input, { target: { value: '@modified font' } });
    fireEvent.change(input, { target: { value: '@modified' } });
    expect(container.querySelector('[data-setting-row="editor.fontSize"]')).toBeNull();
  });
});

// ────────────────────────────────────────────────────────────
// 滚轮经过已聚焦的数字框:滚动列表,不步进数值
// ────────────────────────────────────────────────────────────

describe('SettingsPanel · 数字框上的滚轮', () => {
  beforeEach(() => useSettingsValuesStore.setState({ values: {} }));

  // VSCode 设置树列表(ScrollableElement alwaysConsumeMouseWheel,非 passive wheel 监听 preventDefault)自己滚动并消费滚轮,
  // Chromium 对已聚焦数字框的滚轮步进不执行。此前滚轮改了字号 / 缩放级别,列表不动。
  function setup() {
    const reg = new SettingItemRegistry();
    reg.register(EDITOR_FONT_SIZE);
    const { container } = render(<SettingsPanel registry={makeReg()} itemRegistry={reg} />);
    fireEvent.change(container.querySelector('input')!, { target: { value: '@id:editor.fontSize' } });
    const num = container.querySelector('input[type="number"]') as HTMLInputElement;
    const content = container.querySelector('nav')!.nextElementSibling as HTMLElement;
    const scrollBy = vi.fn();
    content.scrollBy = scrollBy as unknown as HTMLElement['scrollBy'];
    return { num, scrollBy };
  }

  it('已聚焦数字框上的滚轮:阻止默认(数值不变)并把位移交给内容区滚动', () => {
    const { num, scrollBy } = setup();
    num.focus();
    const ev = new WheelEvent('wheel', { deltaY: 120, deltaX: 0, bubbles: true, cancelable: true });
    num.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(scrollBy).toHaveBeenCalledWith({ left: 0, top: 120 });
  });

  it('按行(deltaMode=1)的滚轮按行高折算像素', () => {
    const { num, scrollBy } = setup();
    num.focus();
    num.dispatchEvent(new WheelEvent('wheel', { deltaY: 3, deltaMode: 1, bubbles: true, cancelable: true }));
    expect(scrollBy).toHaveBeenCalledWith({ left: 0, top: 3 * 16 });
  });

  it('未聚焦的数字框不拦截(浏览器默认即滚动列表)', () => {
    const { num, scrollBy } = setup();
    const ev = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    num.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(scrollBy).not.toHaveBeenCalled();
  });
});
