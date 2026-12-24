// 设置 Panel(VSCode 同款 — dockview 工作区里的普通 panel,不再是 Modal)。
// 顶部搜索框 + 左侧 tab 导航 + 右侧内容,h-full 占满 dockview 分配的空间。
// 搜索模式(query 非空)→ 右侧渲染所有命中的 SettingItem 列表,左侧 nav 灰显。
// 普通模式 → 按 active tab 走 spec.render();订阅 SettingTabRegistry +
// SettingItemRegistry,plugin 运行时 register/dispose 自动反映。
//
// BDD: src/__tests__/settings-panel/

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconButton, Input, MenuItem } from '@/design';
import { announce } from '@/lib/announce';
import { DropdownMenu } from '@/lib/dropdown-menu';
import { useRefocusRemountedItem } from '@/lib/use-refocus-remounted-item';
import { isImeComposing } from '@/design/ime';
import { clampSearchQuery, MAX_SEARCH_QUERY_LEN, normalizeSearchQuery } from '@/lib/search-query';
import { coApp } from '@/plugins/co-app';
import { useRegistry } from '../registries/useRegistry';
import type { SettingItemRegistry, SettingItemSpec } from '../registries/SettingItemRegistry';
import type { SettingTabRegistry, SettingTabSpec } from '../registries/SettingTabRegistry';
import { PluginRenderBoundary } from '../PluginRenderBoundary';
import { SettingItemRow } from './SettingItemRow';
import { useSettingsStore } from './store';
import { useSettingsValuesStore } from './values-store';
import { useT, useLocale, tWithFallback } from '@/i18n';
import { lowerIfNeeded } from '../../../electron/shared/lower-if-needed';
import { groupKeepingOrder } from '@/lib/group-keeping-order';
import { firstGrapheme } from '@/lib/first-grapheme';
import { usePluginNameOf } from '../use-user-plugin-list';
import { settingSectionOf, type PluginNameOf } from './plugin-setting-sections';
import { firstSettingRow, handleSettingsListKeyDown, hasKeyModifier } from './settings-list-keyboard';

interface SettingsPanelProps {
  /** 默认用全局 coApp.settingTabs;测试可注入隔离 registry. */
  readonly registry?: SettingTabRegistry;
  /** 默认用全局 coApp.settingItems;测试可注入隔离 registry. */
  readonly itemRegistry?: SettingItemRegistry;
}

// 窄面板(设置面板宽 < 42rem,容器查询 @container/settings)时左侧导航收成只显示图标的窄栏(文字转 sr-only,
// 悬停 title 提示),把宽度让给右侧设置内容 —— 对齐 VSCode 设置编辑器窄宽时收起目录(TOC)。固定 180px 时
// 800 宽窗口里右侧只剩 ~230px,设置描述一行一个词。
const SETTINGS_NAV_BASE_CLASS_NAME =
  'flex w-[180px] shrink-0 flex-col overflow-y-auto border-r border-line bg-panel-soft py-2 text-xs transition-opacity @max-2xl/settings:w-auto';
const SETTINGS_NAV_SEARCH_CLASS_NAME = `${SETTINGS_NAV_BASE_CLASS_NAME} pointer-events-none opacity-40`;
const SETTINGS_NAV_NORMAL_CLASS_NAME = `${SETTINGS_NAV_BASE_CLASS_NAME} opacity-100`;

// 焦点环内嵌(focus-visible:-outline-offset-1):满宽按钮在 overflow-y-auto 导航里,全局 1px 外偏移轮廓左右被裁
//(VSCode 设置 TOC 列表行同为内嵌轮廓;同资源管理器行 / 快捷键行)。
const SETTINGS_TAB_BUTTON_BASE_CLASS_NAME =
  'flex w-full items-center gap-2 border-l-2 px-4 py-2 text-left transition focus-visible:-outline-offset-1 @max-2xl/settings:justify-center @max-2xl/settings:px-3';
/** 导航项文字:窄面板时视觉隐藏(仍是按钮可访问名),由图标 / 首字占位。 */
export const SETTINGS_TAB_LABEL_COLLAPSIBLE_CLASS_NAME = 'truncate @max-2xl/settings:sr-only';
/**
 * 无图标的(插件)导航项窄面板时显示首字代替图标;宽面板下 invisible 仍占图标位宽度,文字与有图标的内置页签左对齐
 *(hidden 不占位会让文字左移一个图标位)。
 */
