// 侧栏「大纲」视图状态(VSCode outline 视图:分区展开 / 跟随光标 / 排序方式跨重启保留;折叠的节、过滤词、键盘活动行只在本次运行,
// 且属于当前文档:折叠 / 活动行按文档分别记(最近 10 个),过滤词换文档即清空)。
// 视图偏好存 localStorage(同设置 / 快捷键的轻量策略;读坏值按默认),全局、多窗口共用并同步。BDD: src/__tests__/markdown-outline/

import { create } from 'zustand';
import { readStoredJson, subscribeStorageKey, writeRecord } from '@/plugins/storage/local-storage-record';
import { clampSearchQuery } from '@/lib/search-query';
import { useLayoutUiStore } from '@/stores/layout-ui.store';
import type { OutlineSortBy } from './outline-model';

export const OUTLINE_PREFS_KEY = 'continuo.outline.prefs';

interface OutlinePrefs {
  /** 侧栏里「大纲」分区展开(VSCode 资源管理器下的大纲默认折叠)。 */
  readonly expanded: boolean;
  /** 跟随光标(VSCode outline.followCursor,默认开)。 */
  readonly followCursor: boolean;
  readonly sortBy: OutlineSortBy;
}

const DEFAULT_PREFS: OutlinePrefs = { expanded: false, followCursor: true, sortBy: 'position' };

function readPrefs(): OutlinePrefs {
  const raw = readStoredJson(OUTLINE_PREFS_KEY);
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_PREFS;
  const r = raw as Record<string, unknown>;
  return {
    expanded: typeof r['expanded'] === 'boolean' ? r['expanded'] : DEFAULT_PREFS.expanded,
    followCursor: typeof r['followCursor'] === 'boolean' ? r['followCursor'] : DEFAULT_PREFS.followCursor,
    sortBy: r['sortBy'] === 'name' || r['sortBy'] === 'position' ? r['sortBy'] : DEFAULT_PREFS.sortBy,
  };
}

interface OutlineState extends OutlinePrefs {
  /** 大纲当前显示的文档(文件路径;null = 活动编辑器没有大纲)。下面的折叠 / 过滤 / 活动行属于它。 */
  readonly documentKey: string | null;
  /** 折叠的节(行 id,见 outline-model)。过滤期间不动它(见 filtering)。 */
  readonly collapsed: ReadonlySet<string>;
  readonly filter: string;
  /**
   * 过滤期间的临时树状态(VSCode outlinePane:过滤开始时 `tree.getViewState()` 存下并 `expandAll()`,清空过滤时
   * `setInput(input, viewState)` 恢复):collapsed = 过滤期间的折叠(开始时全部展开,折叠 / 展开 / 全部折叠 / 跟随光标都作用于它);
   * savedActiveId = 过滤前的活动行(清空时恢复)。不在过滤 → null。
   */
  readonly filtering: { readonly collapsed: ReadonlySet<string>; readonly savedActiveId: string | null } | null;
  /** 键盘活动行(行 id);null = 无。 */
  readonly activeId: string | null;
  /**
   * 大纲换到另一个文档(VSCode outlinePane:换编辑器时 _captureViewState 按 `${outlineKind}/${uri}` 存旧文档的树状态进
   * LRU(10),新树 setInput 时取回该文档的):存下当前文档的折叠 / 活动行,换成 key 文档上次的(没有 → 全部展开、无活动行);
   * 过滤词清空(VSCode 每个编辑器新建一棵树,过滤框不带过去)。key 不变 → 无操作。
   */
  switchDocument: (key: string | null) => void;
  /** 递增:请求把焦点移进大纲树(「聚焦到大纲视图」命令)。 */
  readonly focusRequest: number;
  /**
   * 已兑现或作废到的 focusRequest(同搜索面板 focusHandled):记在 store 而非组件,大纲收起 / 侧栏隐藏时发出的请求由展开后
   * 新挂载的正文兑现;手动收起 / 展开、重挂载不重复聚焦。
   */
  readonly focusHandled: number;
  /**
   * 结束尚未兑现的聚焦请求(VSCode outlinePane.focus() 是一次性的):收起大纲、隐藏侧栏、换文档、解析失败时作废(之后再展开 /
   * 显示 / 解析完都不抢焦点);解析完时由大纲正文兑现前调用。
   */
  cancelFocusRequest: () => void;
  setExpanded: (expanded: boolean) => void;
  setFollowCursor: (follow: boolean) => void;
  setSortBy: (sortBy: OutlineSortBy) => void;
  setFilter: (filter: string) => void;
  /** 折叠 / 展开一节(过滤期间作用于临时状态)。 */
  setCollapsed: (id: string, collapsed: boolean) => void;
  /** 展开这些节(跟随光标展开当前节的上级;过滤期间作用于临时状态)。 */
  expandIds: (ids: readonly string[]) => void;
  /** 递增:请求全部折叠(大纲正文按当前符号树兑现)。 */
  readonly collapseAllRequest: number;
  requestCollapseAll: () => void;
  /** 全部折叠:ids = 所有有子项的行(过滤期间作用于临时状态)。 */
  collapseAll: (ids: readonly string[]) => void;
  setActiveId: (id: string | null) => void;
  requestFocus: () => void;
}