const SETTINGS_TAB_INITIAL_CLASS_NAME =
  'invisible inline-flex h-4 w-4 shrink-0 items-center justify-center font-medium uppercase before:content-[attr(data-initial)] @max-2xl/settings:visible @max-2xl/settings:inline-flex';
/** 右侧内容区:窄面板时缩小内边距。 */
export const SETTINGS_CONTENT_CLASS_NAME =
  'min-w-0 flex-1 overflow-y-auto px-4 py-4 text-xs text-fg-muted @2xl/settings:px-8 @2xl/settings:py-6';
/** 搜索结果计数在输入停下多久后播报(VSCode settingsEditor2 SEARCH_DEBOUNCE)。 */
export const SETTINGS_SEARCH_ANNOUNCE_DELAY_MS = 200;
const SETTINGS_TAB_BUTTON_ACTIVE_CLASS_NAME = `${SETTINGS_TAB_BUTTON_BASE_CLASS_NAME} border-accent bg-hover text-fg`;
const SETTINGS_TAB_BUTTON_INACTIVE_CLASS_NAME = `${SETTINGS_TAB_BUTTON_BASE_CLASS_NAME} border-transparent text-fg-muted hover:bg-hover/50`;

export function settingsNavClassName(inSearch: boolean): string {
  return inSearch ? SETTINGS_NAV_SEARCH_CLASS_NAME : SETTINGS_NAV_NORMAL_CLASS_NAME;
}

export function settingsTabButtonClassName(active: boolean): string {
  return active ? SETTINGS_TAB_BUTTON_ACTIVE_CLASS_NAME : SETTINGS_TAB_BUTTON_INACTIVE_CLASS_NAME;
}

/** 一条设置项的搜索源:本地化标题/描述 + id + raw fallback,全 lowercase. */
export interface SearchableSettingItem {
  readonly item: SettingItemSpec;
  readonly haystack: string;
}

const EMPTY_SEARCHABLE_SETTING_ITEMS: SearchableSettingItem[] = [];
const EMPTY_MATCHED_SETTING_ITEMS: readonly SettingItemSpec[] = [];

export function buildSettingSearchHaystack(item: SettingItemSpec): string {
  const displayTitle = tWithFallback(item.titleKey, item.title);
  const displayDescription = tWithFallback(item.descriptionKey, item.description ?? '');
  // 搜索关键词(VSCode 设置 schema 的 keywords,随描述一起参与匹配):同义说法,如中文「字体大小」之于标题「字号」。
  const keywords = item.keywordsKey ? ` ${tWithFallback(item.keywordsKey, '')}` : '';
  // 枚举选项的显示名与值也参与匹配(VSCode SettingMatches:enum / enumDescriptions;此前搜「浅色」「off」找不到对应的设置)
  let options = '';
  for (const option of item.enum ?? []) options += ` ${tWithFallback(option.labelKey, option.label)} ${option.value}`;
  return lowerIfNeeded(
    `${displayTitle} ${displayDescription}${keywords} ${item.id} ${item.title} ${item.description ?? ''}${options}`,
  );
}

export function buildSearchableSettingItems(
  items: readonly SettingItemSpec[],
): SearchableSettingItem[] {
  if (items.length === 0) return EMPTY_SEARCHABLE_SETTING_ITEMS;
  const out = new Array<SearchableSettingItem>(items.length);
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    out[i] = {
      item,
      haystack: buildSettingSearchHaystack(item),
    };
  }
  return out;
}

interface SearchBucket {
  /** 分组身份(settingSectionOf 的 key:内置 category / 插件 / 无所有者的 category)。 */
  readonly key: string;
  readonly label: string;
  readonly items: readonly SettingItemSpec[];
}

const EMPTY_SEARCH_BUCKETS: readonly SearchBucket[] = [];

const NO_PLUGIN_NAMES: PluginNameOf = () => undefined;

/**
 * 把搜索结果按所属节分组(同「插件设置」页签的节划分):内置 category 的标题走 i18n catalog(topic-20);
 * 插件自定义 category 按插件分组、标题为插件名(BDD: plugin-settings-section)。
 */