/**
 * 只写变动的那一项:先读存储里的最新值再合并(偏好是全局的、多窗口共用一份;整份写回本窗内存会覆盖别的窗口刚改的其它项,
 * 第 220 轮 B 组。同 Quick Open 最近文件写前先读最新值)。
 */
function persist(patch: Partial<OutlinePrefs>): void {
  writeRecord(OUTLINE_PREFS_KEY, { ...readPrefs(), ...patch });
}

const EMPTY_SET: ReadonlySet<string> = new Set();

/** 每个文档的树状态最多记几个(VSCode outlinePane `_treeStates = new LRUCache(10)`)。 */
export const OUTLINE_VIEW_STATES_MAX = 10;

interface OutlineDocumentViewState {
  readonly collapsed: ReadonlySet<string>;
  readonly activeId: string | null;
}

/** 文档 key → 上次离开时的树状态(Map 按插入顺序 = 最近使用在后)。 */
const viewStates = new Map<string, OutlineDocumentViewState>();

function rememberViewState(key: string, state: OutlineDocumentViewState): void {
  viewStates.delete(key);
  viewStates.set(key, state);
  while (viewStates.size > OUTLINE_VIEW_STATES_MAX) viewStates.delete(viewStates.keys().next().value!);
}

function takeViewState(key: string): OutlineDocumentViewState | undefined {
  const state = viewStates.get(key);
  if (state !== undefined) rememberViewState(key, state); // 取用也算最近使用(LRUCache.get 同)
  return state;
}

/** 把新的折叠集合写回当前生效的那一份(过滤期间 = 临时状态)。 */
function withCollapsed(s: OutlineState, update: (cur: ReadonlySet<string>) => ReadonlySet<string>): Partial<OutlineState> | OutlineState {
  const cur = s.filtering ? s.filtering.collapsed : s.collapsed;
  const next = update(cur);
  if (next === cur) return s;
  return s.filtering ? { filtering: { ...s.filtering, collapsed: next } } : { collapsed: next };
}

export const useOutlineStore = create<OutlineState>((set, get) => ({
  ...readPrefs(),
  documentKey: null,
  collapsed: EMPTY_SET,
  filter: '',
  filtering: null,
  activeId: null,
  switchDocument: (key) => {
    const s = get();
    if (s.documentKey === key) return;
    // 过滤中换文档:记过滤前的状态(过滤的临时状态随过滤词一起丢)
    const activeId = s.filtering ? s.filtering.savedActiveId : s.activeId;
    if (s.documentKey !== null) rememberViewState(s.documentKey, { collapsed: s.collapsed, activeId });
    const restored = key === null ? undefined : takeViewState(key);
    set({
      documentKey: key,
      collapsed: restored?.collapsed ?? EMPTY_SET,
      activeId: restored?.activeId ?? null,
      filter: '',
      filtering: null,
    });
  },
  focusRequest: 0,
  focusHandled: 0,
  cancelFocusRequest: () => set((s) => (s.focusHandled === s.focusRequest ? s : { focusHandled: s.focusRequest })),
  collapseAllRequest: 0,
  requestCollapseAll: () => set((s) => ({ collapseAllRequest: s.collapseAllRequest + 1 })),
  setExpanded: (expanded) => {
    if (get().expanded === expanded) return;
    if (!expanded) get().cancelFocusRequest();
    set({ expanded });
    persist({ expanded });
  },
  setFollowCursor: (followCursor) => {
    if (get().followCursor === followCursor) return;
    set({ followCursor });
    persist({ followCursor });
  },
  setSortBy: (sortBy) => {
    if (get().sortBy === sortBy) return;
    set({ sortBy });
    persist({ sortBy });
  },
  setFilter: (filter) =>
    set((s) => {
      if (s.filter === filter) return s;
      const next = clampSearchQuery(filter);
      const on = next.trim() !== '';
      // 开始过滤:存下过滤前的活动行,临时状态全部展开;清空:回到过滤前的折叠(本就未动)与活动行
      if (on && !s.filtering) return { filter: next, filtering: { collapsed: EMPTY_SET, savedActiveId: s.activeId } };
      if (!on && s.filtering) return { filter: next, filtering: null, activeId: s.filtering.savedActiveId };
      return { filter: next };
    }),
  setCollapsed: (id, collapsed) =>
    set((s) =>
      withCollapsed(s, (cur) => {
        if (cur.has(id) === collapsed) return cur;
        const next = new Set(cur);
        if (collapsed) next.add(id);
        else next.delete(id);
        return next;
      }),
    ),
  expandIds: (ids) =>
    set((s) =>
      withCollapsed(s, (cur) => {
        if (!ids.some((id) => cur.has(id))) return cur;
        const next = new Set(cur);
        for (const id of ids) next.delete(id);
        return next;
      }),
    ),
  collapseAll: (ids) => set((s) => withCollapsed(s, () => new Set(ids))),
  setActiveId: (activeId) => set((s) => (s.activeId === activeId ? s : { activeId })),
  requestFocus: () => {
    set((s) => ({ expanded: true, focusRequest: s.focusRequest + 1 }));
    persist({ expanded: true });
  },
}));

// 别的窗口改了偏好 → 本窗重读同步(UI 一致;同命令面板 recent)。被别的窗口收起同 setExpanded(false):作废未兑现的聚焦请求。
subscribeStorageKey(OUTLINE_PREFS_KEY, () =>
  useOutlineStore.setState((s) => {
    const p = readPrefs();
    if (p.expanded === s.expanded && p.followCursor === s.followCursor && p.sortBy === s.sortBy) return s;
    return !p.expanded && s.expanded ? { ...p, focusHandled: s.focusRequest } : p;
  }),
);

// 侧栏隐藏(⌘B 等)→ 作废尚未兑现的聚焦请求:之后显示侧栏不抢焦点(侧栏不保活时大纲随之卸载,所以在这里而非组件里监听)
useLayoutUiStore.subscribe((s, prev) => {
  if (prev.sidebarOpen && !s.sidebarOpen) useOutlineStore.getState().cancelFocusRequest();
});

/** 测试用:恢复默认(不读 localStorage)。 */
export function __resetOutlineStoreForTest(): void {
  viewStates.clear();
  useOutlineStore.setState({
    ...DEFAULT_PREFS,
    documentKey: null,
    collapsed: EMPTY_SET,
    filter: '',
    filtering: null,
    activeId: null,
    focusRequest: 0,
    focusHandled: 0,
    collapseAllRequest: 0,
  });
}