export function groupSearchResults(
  items: readonly SettingItemSpec[],
  nameOf: PluginNameOf = NO_PLUGIN_NAMES,
): readonly SearchBucket[] {
  if (items.length === 0) return EMPTY_SEARCH_BUCKETS;
  const groups = groupKeepingOrder(items, (spec) => settingSectionOf(spec, nameOf).key);
  const buckets = new Array<SearchBucket>(groups.length);
  for (let i = 0; i < groups.length; i++) {
    const { key, items: groupItems } = groups[i]!;
    buckets[i] = { key, label: settingSectionOf(groupItems[0]!, nameOf).label, items: groupItems };
  }
  return buckets;
}

const NO_ID_FILTERS: readonly string[] = [];
const NO_WORDS: readonly string[] = [];
// VSCode settingsTreeModels idRegex:`@id:` 后接逗号分隔的 id 列表(可加引号)。
const ID_FILTER_RE = /(^|\s)@id:("([^"]*)"|[^"]\S*)?/g;
// VSCode parseQuery 的 `@modified` 标签(MODIFIED_SETTING_TAG):只列已修改(有 override)的设置项。
const MODIFIED_FILTER_RE = /(^|\s)@modified(?=\s|$)/g;
const WHITESPACE_RE = /\s+/;

export interface ParsedSettingsQuery {
  readonly ids: readonly string[];
  /** `@modified`:只列已修改的设置项。 */
  readonly modified: boolean;
  /** 去掉过滤标签后的文字。 */
  readonly text: string;
  /** text 按空白拆出的词(VSCode SettingMatches 按空格拆词,每个词都须命中)。 */
  readonly words: readonly string[];
}

/**
 * 拆出 `@id:a,b`(VSCode 设置编辑器 parseQuery 的 idFilters)与 `@modified`(tags),其余文字按空白拆词。
 */
export function parseSettingsQuery(trimmed: string): ParsedSettingsQuery {
  const ids: string[] = [];
  let text = trimmed;
  if (text.includes('@id:')) {
    text = text.replace(ID_FILTER_RE, (_m, _lead, whole: string | undefined, quoted: string | undefined) => {
      const list = quoted ?? whole;
      if (list) for (const id of list.split(',')) if (id.trim() !== '') ids.push(id.trim());
      return ' ';
    });
  }
  let modified = false;
  if (text.includes('@modified')) {
    text = text.replace(MODIFIED_FILTER_RE, () => {
      modified = true;
      return ' ';
    });
  }
  text = text.trim();
  return {
    ids: ids.length > 0 ? ids : NO_ID_FILTERS,
    modified,
    text,
    words: text === '' ? NO_WORDS : text.split(WHITESPACE_RE),
  };
}

/** VSCode SettingsTreeSettingElement.matchesAnyId:完全相同,或过滤项以 `*` 结尾时按前缀。 */
function matchesAnyId(id: string, filters: readonly string[]): boolean {
  for (const f of filters) {
    if (f === id || (f.endsWith('*') && id.startsWith(f.slice(0, -1)))) return true;
  }
  return false;
}

/** haystack 是否含每一个词(AND;词序无关:`font editor` 与 `editor font` 同样命中「编辑器字号」)。 */
function includesAllWords(haystack: string, words: readonly string[]): boolean {
  for (const w of words) if (!haystack.includes(w)) return false;
  return true;
}

const NEVER_MODIFIED = (): boolean => false;

/** 「已修改」过滤标签(VSCode MODIFIED_SETTING_TAG)与「设置 ID」过滤前缀(ID_SETTING_TAG)。 */
export const MODIFIED_FILTER_TAG = '@modified';
export const ID_FILTER_TAG = '@id:';

/** 查询里是否已有该过滤标签(按空格拆词整词比较,VSCode createToggleAction)。 */
export function hasSettingsQueryTag(query: string, tag: string): boolean {
  return query.split(' ').includes(tag);
}

/** 过滤菜单的勾选项:查询里没有该标签 → 追加到末尾(空格分隔);已有 → 去掉(VSCode settingsSearchMenu createToggleAction)。 */
export function toggleSettingsQueryTag(query: string, tag: string): string {
  if (hasSettingsQueryTag(query, tag)) return query.split(' ').filter((word) => word !== tag).join(' ');
  return appendSettingsQueryTag(query, tag);
}

/** 过滤菜单的普通项:把标签追加到查询末尾(VSCode doSearchWidgetAction;如 `@id:` 之后接着键入 id)。 */
export function appendSettingsQueryTag(query: string, tag: string): string {
  const trimmed = query.trimEnd();
  return trimmed === '' ? tag : `${trimmed} ${tag}`;
}

/** Lucide list-filter(漏斗位的「筛选」图标,VSCode preferencesFilterIcon = codicon filter)。 */
const FILTER_ICON = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M22 3H2l8 9.46V19l4 2v-8.54z" />
  </svg>
);

/**
 * @param isModified `@modified` 过滤用:该 id 是否已修改(有 override)。
 */
export function selectMatchedSettingItems(
  searchable: readonly SearchableSettingItem[],
  trimmed: string,
  isModified: (id: string) => boolean = NEVER_MODIFIED,
): readonly SettingItemSpec[] {
  if (searchable.length === 0) return EMPTY_MATCHED_SETTING_ITEMS;
  const { ids, modified, words } = parseSettingsQuery(trimmed);
  const lowerWords = words.map((w) => lowerIfNeeded(w));
  let matched: SettingItemSpec[] | null = null;
  let count = 0;
  for (const s of searchable) {
    if (ids.length > 0 && !matchesAnyId(s.item.id, ids)) continue;
    if (modified && !isModified(s.item.id)) continue;
    if (!includesAllWords(s.haystack, lowerWords)) continue;
    if (matched === null) matched = new Array<SettingItemSpec>(searchable.length);
    matched[count++] = s.item;
  }
  if (matched === null) return EMPTY_MATCHED_SETTING_ITEMS;
  matched.length = count;
  return matched;
}

export function SettingsPanel({
  registry = coApp.settingTabs,
  itemRegistry = coApp.settingItems,
}: SettingsPanelProps = {}) {
  const t = useT();
  const activeTabId = useSettingsStore((s) => s.activeTabId);
  const setActiveTabId = useSettingsStore((s) => s.setActiveTabId);
  const tabs = useRegistry(registry);
  // nav 列表用 tabs(快照,订阅驱动重渲)。
  // race(R55,R50-R54 同族):active.render() 调插件函数,但 useRegistry 快照(useState 订阅)
  // 滞后 registry 一帧 —— tab 刚被插件 disable/reload unregister 时快照仍含它,直接用快照里的
  // spec 会执行已卸载 tab 的 render(访问已释放资源 / 陈旧 UI)。改为从 **live** registry 按
  // activeTabId 复查;已移除则回退首个 live tab,确保只调当前仍注册的 spec.render。
  const active =
    (activeTabId ? registry.get(activeTabId) : undefined) ?? registry.getAll()[0] ?? null;

  // 插件热重载(停用 → 重新激活)期间它的页签按钮卸载重挂,焦点若在该按钮上就掉到 body(BDD: plugin-settings-section):
  // 该页签还在则交回它的新按钮,暂时 / 永久消失则先回落到导航当前选中项,之后页签重新出现时再交回。
  const navFocus = useRefocusRemountedItem<HTMLElement>('data-setting-tab', tabs, (nav) =>
    nav.querySelector<HTMLElement>('[aria-current="page"]'),
  );
  const navRef = navFocus.ref;
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  // 搜索框右侧「筛选设置」菜单(VSCode SettingsSearchFilterDropdownMenuActionViewItem):已修改(勾选切换 @modified)/ 设置 ID…
  //(追加 @id:);选中后焦点回搜索框。
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const applyFilter = (next: string) => {
    setQuery(clampSearchQuery(next));
    setFilterOpen(false);
    searchRef.current?.focus();
  };
  const filterLabel = t('settings.panel.filter');
  // 带查询打开(openSettingsWithQuery):挂载时 / 已打开时收到请求 → 取走、填入并聚焦搜索框(VSCode openSettings2 focusSearch)。
  const pendingSearchQuery = useSettingsStore((s) => s.pendingSearchQuery);
  useLayoutEffect(() => {
    if (pendingSearchQuery === null) return;
    const requested = useSettingsStore.getState().takeSearchQuery();
    if (requested === null) return;
    setQuery(clampSearchQuery(requested));
    searchRef.current?.focus();
  }, [pendingSearchQuery]);
  const trimmed = normalizeSearchQuery(query);
  const searchPlaceholderLabel = t('settings.panel.search_placeholder');
  // 搜索模式仅由 query 判定(打磨 R49):普通浏览设置 tab 时不订阅 itemRegistry、
  // 不构建搜索 haystack —— 这些都搬进仅搜索模式才挂载的 SettingsSearchResults。
  const inSearch = trimmed.length > 0;
  // 各分类与搜索结果共用一个滚动容器:切换分类、查询改变(含进入 / 离开搜索)后内容区回到顶部,否则保留上一页的
  // scrollTop、新页开头被遮住(VSCode settingsEditor2:目录切换分类后 settingsTree.scrollTop = 0,onDidFinishSearch
  // 在输入触发的搜索后同样归零)。同一查询内结果刷新(注册表 / 语言变化、改值)不归零 —— VSCode 设置值变化走
  // onConfigUpdate,不归零。
  const contentRef = useRef<HTMLDivElement>(null);
  const contentKey = inSearch ? `search:${trimmed}` : `tab:${active?.id ?? ''}`;
  useLayoutEffect(() => {
    if (contentRef.current !== null) contentRef.current.scrollTop = 0;
  }, [contentKey]);
  // 滚轮经过已聚焦的数字框时滚动列表、不步进数值:Chromium 对已聚焦 type=number 的滚轮默认是改值(字号 13 → 10、缩放级别
  // 全局放大),列表不动。VSCode 设置树列表的 ScrollableElement(alwaysConsumeMouseWheel)以非 passive wheel 监听自己滚动并
  // preventDefault,数字步进因此不执行。React onWheel 是 passive(不能 preventDefault),故用原生监听。
  useEffect(() => {
    const content = contentRef.current;
    if (content === null) return;
    const onWheel = (e: WheelEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement) || target.type !== 'number') return;
      if (target.ownerDocument.activeElement !== target) return; // 未聚焦时浏览器默认即滚动列表
      e.preventDefault();
      const k = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? content.clientHeight : 1;
      content.scrollBy({ left: e.deltaX * k, top: e.deltaY * k });
    };
    content.addEventListener('wheel', onWheel, { passive: false });
    return () => content.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <div className="@container/settings flex h-full flex-col bg-canvas">
      <div className="flex items-center gap-2 border-b border-line bg-panel-soft/50 p-3">
        <Input
          ref={searchRef}
          size="sm"
          // a11y(A5,A1 同族):placeholder 无参数 → 复用作 aria-label 给屏幕阅读器可访问名。
          aria-label={searchPlaceholderLabel}
          placeholder={searchPlaceholderLabel}
          value={query}
          maxLength={MAX_SEARCH_QUERY_LEN}
          onChange={(e) => setQuery(clampSearchQuery((e.target as HTMLInputElement).value))}
          // 同 VSCode 设置编辑器搜索框:有内容时 Esc 清空并就地消费;空时不拦截(交给外层 Esc 处理)。
          // ↓ / Enter → 列表第一行(VSCode focusSettingsFromSearch / focusSettingsFromSearchOnEnter;BDD: settings-list-keyboard)。
          onKeyDown={(e) => {
            if (isImeComposing(e.nativeEvent)) return;
            if ((e.key === 'ArrowDown' || e.key === 'Enter') && !hasKeyModifier(e)) {
              const first = firstSettingRow(contentRef.current);
              if (first === null) return;
              e.preventDefault();
              first.focus();
              return;
            }
            if (e.key !== 'Escape' || query === '') return;
            e.preventDefault();
            e.stopPropagation();
            setQuery('');
          }}
          // 不 autoFocus:挂载 ≠ 打开 / 激活(重启恢复时本面板在非活动组也会挂载,自己聚焦会抢走活动编辑器的焦点、把所在组
          // 变成活动组)。打开 / 点 tab / 重启后为主窗活动面板时由 dock 聚焦面板内容,落点即本搜索框(VSCode SettingsEditor2
          // 只在设置编辑器被打开 / 获焦时 focusSearch)。
          className="min-w-0 flex-1"
        />
        <IconButton
          ref={filterTriggerRef}
          size="sm"
          aria-label={filterLabel}
          title={filterLabel}
          aria-haspopup="menu"
          aria-expanded={filterOpen}
          onClick={() => setFilterOpen((v) => !v)}
          className="shrink-0"
        >
          {FILTER_ICON}
        </IconButton>
        <DropdownMenu open={filterOpen} onOpenChange={setFilterOpen} triggerRef={filterTriggerRef}>
          {() => (
            <>
              <MenuItem
                checked={hasSettingsQueryTag(query, MODIFIED_FILTER_TAG)}
                onClick={() => applyFilter(toggleSettingsQueryTag(query, MODIFIED_FILTER_TAG))}
              >
                {t('settings.panel.filter_modified')}
              </MenuItem>
              <MenuItem onClick={() => applyFilter(appendSettingsQueryTag(query, ID_FILTER_TAG))}>
                {t('settings.panel.filter_id')}
              </MenuItem>
            </>
          )}
        </DropdownMenu>
      </div>
      <div className="flex min-h-0 flex-1">
        <nav
          ref={navRef}
          onFocus={navFocus.onFocus}
          onBlur={navFocus.onBlur}
          // Esc:导航(VSCode 目录 TOC)→ 搜索框(VSCode focusLevelUp)
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || hasKeyModifier(e)) return;
            e.preventDefault();
            e.stopPropagation();
            searchRef.current?.focus();
          }}
          className={settingsNavClassName(inSearch)}
          aria-label={t('settings.panel.nav_aria')}
        >
          {tabs.length === 0 ? (
            <div className="px-4 py-4 text-fg-dim">{t('settings.panel.no_items')}</div>
          ) : (
            tabs.map((tab) => (
              // native button:设置页左侧导航项(图标 + 文本整行、aria-current),design TabNav 是横向页签形态;颜色走语义 token。
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTabId(tab.id)}
                // 程序化切页签后据此把焦点交给目标页签(如插件页空态「浏览插件市场」)。
                data-setting-tab={tab.id}
                // a11y(A17,A12 同族):搜索模式下 nav 仅 pointer-events-none(鼠标禁用)但键盘
                // 仍可 Tab/Enter 触发 → disabled 从 tab 顺序移除 + 阻断键盘激活,与视觉禁用一致。
                disabled={inSearch}
                // a11y(A11):active 此前只用 className,AT 不知当前所在设置页。用 aria-current
                // 暴露选中态(nav 是独立可 tab 的按钮列表,非箭头键 roving 的 tab 控件,故用
                // aria-current 而非 role=tab/aria-selected,避免不完整的 tab 交互模型)。
                aria-current={active?.id === tab.id ? 'page' : undefined}
                className={settingsTabButtonClassName(active?.id === tab.id)}
                // 窄面板只剩图标时悬停仍能看到分类名。
                title={tWithFallback(tab.titleKey, tab.title)}
              >
                {tab.icon ? (
                  <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
                    {/* 插件图标渲染抛错只替换成错误图标(BDD: plugin-render-isolation)。 */}
                    <PluginRenderBoundary owner={tab} variant="inline">
                      {tab.icon}
                    </PluginRenderBoundary>
                  </span>
                ) : (
                  // 首字经伪元素 content 渲染,不进 textContent / 可访问名(可访问名仍是完整标题)。
                  <span
                    aria-hidden="true"
                    // 首个非空白的完整字素:插件标题以 emoji / 空格开头时不拆半个代理对、不显示空白。
                    data-initial={firstGrapheme(tWithFallback(tab.titleKey, tab.title)) || '?'}
                    className={SETTINGS_TAB_INITIAL_CLASS_NAME}
                  />
                )}
                <span className={SETTINGS_TAB_LABEL_COLLAPSIBLE_CLASS_NAME}>
                  {tWithFallback(tab.titleKey, tab.title)}
                </span>
              </button>
            ))
          )}
        </nav>
        {/* ↑↓ 在设置项之间移动、Enter 进控件、Esc 逐级上移(BDD: settings-list-keyboard);行上 Esc → 当前导航项,搜索中
            导航禁用 → 搜索框。 */}
        <div
          ref={contentRef}
          className={SETTINGS_CONTENT_CLASS_NAME}
          onKeyDown={(e) =>
            handleSettingsListKeyDown(e, {
              focusSearch: () => searchRef.current?.focus(),
              focusLevelUp: () =>
                inSearch ? searchRef.current?.focus() : focusCurrentNavItem(navRef.current),
            })
          }
        >
          {inSearch ? (
            <SettingsSearchResults itemRegistry={itemRegistry} trimmed={trimmed} />
          ) : active ? (
            // 插件设置页渲染抛错只在内容区显示错误块,导航照常可切走(BDD: plugin-render-isolation)。
            // 错误块「禁用插件」/「重载」后焦点交给当前选中的导航项(该页移除后已回退到首个页签)。
            <PluginRenderBoundary owner={active} variant="block" refocus={() => focusCurrentNavItem(navRef.current)}>
              <SettingTabContent spec={active} />
            </PluginRenderBoundary>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function focusCurrentNavItem(nav: HTMLElement | null): void {
  nav?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
}

/** render() 放进子组件调用:同步抛错与它返回的组件抛错一样落在外层 PluginRenderBoundary 里。 */
function SettingTabContent({ spec }: { readonly spec: SettingTabSpec }) {
  return spec.render();
}

/**
 * 搜索结果区(打磨 R49):仅在搜索模式(query 非空)时挂载。订阅 itemRegistry +
 * 构建本地化 haystack + 过滤分组都在这里 —— 普通浏览设置 tab 时父组件不挂载本
 * 组件,故不订阅 itemRegistry、不跑这些派生(插件注册 item / 切语言时不触发)。
 */
function SettingsSearchResults({
  itemRegistry,
  trimmed,
}: {
  readonly itemRegistry: SettingItemRegistry;
  readonly trimmed: string;
}) {
  const t = useT();
  // locale 值随语言切换变化(useTWithFallback 返回的函数 identity 稳定,不能当
  // memo deps),驱动本地化 haystack 切语言重算(打磨 R30)。
  const locale = useLocale();
  const allItems = useRegistry(itemRegistry);
  // 预计算本地化 haystack:搜索源用 titleKey/descriptionKey 翻译后的可见文案
  // (SettingItemRow 实际显示的),否则中文/韩文下按屏幕文字搜不到。保留 id + raw
  // title/description 作补充。deps 含 locale 切语言重算。
  const searchable = useMemo<readonly SearchableSettingItem[]>(
    () => buildSearchableSettingItems(allItems),
    // locale 作失效键:tWithFallback 内部按当前 locale 翻译,lint 看不到该依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allItems, locale],
  );
  // `@modified` 按查询变化那一刻的已修改集合过滤(VSCode 同:改值 / 重置后只刷新该行,不重新过滤 —— 刚重置的行不会在
  // 手下消失、焦点不丢);改查询或注册表变化时重新取。
  // 语言变化同理不重新过滤:在结果里把「语言」切到 English,按新语言的文案重算就不再命中中文查询,刚操作的行当场消失、焦点掉到
  // body(只能清空查询才找得回来)。haystack 随语言重算,下次改查询时用上。
  const matched = useMemo(() => {
    const values = useSettingsValuesStore.getState().values;
    return selectMatchedSettingItems(searchable, trimmed, (id) => Object.hasOwn(values, id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmed, allItems]);
  const nameOf = usePluginNameOf();
  // 分组标题在分组时翻译好:语言变化时 matched 不变(见上),这里带上 locale 重新分组
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const matchedBuckets = useMemo(() => groupSearchResults(matched, nameOf), [matched, nameOf, locale]);
  const countText =
    matched.length === 0
      ? t('settings.panel.no_match', { q: trimmed })
      : t('settings.panel.matched', { count: matched.length, q: trimmed });

  // a11y(A54,A53 同族):焦点在搜索框时须播报匹配数量 / 无结果。本组件进入搜索模式才挂载,计数行若自身是 live region,
  // 会与内容同一次提交出现,从空查询开始搜索的第一次结果多数读屏不播报(MDN Live regions)→ 经常驻播报区 announce
  //(VSCode renderResultCountMessages 每次 aria.status(resultString))。按 VSCode SEARCH_DEBOUNCE(200ms)在输入停下后
  // 播报一次,不逐键念;结果重新计算(查询 / 注册表 / 语言变化)才播,改值不播。
  const countRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      announce(countText, { doc: countRef.current?.ownerDocument });
    }, SETTINGS_SEARCH_ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
    // matched:同一文本的重新计算(如注册表变化)也照 VSCode 再播一次。
  }, [countText, matched]);

  return (
    <div>
      <div ref={countRef} className="mb-3 text-fg-dim">
        {countText}
      </div>
      {matchedBuckets.map((bucket) => (
        <section key={bucket.key} className="first:mt-0 [&:not(:first-child)]:mt-10">
          <h3 className="mb-3 border-b border-line pb-3 text-base font-medium text-fg">
            {bucket.label}
          </h3>
          {bucket.items.map((spec) => (
            <SettingItemRow
              key={spec.id}
              spec={spec}
              // race(R58):写前 live 复查 setting 仍注册(搜索结果快照可能滞后于 unregister)。
              isStillRegistered={(id) => itemRegistry.get(id) !== undefined}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
