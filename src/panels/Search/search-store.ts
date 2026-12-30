// 在文件中查找(workspace-search)的视图状态与搜索调度:查询 / 开关 / 包含排除 → 去抖 300ms(VSCode
// search.searchOnTypeDebouncePeriod)发起 main 搜索;新查询先取消在途查询,迟到的旧 searchId 事件丢弃;结果按文件分组累加。
// 状态放在模块级 store:面板关掉再开(⇧⌘F)仍保留上次查询与结果(VSCode 搜索视图同)。
// 已打开的编辑器在内存内容上搜(含未保存修改、不受大小上限),结果先显示并覆盖磁盘同一文件的结果(open-editor-search)。
// 结果文件在编辑器中打开并被编辑(含外部重载)→ 防抖后按结果所属查询在新内容上重算该文件(VSCode FileMatch.bindModel)。
// 文件删除 / 改名 / 移动(editor.store 路径变更通知)→ 其结果从列表移除(VSCode SearchView.onFilesChanged:删除的
// 文件移除匹配;移动 = 旧路径删除,新位置不自动补搜)。
// 查询 / 开关 / 包含排除 / 详情展开随 explorer.json 窗口段跨重启恢复(VSCode SearchView 视图状态),只恢复输入、不自动重搜
//(searchInputSnapshot / restoreSearchInput,由 explorer-persist 读写)。
// BDD: src/__tests__/workspace-search/

import { create } from 'zustand';
import { sliceCodeUnits } from '../../../electron/shared/slice-code-units';
import { coApi } from '@/lib/co-api';
import { announce } from '@/lib/announce';
import { translate } from '@/i18n/translate';
import { clampSearchQuery, regexSyntaxError } from '@/lib/search-query';
import { openFileInEditorOrNotify } from '@/plugins/open-file-in-editor-or-notify';
import { restoreActiveEditorGroup, takeSideEditorGroup } from '@/shell/dock/explorer-editor-drop';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { onEditorPathChange, useEditorStore } from '@/stores/editor.store';
import { containmentFold, containmentKey, isSameOrInsidePath, someContainmentCandidate } from '@/lib/path-cross';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import {
  mergeDiskBatch,
  mergeSortedSearchFiles,
  openEditorRelPath,
  searchOpenEditors,
  searchOverrideKey,
  searchRelPath,
  searchResultFileName,
} from './open-editor-search';
import { isUntitledPath } from '../../../electron/shared/untitled';
import { openUntitledInEditor } from '@/plugins/co-app';
import { openFileOrNotify } from '@/notifications/notify-open-failed';
import { FindHistory, type FindWidgetQuery } from '@/panels/Editor/find-widget-model';
import {
  buildSearchRegExp,
  escapeSearchLiteral,
  matchSearchText,
  SEARCH_HISTORY_MAX,
  SEARCH_MAX_RESULTS,
  SEARCH_MAX_RESULTS_PER_FILE,
  SEARCH_PREVIEW_BEFORE_MAX,
  SEARCH_PREVIEW_MAX,
  searchRegExpFlags,
  searchRegExpSource,
  SEARCH_GLOB_MAX,
  type SearchEvent,
  type SearchFileResult,
  type SearchMatch,
  type SearchQuery,
} from '../../../electron/shared/workspace-search';
import type { PersistedSearchInput } from '../../../electron/shared/explorer-persistence-schema';
import { getStoredSettingValue } from '@/plugins/settings/values-store';
import { SEARCH_USE_IGNORE_FILES } from '@/plugins/settings/core-setting-specs';
import { holdsImageFingerprint } from '@/panels/Editor/editor-image';

/** 设置 search.useIgnoreFiles(发起搜索时读;未存值 → 默认开)。 */
function ignoreFilesSettingOn(): boolean {
  return (getStoredSettingValue(SEARCH_USE_IGNORE_FILES.id) ?? SEARCH_USE_IGNORE_FILES.default) !== false;
}

export const SEARCH_DEBOUNCE_MS = 300;
/** 结果文件内容变化后重算的防抖(VSCode FileMatch 的 RunOnceScheduler 250ms)。 */
export const SEARCH_LIVE_UPDATE_MS = 250;
/** 发起搜索后把三个输入框的值记入历史的延迟(VSCode SearchView.addToSearchHistoryDelayer 2000ms;Enter 立即记)。 */
export const SEARCH_HISTORY_DELAY_MS = 2000;

/**
 * 查询 / 包含 / 排除三个输入框各自的 ↑ / ↓ 历史(VSCode searchHistoryService 的 search / include / exclude;语义同编辑器
 * 查找框的 FindHistory)。随窗口段持久化(searchInputSnapshot)。
 */
export const searchHistory = {
  pattern: new FindHistory(SEARCH_HISTORY_MAX),
  include: new FindHistory(SEARCH_HISTORY_MAX),
  exclude: new FindHistory(SEARCH_HISTORY_MAX),
} as const;
export type SearchHistoryField = keyof typeof searchHistory;
/**
 * main 回 STALE(换根时本搜索早于 App 的 window:notify-root 到达,main 还按旧根 / 未登记)→ 隔这么久重发,至多这么多次
 *(与资源管理器 git 状态的 GIT_STALE_RETRY_* 同一约定);根始终登记不上(notify-root 被拒)→ 报工作区根目录错误。
 */
export const SEARCH_STALE_RETRY_MS = 100;
export const SEARCH_STALE_RETRY_MAX = 30;

/** cancelled:用户取消了在途搜索(VSCode search.action.cancel),已收到的结果保留。 */
export type SearchStatus = 'idle' | 'searching' | 'done' | 'cancelled' | 'error' | 'invalid' | 'no-workspace';

/** 树行键:文件行 = 路径;匹配行 = `路径\0序号`。 */
export type SearchRowKey = string;
export const matchRowKey = (path: string, index: number): SearchRowKey => `${path}\0${index}`;

interface SearchState {
  readonly pattern: string;
  readonly isRegex: boolean;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  readonly include: string;
  readonly exclude: string;
  /** 「使用排除设置与忽略文件」(VSCode 排除框内的开关,默认开):关 → 不用默认排除表(SEARCH_DEFAULT_EXCLUDE 里 list-dir 默认之外的项)与 .gitignore / .ignore。 */
  readonly useExcludesAndIgnoreFiles: boolean;
  readonly detailsOpen: boolean;
  readonly status: SearchStatus;
  /** 每次发起搜索递增(面板据此让「取消搜索」从新搜索起重新计时,VSCode doSearch 每次新起 slowTimer)。 */
  readonly searchRun: number;
  readonly files: readonly SearchFileResult[];
  readonly resultCount: number;
  /**
   * 搜索结束(完成 / 取消)时没有任何结果。只有这时状态行才是「未找到结果」及其提示与入口;结果之后被全部移除(右键移除、
   * 编辑到无匹配、文件删除)只显示 0 计数(VSCode updateSearchResultCount 只更新计数,无结果提示只在 onSearchComplete 给出)。
   */
  readonly emptyOnCompletion: boolean;
  readonly limitHit: boolean;
  readonly filesLimitHit: boolean;
  /** 因超过 1 MiB 跳过且未在编辑器中打开的文件数(打开的已在内存里搜过)。 */
  readonly skippedLarge: number;
  /** 枚举时因无法读取(无权限 / 路径超长等)跳过的子目录数。 */
  readonly skippedUnreadable: number;
  readonly error: { readonly code: string; readonly message: string } | null;
  readonly collapsed: ReadonlySet<string>;
  /** 结果树当前行(键盘 / F4 共用)。 */
  readonly activeKey: SearchRowKey | null;
  /**
   * 递增 → 面板把活动行滚入视图。只有用户导航(setActiveKey:键盘 / 点击 / 右键;F4 / ⇧F4)递增;结果模型变化(实时重算、
   * 流式插入)只改 activeKey 或其序号,不滚动(VSCode 只在用户导航时 reveal);右键「消除」后活动行换到下一个同类行,同样递增。
   */
  readonly revealRequest: number;
  /** 递增 → 面板把焦点交给查询框并全选(⇧⌘F)。 */
  readonly focusRequest: number;
  /** 面板已兑现到的 focusRequest(启动恢复 / 重挂载不重复聚焦)。 */
  readonly focusHandled: number;
  /** 搜索历史变化计数(searchHistory 不在 state 里;persist 据此标脏)。 */
  readonly historyVersion: number;
  setPattern(pattern: string): void;
  toggleOption(option: 'isRegex' | 'matchCase' | 'wholeWord'): void;
  setInclude(include: string): void;
  setExclude(exclude: string): void;
  toggleUseExcludesAndIgnoreFiles(): void;
  toggleDetails(): void;
  toggleCollapsed(path: string, collapsed?: boolean): void;
  /** 用户导航到某行(并请求滚入视图)。 */
  setActiveKey(key: SearchRowKey | null): void;
  /** 立即搜索(Enter)。 */
  searchNow(): void;
  /** 取消在途搜索(VSCode search.action.cancel:视图里的「取消搜索」/ 结果树 Esc);已收到的结果保留,状态 → cancelled。 */
  cancelSearch(): void;
  /** 清空包含 / 排除后立即重搜(VSCode「在所有文件中重新搜索」)。 */
  searchInAllFiles(): void;
  /**
   * 聚焦查询框;seed 非空 → 替换查询:字符串 = 编辑器单行选区(正则模式下转义);FindWidgetQuery = 编辑器查找控件的查找词
   *(不转义,并同步区分大小写 / 全字匹配 / 正则,VSCode updateTextFromFindWidget)。
   */
  requestFocus(seed?: string | FindWidgetQuery): void;
  /** 全部折叠 / 展开(VSCode search.action.collapseSearchResults / expandSearchResults)。 */
  collapseAll(): void;
  expandAll(): void;
  /**
   * 清除搜索结果(VSCode search.action.clearSearchResults → SearchView.clearSearchResults):取消在途搜索、清空结果与查询词;
   * 查询词本来就空时连包含 / 排除一起清空(allSearchFieldsClear → clearFilePatternFields)。
   */
  clearResults(): void;
  /** 输入框的值记入历史(Enter / 发起搜索后的延迟)。 */
  recordHistory(field: SearchHistoryField, value: string): void;
  /** 在某个历史上执行操作(↑ / ↓ 翻历史会把当前输入记入);历史有变化则标脏持久化。 */
  withHistory<T>(field: SearchHistoryField, op: (h: FindHistory) => T): T;
}

const INITIAL = {
  pattern: '',
  isRegex: false,
  matchCase: false,
  wholeWord: false,
  include: '',
  exclude: '',
  useExcludesAndIgnoreFiles: true,
  detailsOpen: false,
  status: 'idle' as SearchStatus,
  searchRun: 0,
  files: [] as readonly SearchFileResult[],
  resultCount: 0,
  emptyOnCompletion: false,
  limitHit: false,
  filesLimitHit: false,
  skippedLarge: 0,
  skippedUnreadable: 0,
  error: null,
  collapsed: new Set<string>() as ReadonlySet<string>,
  activeKey: null,
  revealRequest: 0,
  focusRequest: 0,
  focusHandled: 0,
  historyVersion: 0,
};

let currentId: string | null = null;
let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
/** STALE 重发的定时器(取消 / 新查询时清掉)。 */
let staleTimer: ReturnType<typeof setTimeout> | undefined;
let unsubscribe: (() => void) | null = null;
/** 当前搜索的工作区根与已在内存里搜过的文件(覆盖键);合并截断标记。 */
let currentRoot = '';
let searchedInMemory: ReadonlySet<string> = new Set();
let mergedLimitHit = false;
let historyTimer: ReturnType<typeof setTimeout> | undefined;

export const useSearchStore = create<SearchState>((set, get) => ({
  ...INITIAL,
  setPattern: (pattern) => {
    set({ pattern: clampSearchQuery(pattern) });
    schedule();
  },
  toggleOption: (option) => {
    set((s) => ({ [option]: !s[option] }) as Pick<SearchState, typeof option>);
    schedule();
  },
  setInclude: (include) => {
    set({ include: sliceCodeUnits(include, SEARCH_GLOB_MAX) });
    schedule();
  },
  setExclude: (exclude) => {
    set({ exclude: sliceCodeUnits(exclude, SEARCH_GLOB_MAX) });
    schedule();
  },
  toggleUseExcludesAndIgnoreFiles: () => {
    set((s) => ({ useExcludesAndIgnoreFiles: !s.useExcludesAndIgnoreFiles }));
    schedule();
  },
  toggleDetails: () => set((s) => ({ detailsOpen: !s.detailsOpen })),
  toggleCollapsed: (path, collapsed) =>
    set((s) => {
      const has = s.collapsed.has(path);
      const next = collapsed ?? !has;
      if (next === has) return s;
      const c = new Set(s.collapsed);
      if (next) c.add(path);
      else c.delete(path);
      // 折叠后活动行若是其下的匹配行 → 回到文件行
      const activeKey = next && s.activeKey?.startsWith(`${path}\0`) ? path : s.activeKey;
      return { collapsed: c, activeKey };
    }),
  setActiveKey: (activeKey) => set((s) => ({ activeKey, revealRequest: s.revealRequest + 1 })),
  searchNow: () => {
    clearTimeout(timer);
    timer = undefined;
    run();
  },
  cancelSearch: () => {
    if (currentId === null || get().status !== 'searching') return;
    cancelCurrent();
    set((s) => ({ status: 'cancelled', emptyOnCompletion: s.resultCount === 0 }));
  },
  searchInAllFiles: () => {
    set({ include: '', exclude: '' });
    get().searchNow();
  },
  requestFocus: (seed) => {
    set((s) => ({ focusRequest: s.focusRequest + 1 }));
    // 带入的查询与选项都没变 → 不重搜(VSCode InputBox 的 value setter 值相同不触发 onDidChange):否则结果树的折叠、移除、活动行被清掉
    const unchanged = (pattern: string): boolean => clampSearchQuery(pattern) === get().pattern;
    if (typeof seed === 'object') {
      const s = get();
      if (unchanged(seed.search) && s.matchCase === seed.matchCase && s.wholeWord === seed.wholeWord && s.isRegex === seed.isRegex) return;
      set({ matchCase: seed.matchCase, wholeWord: seed.wholeWord, isRegex: seed.isRegex });
      get().setPattern(seed.search);
      return;
    }
    // 正则模式下带入的选区按字面转义(VSCode SearchView.updateTextFromSelection → escapeRegExpCharacters)
    if (!seed) return;
    const pattern = get().isRegex ? escapeSearchLiteral(seed) : seed;
    if (!unchanged(pattern)) get().setPattern(pattern);
  },
  collapseAll: () =>
    set((s) => {
      if (s.files.length === 0) return s;
      const activePath = s.activeKey === null ? null : parseRowKey(s.activeKey).path;
      return { collapsed: new Set(s.files.map((f) => f.path)), activeKey: activePath };
    }),
  expandAll: () => set((s) => (s.collapsed.size === 0 ? s : { collapsed: new Set<string>() })),
  clearResults: () => {
    clearTimeout(timer);
    timer = undefined;
    cancelCurrent();
    unbindResults();
    const s = get();
    set({ ...EMPTY_RESULTS, status: 'idle', pattern: '', ...(s.pattern === '' ? { include: '', exclude: '' } : null) });
  },
  recordHistory: (field, value) => get().withHistory(field, (h) => h.add(value)),
  withHistory: (field, op) => {
    const h = searchHistory[field];
    const before = h.entries().at(-1);
    const len = h.entries().length;
    const r = op(h);
    if (h.entries().at(-1) !== before || h.entries().length !== len) set((s) => ({ historyVersion: s.historyVersion + 1 }));
    return r;
  },
}));

/** 查询 / 包含 / 排除的当前值记入各自历史(VSCode onQueryTriggered 的 addToSearchHistoryDelayer)。 */
function recordAllHistory(): void {
  const s = useSearchStore.getState();
  s.recordHistory('pattern', s.pattern);
  s.recordHistory('include', s.include);
  s.recordHistory('exclude', s.exclude);
}

function schedule(): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    run();
  }, SEARCH_DEBOUNCE_MS);
}

function cancelCurrent(): void {
  clearTimeout(staleTimer);
  staleTimer = undefined;
  if (currentId === null) return;
  const id = currentId;
  currentId = null;
  try {
    void coApi.search.cancel(id).catch(() => {});
  } catch {
    // 取消失败无需处理:迟到的事件按 searchId 丢弃
  }
}

const EMPTY_RESULTS = {
  files: [] as readonly SearchFileResult[],
  resultCount: 0,
  emptyOnCompletion: false,
  limitHit: false,
  filesLimitHit: false,
  skippedLarge: 0,
  skippedUnreadable: 0,
  error: null,
  activeKey: null,
  collapsed: new Set<string>() as ReadonlySet<string>,
};

function run(): void {
  cancelCurrent();
  unbindResults();
  const s = useSearchStore.getState();
  if (s.pattern === '') {
    useSearchStore.setState({ ...EMPTY_RESULTS, status: 'idle' });
    return;
  }
  if (s.isRegex && regexSyntaxError(searchRegExpSource(s), searchRegExpFlags(s.matchCase)) !== null) {
    useSearchStore.setState({ ...EMPTY_RESULTS, status: 'invalid' });
    return;
  }
  const root = useWorkspaceStore.getState().root;
  if (root === null) {
    useSearchStore.setState({ ...EMPTY_RESULTS, status: 'no-workspace' });
    return;
  }
  ensureSubscribed();
  seq += 1;
  const id = `search-${seq}`;
  currentId = id;
  const query: SearchQuery = {
    pattern: s.pattern,
    isRegex: s.isRegex,
    matchCase: s.matchCase,
    wholeWord: s.wholeWord,
    include: s.include,
    exclude: s.exclude,
    // VSCode QueryBuilder:disregardIgnoreFiles = !useExcludesAndIgnoreFiles || !search.useIgnoreFiles
    ...(!s.useExcludesAndIgnoreFiles || !ignoreFilesSettingOn() ? { disregardIgnoreFiles: true } : null),
    ...(s.useExcludesAndIgnoreFiles ? null : { disregardExcludeSettings: true }),
  };
  // 已打开编辑器:内存内容上先搜(只读 editor.store),结果先显示;main 推来的同一文件结果在 applyEvent 里丢弃。
  const regex = buildSearchRegExp(query);
  // 含根外文件与无标题编辑器(VSCode getLocalResults 遍历所有已打开的文本模型)
  const local = searchOpenEditors(useEditorStore.getState().tabs, root, query, regex, { outsideRoot: true });
  currentRoot = root;
  searchedInMemory = local.searched;
  mergedLimitHit = local.limitHit;
  resultQuery = { root, regex };
  bindFiles(local.files);
  clearTimeout(historyTimer);
  historyTimer = setTimeout(() => {
    historyTimer = undefined;
    recordAllHistory();
  }, SEARCH_HISTORY_DELAY_MS);
  useSearchStore.setState({
    ...EMPTY_RESULTS,
    status: 'searching',
    searchRun: seq,
    files: mergeSortedSearchFiles([], local.files),
    resultCount: local.resultCount,
  });
  startOnMain(id, query, root, 0);
}

/**
 * 请 main 按本窗口登记的根开始搜索(带上 renderer 认为的根)。STALE = 登记还没跟上(换根 / 首次打开文件夹)→ 稍后用同一
 * searchId 重发,期间状态保持「搜索中」、不显示上一个文件夹的结果;重试用尽 → BAD_ROOT。
 */
function startOnMain(id: string, query: SearchQuery, root: string, attempt: number): void {
  const failed = (err: unknown) => fail(id, 'EXCEPTION', err instanceof Error ? err.message : String(err));
  try {
    coApi.search.start(id, query, root).then((r) => {
      if (!r.ok) {
        fail(id, r.code, r.message);
        return;
      }
      if (r.data === null || r.data === undefined || currentId !== id) return;
      if (attempt >= SEARCH_STALE_RETRY_MAX) {
        fail(id, ERROR_CODES.BAD_ROOT, 'workspace folder is not registered for this window');
        return;
      }
      staleTimer = setTimeout(() => {
        staleTimer = undefined;
        if (currentId === id) startOnMain(id, query, root, attempt + 1);
      }, SEARCH_STALE_RETRY_MS);
    }, failed);
  } catch (err) {
    failed(err);
  }
}

function fail(id: string, code: string, message: string): void {
  if (currentId !== id) return;
  currentId = null;
  useSearchStore.setState({ status: 'error', error: { code, message } });
}

function ensureSubscribed(): void {
  if (unsubscribe !== null) return;
  unsubscribe = coApi.search.onEvent(applyEvent);
}

function applyEvent(e: SearchEvent): void {
  if (e.searchId !== currentId) return; // 已取消 / 被新查询取代
  if (e.kind === 'files') {
    if (mergedLimitHit) return; // 总数已达上限(内存 + 磁盘合并口径)
    let arrived: readonly SearchFileResult[] = [];
    useSearchStore.setState((s) => {
      const merged = mergeDiskBatch(e.files, searchedInMemory, s.resultCount);
      if (merged.limitHit) mergedLimitHit = true;
      if (merged.files.length === 0) return s;
      bindFiles(merged.files);
      arrived = merged.files;
      return { files: mergeSortedSearchFiles(s.files, merged.files), resultCount: s.resultCount + merged.added };
    });
    // 搜索开始之后才打开的文件:这批是磁盘上的行列,而打开后的编辑 / 重载 / 保存发生在绑定之前、没排过重算 → 按编辑器内容补算一次
    //(VSCode FileMatch.createMatches:model 存在就 bindModel + 按 model 重算,不看是否脏);否则行列停在磁盘值,点击跳错行,直到再编辑一次。
    if (arrived.length > 0) {
      const open = new Map<string, string>();
      for (const t of useEditorStore.getState().tabs) {
        if (t.filePath !== null && !holdsImageFingerprint(t)) open.set(t.filePath, t.content);
      }
      for (const f of arrived) {
        const content = open.get(f.path);
        if (content === undefined) continue;
        const key = searchOverrideKey(f.relPath);
        pendingLive.set(key, { path: f.path, content });
        // 已排着的重算(用户编辑排的)不往后推:批次每 50ms 来一次,重置会让它在搜索结束前一直到不了
        scheduleLive(key, false);
      }
    }
    return;
  }
  currentId = null;
  if (e.kind === 'error') {
    useSearchStore.setState({ status: 'error', error: { code: e.code, message: e.message } });
    return;
  }
  // 跳过的大文件里已在编辑器中打开的,已在内存里搜过,不计入提示(路径列表有上限,超出部分按总数计)。
  let skippedLarge = e.skippedLargeCount ?? 0;
  for (const p of e.skippedLargePaths ?? []) {
    const rel = searchRelPath(currentRoot, p);
    if (rel !== null && searchedInMemory.has(searchOverrideKey(rel))) skippedLarge -= 1;
  }
  useSearchStore.setState((s) => ({
    status: 'done',
    emptyOnCompletion: s.resultCount === 0,
    limitHit: e.limitHit || mergedLimitHit,
    filesLimitHit: e.filesLimitHit,
    skippedLarge: Math.max(0, skippedLarge),
    skippedUnreadable: e.skippedUnreadableDirs ?? 0,
  }));
}

/** 移除 isGone(path) 为真的文件结果(计数 / 折叠 / 活动行一并修正);无命中不写 store。 */
function dropResultFiles(isGone: (path: string) => boolean): void {
  useSearchStore.setState((s) => {
    const files = s.files.filter((f) => !isGone(f.path));
    if (files.length === s.files.length) return s;
    for (const f of s.files) if (isGone(f.path)) unbindFile(f.relPath);
    let resultCount = 0;
    for (const f of files) resultCount += f.matches.length;
    const kept = new Set(files.map((f) => f.path));
    const collapsed = new Set([...s.collapsed].filter((p) => kept.has(p)));
    const activePath = s.activeKey === null ? null : s.activeKey.split('\0')[0]!;
    const activeKey = activePath !== null && kept.has(activePath) ? s.activeKey : null;
    return { files, resultCount, collapsed, activeKey };
  });
}

/** 结果树可见行键(文件行 + 未折叠文件的匹配行,与视图同序)。 */
export function visibleSearchRowKeys(files: readonly SearchFileResult[], collapsed: ReadonlySet<string>): SearchRowKey[] {
  const keys: SearchRowKey[] = [];
  for (const f of files) {
    keys.push(f.path);
    if (collapsed.has(f.path)) continue;
    for (let i = 0; i < f.matches.length; i += 1) keys.push(matchRowKey(f.path, i));
  }
  return keys;
}

/** 行键 → 文件路径与匹配序号(文件行 index = null)。 */
function parseRowKey(key: SearchRowKey): { path: string; index: number | null } {
  const at = key.indexOf('\0');
  return at < 0 ? { path: key, index: null } : { path: key.slice(0, at), index: Number(key.slice(at + 1)) };
}

/**
 * 右键「移除」(VSCode search.action.remove「Dismiss」):文件行 → 移除该文件全部结果;匹配行 → 移除该匹配(文件不剩匹配则
 * 连文件一起移除)。计数随之更新;活动行移到下一个同类行
 *(VSCode getElementToFocusAfterRemoved:匹配 → 下一个匹配,途中折叠的文件展开;文件 → 下一个文件;后面没有则同类的最后一个)。
 */
export function dismissSearchResult(key: SearchRowKey, expected?: SearchMatch, run?: number): void {
  useSearchStore.setState((s) => {
    // 调用方取键时的搜索轮次已被新一轮搜索取代:行指的是旧结果,新结果里同一文件 / 同一身份的匹配不是它 → 不移除
    if (run !== undefined && run !== s.searchRun) return s;
    const parsed = parseRowKey(key);
    const { path } = parsed;
    const file = s.files.find((f) => f.path === path);
    let { index } = parsed;
    // 调用方取键之后结果变了(右键菜单开着时重算 / 新一轮搜索):键里的序号此刻可能是另一个匹配 → 按匹配身份重新定位,
    // 已不在就什么都不移除(VSCode RemoveAction 按 Match 元素)。
    if (index !== null && expected !== undefined && file) {
      const want = matchIdentity(expected);
      index = file.matches.findIndex((m) => matchIdentity(m) === want);
      if (index < 0) return s;
    }
    if (!file || (index !== null && !file.matches[index])) return s;
    const fileAt = s.files.indexOf(file);
    const keepFile = index !== null && file.matches.length > 1;
    // 编辑后重算时不让移除的匹配复活(VSCode FileMatch._removedTextMatches);整个文件移除 → 解除绑定(VSCode dispose)
    if (index === null) unbindFile(file.relPath);
    else rememberDismissed(file.relPath, file.matches[index]!);
    const files = keepFile
      ? s.files.map((f) => (f === file ? { ...f, matches: f.matches.filter((_, i) => i !== index) } : f))
      : s.files.filter((f) => f !== file);
    let collapsed = keepFile || !s.collapsed.has(path) ? s.collapsed : new Set([...s.collapsed].filter((p) => p !== path));
    let activeKey: SearchRowKey | null = null;
    if (index === null) {
      // 文件行 → 下一个文件行,没有则最后一个
      activeKey = (files[fileAt] ?? files[files.length - 1])?.path ?? null;
    } else if (files.length > 0) {
      // 匹配行 → 下一个匹配(同文件里的下一个;没有则后面文件的第一个,折叠着的展开),后面没有则最后一个匹配
      const same = keepFile ? files[fileAt]! : null;
      let target: SearchFileResult;
      let i: number;
      if (same && index < same.matches.length) [target, i] = [same, index];
      else {
        const next = files[keepFile ? fileAt + 1 : fileAt];
        target = next ?? files[files.length - 1]!;
        i = next ? 0 : target.matches.length - 1;
      }
      activeKey = matchRowKey(target.path, i);
      if (collapsed.has(target.path)) collapsed = new Set([...collapsed].filter((p) => p !== target.path));
    }
    // 新活动行可能在视口外(跨到下一个文件、展开了折叠的文件)→ 滚入视图(VSCode RemoveAction.run:viewer.reveal(nextFocusElement))
    return {
      files,
      resultCount: s.resultCount - (index === null ? file.matches.length : 1),
      collapsed,
      activeKey,
      revealRequest: s.revealRequest + 1,
    };
  });
}

/** VSCode extractSearchFilePattern:`a.test.ts` → `*.test.ts`;无扩展名 → 文件名本身。 */
export function fileTypePattern(fileName: string): string {
  const parts = fileName.split('.');
  return parts.length <= 1 ? fileName : `*.${parts.slice(1).join('.')}`;
}

/**
 * 右键「从搜索中排除 / 在搜索中包含文件类型」(VSCode modifySearchFileTypePattern):把该文件的类型 glob 追加到排除 / 包含框
 *(已有则不动),展开详情并立即重搜。
 */
export function addFileTypeToSearch(file: SearchFileResult, kind: 'include' | 'exclude'): void {
  const s = useSearchStore.getState();
  const pattern = fileTypePattern(searchResultFileName(file));
  const current = kind === 'include' ? s.include : s.exclude;
  const existing = current.split(',').map((p) => p.trim()).filter((p) => p.length > 0);
  if (existing.includes(pattern)) return;
  const next = current.trim() === '' ? pattern : `${current}, ${pattern}`;
  if (kind === 'include') s.setInclude(next);
  else s.setExclude(next);
  if (!useSearchStore.getState().detailsOpen) s.toggleDetails();
  s.searchNow();
}

// ── 结果文件随编辑更新(VSCode FileMatch.bindModel / updateMatchesForModel)────────────────────────────────────────
// 当前结果里出现过的文件都「绑定」(覆盖键);其已打开 tab 的内容变化(用户输入、外部重载)→ 防抖
// SEARCH_LIVE_UPDATE_MS 后在最新内容上按结果所属的查询重算该文件。编辑到 0 个匹配 → 从列表移除但仍绑定,改回有匹配时按结果次序
//(compareSearchFiles)插回原位置(VSCode FolderMatch.onFileChange,结果树按比较器排序)。tab 新打开不重算(VSCode bindModel 只订阅);关闭前已排队的重算用关闭前的最后内容
//(VSCode onModelWillDispose),之后不回读磁盘。不在结果里的文件编辑后不加入(VSCode 只有 FileMatch 绑定 model)。

/** 当前结果所属的根与正则(重算用;查询框改了但还没搜不影响)。 */
let resultQuery: { readonly root: string; readonly regex: RegExp } | null = null;
/** 绑定的文件(覆盖键)。 */
let bound = new Set<string>();
/** 用户移除的单个匹配(覆盖键 → 匹配身份:行列长 + 命中文本,同 VSCode FileMatch._removedTextMatches 按 Match.id()),重算时不复活;同一位置编辑成别的文本是另一个匹配。 */
let dismissed = new Map<string, Set<string>>();
/** 待重算的文件(覆盖键 → 最新的路径与内容)。 */
let pendingLive = new Map<string, { readonly path: string; readonly content: string }>();
// 每个结果文件一个重算定时器(VSCode FileMatch 各自的 RunOnceScheduler):别的文件(在不在结果里都一样)持续变化不推迟它
const liveTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleLive(key: string, restart: boolean): void {
  const timer = liveTimers.get(key);
  if (timer !== undefined) {
    if (!restart) return;
    clearTimeout(timer);
  }
  liveTimers.set(key, setTimeout(() => flushLive(key), SEARCH_LIVE_UPDATE_MS));
}

function cancelLive(key: string): void {
  clearTimeout(liveTimers.get(key));
  liveTimers.delete(key);
  pendingLive.delete(key);
}

const matchId = (m: SearchMatch) => `${m.line}:${m.column}:${m.length}`;
/** 匹配身份(VSCode Match.id():range + matchString;重算后活动行按它跟随)。 */
// 命中文本只取与前文无关的前缀:长命中在预览里被截到「封顶 − 前文长度」,前文长度随同一行前面的词边界变(等长改动前文也会变)
// 再减 1:封顶处不留半个代理对,命中第「封顶 − 前文」个码元是高代理时预览少一个
const HIT_TEXT_STABLE = SEARCH_PREVIEW_MAX - SEARCH_PREVIEW_BEFORE_MAX - 1;
const matchIdentity = (m: SearchMatch) =>
  `${matchId(m)}:${m.preview.slice(m.previewStart, m.previewStart + Math.min(m.previewLength, HIT_TEXT_STABLE))}`;

function bindFiles(files: readonly SearchFileResult[]): void {
  for (const f of files) {
    const key = searchOverrideKey(f.relPath);
    bound.add(key);
  }
}

function unbindFile(relPath: string): void {
  const key = searchOverrideKey(relPath);
  bound.delete(key);
  dismissed.delete(key);
  cancelLive(key);
}

function rememberDismissed(relPath: string, m: SearchMatch): void {
  const key = searchOverrideKey(relPath);
  let set = dismissed.get(key);
  if (!set) dismissed.set(key, (set = new Set()));
  set.add(matchIdentity(m));
}

function unbindResults(): void {
  resultQuery = null;
  bound = new Set();
  dismissed = new Map();
  pendingLive = new Map();
  for (const timer of liveTimers.values()) clearTimeout(timer);
  liveTimers.clear();
}

useEditorStore.subscribe((s, prev) => {
  if (s.tabs === prev.tabs || resultQuery === null || bound.size === 0) return;
  const root = resultQuery.root;
  const before = new Map(prev.tabs.map((t) => [t.id, t]));
  // 只重排变化的那个结果文件自己的定时器(VSCode 每个结果文件一个 RunOnceScheduler,只由自己的 model 变化重排):别的已打开
  // tab 持续变化(外部追加写入的日志 / 在别的文件里连续输入)不能把已排好的重算一直往后推
  for (const tab of s.tabs) {
    const old = before.get(tab.id);
    before.delete(tab.id);
    if (old === undefined || old.content === tab.content) continue; // 新打开不重算(VSCode bindModel)
    const at = openEditorRelPath(root, tab.filePath);
    if (at === null) continue;
    const key = searchOverrideKey(at.relPath);
    if (!bound.has(key)) continue;
    pendingLive.set(key, { path: tab.filePath, content: tab.content });
    scheduleLive(key, true);
  }
  // 无标题编辑器关闭 / 另存为(tab 换成磁盘路径)→ 其结果移除(VSCode SearchView.onUntitledDidDispose);磁盘文件关闭后结果保留
  const goneUntitled = [...before.values()].filter((t) => isUntitledPath(t.filePath) && bound.has(searchOverrideKey(t.filePath)));
  if (goneUntitled.length > 0) {
    dropResultFiles((p) => goneUntitled.some((t) => t.filePath === p));
    for (const t of goneUntitled) unbindFile(t.filePath); // 编辑到 0 个匹配(不在列表里但仍绑定)的同样解除:编号再被新建复用时不复活
  }
});

function flushLive(key: string): void {
  liveTimers.delete(key);
  const doc = pendingLive.get(key);
  pendingLive.delete(key);
  const q = resultQuery;
  if (q === null || doc === undefined) return;
  recomputeFile(q, key, doc.path, doc.content);
}

function recomputeFile(q: NonNullable<typeof resultQuery>, key: string, path: string, content: string): void {
  const at0 = openEditorRelPath(q.root, path);
  if (!bound.has(key) || at0 === null) return;
  const rel = at0.relPath;
  useSearchStore.setState((s) => {
    const at = s.files.findIndex((f) => searchOverrideKey(f.relPath) === key);
    const old = at >= 0 ? s.files[at]! : null;
    const others = s.resultCount - (old?.matches.length ?? 0);
    const budget = Math.min(SEARCH_MAX_RESULTS_PER_FILE, SEARCH_MAX_RESULTS - others);
    const found = budget > 0 ? matchSearchText(content, q.regex, budget) : { matches: [], more: false };
    const gone = dismissed.get(key);
    const matches = gone ? found.matches.filter((m) => !gone.has(matchIdentity(m))) : found.matches;
    const filePath = old?.path ?? path;
    const file: SearchFileResult | null =
      matches.length === 0
        ? null
        : {
            path: filePath,
            relPath: rel,
            ...(at0.outsideRoot ? { outsideRoot: true as const } : {}),
            matches,
            ...(found.more && budget === SEARCH_MAX_RESULTS_PER_FILE ? { truncated: true as const } : {}),
          };
    if (old === null && file === null) return s;
    let files: SearchFileResult[];
    if (old !== null) {
      files = file === null ? s.files.filter((_, i) => i !== at) : s.files.map((f, i) => (i === at ? file : f));
    } else {
      files = mergeSortedSearchFiles(s.files, [file!]);
    }
    // 活动行按匹配身份(行列 + 长度 + 命中文本,VSCode Match.id = 资源 + range + matchString;结果树 identityProvider 按 id 保留
    // 焦点 / 选择)跟随:同一匹配仍在 → 指向它的新序号(前面新增 / 删掉的匹配不让它错位);它本身没了或位置变了 → 无(VSCode
    // TraitSpliceable 按 id 找不到即失去焦点 / 选择,不改指向别的匹配);文件没了 → 无。文件行不变。
    let activeKey = s.activeKey;
    if (activeKey !== null) {
      const { path: activePath, index } = parseRowKey(activeKey);
      if (activePath === filePath) {
        if (file === null) activeKey = null;
        else if (index !== null) {
          const was = old?.matches[index];
          const now = was === undefined ? -1 : file.matches.findIndex((m) => matchIdentity(m) === matchIdentity(was));
          activeKey = now < 0 ? null : matchRowKey(filePath, now);
        }
      }
    }
    const collapsed = file === null && s.collapsed.has(filePath) ? new Set([...s.collapsed].filter((p) => p !== filePath)) : s.collapsed;
    return { files, resultCount: others + (file?.matches.length ?? 0), activeKey, collapsed };
  });
}

onEditorPathChange((c) => {
  if (c.kind === 'moved') dropResultFiles((p) => isSameOrInsidePath(c.oldPath, p));
  else {
    // 删除路径的比较键建 Set,每个结果文件只查其 O(深度) 个祖先键(同 pruneClipboardPaths;两两比较在批量删除时是平方级)
    const fold = containmentFold();
    const keys = new Set(c.paths.map((r) => containmentKey(r, fold)));
    const isRemovedKey = (key: string): boolean => keys.has(key);
    dropResultFiles((p) => keys.has('') || someContainmentCandidate(fold(p), isRemovedKey));
  }
});

/**
 * 工作区切换:旧结果立即作废,按当前查询对新根重搜(VSCode SearchView.onDidChangeFolderLocation → rerunSearchForNewLocation)。
 * 还没搜过(查询为空 / 重启恢复出的输入,status 都是 idle)且无在途查询 → 不搜(恢复输入不自动重搜;去抖中的输入由其定时器
 * 照常搜)。在 store 里订阅而不是放在面板 effect:与 setRoot 同步(换根后的第一帧就不显示旧结果),面板没打开时换根也作废。
 * main 的根登记可能还没跟上 → search:start 回 STALE 后重发(startOnMain)。
 */
function rerunSearch(): void {
  if (useSearchStore.getState().status === 'idle' && currentId === null) return;
  useSearchStore.getState().searchNow();
}

useWorkspaceStore.subscribe((s, prev) => {
  if (s.root !== prev.root) rerunSearch();
});

/** 打开匹配的方式(VSCode ResourceNavigator / list.select / list.toggleExpand 给出的 preserveFocus 与 pinned)。 */
export interface SearchMatchOpenOptions {
  /** 以预览方式打开(单击 / Space / F4;缺省常驻:双击 / Enter。BDD: src/__tests__/editor-preview-tab/)。 */
  readonly preview?: boolean;
  /** 定位并选中,但焦点留在结果树(单击 / Space;缺省焦点进编辑器:双击 / Enter / F4)。 */
  readonly preserveFocus?: boolean;
  /** 打开到该编辑器组(在侧边打开,见 openSearchMatchToSide)。 */
  readonly groupId?: string;
  /** 文件不是 UTF-8、在编码选择器里选定后按该编码重开结束时调用(见 openFileInEditorOrNotify;openSearchMatchToSide 用)。 */
  readonly afterEncodingReopen?: () => void;
  /** 读盘期间被更晚的用户选择超越(见 OpenFileOptions.onSuperseded;openSearchMatchToSide 用)。 */
  readonly onSuperseded?: () => void;
}

/** 打开某个匹配并选中它(失败统一提示;列 / 长度均为 UTF-16,与编辑器同一单位)。 */
export function openSearchMatch(file: SearchFileResult, index: number, opts: SearchMatchOpenOptions = {}): Promise<boolean> {
  const m = file.matches[index];
  if (!m) return Promise.resolve(false);
  const name = searchResultFileName(file);
  const preview = opts.preview === true;
  const openOpts = {
    preview,
    ...(opts.groupId === undefined ? {} : { groupId: opts.groupId }),
    ...(opts.onSuperseded === undefined ? {} : { onSuperseded: opts.onSuperseded }),
  };
  const at = { line: m.line, column: m.column, length: m.length };
  // 结果过时(文件已变短)→ 行列夹到文档范围(越界行 → 最后一行、列不超过行尾,clampGotoLine),同搜索编辑器打开结果、⌘P「文件:行」
  const reveal = opts.preserveFocus === true ? { clampToDocument: true, preserveFocus: true } : { clampToDocument: true };
  // 无标题编辑器(`untitled:…` 不是磁盘路径):切到该 tab 再定位(同 ⌘P 编辑器历史里的无标题项)
  if (isUntitledPath(file.path)) return openFileOrNotify(() => openUntitledInEditor(file.path, at, openOpts, reveal), name);
  // 失败处理同资源管理器打开:不是 UTF-8 → 编码选择器(选定后按该编码打开并定位);二进制 / 过大按界面语言提示
  return openFileInEditorOrNotify(
    [file.path, at, openOpts, reveal],
    name,
    opts.afterEncodingReopen,
  );
}

/**
 * 在侧边打开匹配(右边没有编辑器组就向右拆出新组)。缺省 = VSCode search.action.openResultToSide(mac ⌃Enter、其它 Ctrl+Enter):
 * 常驻、侧边组获焦。preserveFocus(⌘ / ⌃ / ⌥ 单击,VSCode ResourceNavigator.onPointer 的 sideBySide):以预览方式、焦点留在结果树,
 * 活动编辑器组不变(同资源管理器 ⌥ 单击)。BDD: src/__tests__/open-to-side-from-pickers/、src/__tests__/workspace-search/
 */
export async function openSearchMatchToSide(
  file: SearchFileResult,
  index: number,
  opts: Pick<SearchMatchOpenOptions, 'preview' | 'preserveFocus'> = {},
): Promise<boolean> {
  if (!file.matches[index]) return false;
  const preserveFocus = opts.preserveFocus === true;
  const activeBefore = useEditorStore.getState().activeGroupId;
  const groupId = takeSideEditorGroup(!preserveFocus);
  // 不是 UTF-8:弹编码选择器时这里已先还回;选定后按编码重开到侧边组又会激活它 → 重开结束再还一次
  // 读盘期间被更晚的用户选择超越(用户又点了别的组 / tab)→ 不把活动组还回过期的 activeBefore
  let superseded = false;
  const restore = preserveFocus
    ? () => {
        if (!superseded) restoreActiveEditorGroup(activeBefore);
      }
    : undefined;
  const ok = await openSearchMatch(file, index, {
    ...opts,
    ...(groupId === undefined ? {} : { groupId }),
    ...(restore === undefined
      ? {}
      : {
          afterEncodingReopen: restore,
          onSuperseded: () => {
            superseded = true;
          },
        }),
  });
  restore?.();
  return ok;
}

/**
 * 匹配行的读屏名称:行预览、列、命中文本。文案 Ported from VSCode SearchAccessibilityProvider.getAriaLabel 的 searchResultAria
 *(searchResultsView.ts,见 LICENSE-3RD-PARTY.md)。
 * 结果树匹配行与 F4 / ⇧F4 播报共用。
 */
export function searchMatchAriaLabel(m: SearchMatch): string {
  const match = m.preview.slice(m.previewStart, m.previewStart + m.previewLength);
  return translate('panels.search.match_aria', { text: m.preview, column: m.column, match });
}

/**
 * F4 / ⇧F4(VSCode search.action.focusNext/PreviousSearchResult):活动行移到下 / 上一个匹配(循环、跨文件),并以预览方式
 * 打开它(VSCode searchView.selectNext/PreviousMatch 用 getSelectionKeyboardEvent(undefined, false, false) 选中 → pinned=false),
 * 读屏播报该匹配的名称(同上 selectNextMatch 的 aria.status(getAriaLabel))。
 */
export async function focusNextSearchResult(delta: 1 | -1): Promise<void> {
  const s = useSearchStore.getState();
  const all: { file: SearchFileResult; index: number }[] = [];
  for (const file of s.files) for (let i = 0; i < file.matches.length; i += 1) all.push({ file, index: i });
  if (all.length === 0) return;
  let at = all.findIndex((r) => matchRowKey(r.file.path, r.index) === s.activeKey);
  if (at < 0) {
    // 活动行是文件行(或无):下一个 = 该文件第一个匹配,上一个 = 前一个文件的最后一个匹配
    const fileAt = s.activeKey === null ? -1 : all.findIndex((r) => r.file.path === s.activeKey);
    at = fileAt < 0 ? (delta > 0 ? -1 : 0) : delta > 0 ? fileAt - 1 : fileAt;
  }
  const next = all[(at + delta + all.length) % all.length]!;
  if (s.collapsed.has(next.file.path)) s.toggleCollapsed(next.file.path, false);
  s.setActiveKey(matchRowKey(next.file.path, next.index));
  announce(searchMatchAriaLabel(next.file.matches[next.index]!));
  await openSearchMatch(next.file, next.index, { preview: true });
}

/** 持久化的搜索输入(只含非默认项;全部默认 → null,窗口段不写该字段)。 */
export function searchInputSnapshot(): PersistedSearchInput | null {
  const s = useSearchStore.getState();
  const history = historySnapshot();
  if (
    history === null &&
    s.pattern === '' &&
    !s.isRegex &&
    !s.matchCase &&
    !s.wholeWord &&
    s.include === '' &&
    s.exclude === '' &&
    s.useExcludesAndIgnoreFiles &&
    !s.detailsOpen
  ) {
    return null;
  }
  return {
    pattern: s.pattern,
    ...(s.isRegex ? { isRegex: true } : null),
    ...(s.matchCase ? { matchCase: true } : null),
    ...(s.wholeWord ? { wholeWord: true } : null),
    ...(s.include === '' ? null : { include: s.include }),
    ...(s.exclude === '' ? null : { exclude: s.exclude }),
    ...(s.useExcludesAndIgnoreFiles ? null : { useExcludesAndIgnoreFiles: false }),
    ...(s.detailsOpen ? { detailsOpen: true } : null),
    ...(history === null ? null : { history }),
  };
}

function historySnapshot(): NonNullable<PersistedSearchInput['history']> | null {
  const out: { -readonly [K in SearchHistoryField]?: string[] } = {};
  let any = false;
  for (const field of ['pattern', 'include', 'exclude'] as const) {
    const items = searchHistory[field].entries();
    if (items.length === 0) continue;
    out[field] = [...items];
    any = true;
  }
  return any ? out : null;
}

/** 重启恢复搜索输入:只回填输入,不发起搜索(结果保持空,status idle);缺省(旧数据)→ 保持当前(空)输入。 */
type RestorableSearchInput = Omit<PersistedSearchInput, 'history'> & {
  readonly history?: { readonly [K in SearchHistoryField]?: readonly string[] } | undefined;
};

export function restoreSearchInput(input: RestorableSearchInput | undefined): void {
  if (input === undefined) return;
  const before = queryKey();
  useSearchStore.setState({
    pattern: clampSearchQuery(input.pattern),
    isRegex: input.isRegex === true,
    matchCase: input.matchCase === true,
    wholeWord: input.wholeWord === true,
    include: sliceCodeUnits(input.include ?? '', SEARCH_GLOB_MAX),
    exclude: sliceCodeUnits(input.exclude ?? '', SEARCH_GLOB_MAX),
    useExcludesAndIgnoreFiles: input.useExcludesAndIgnoreFiles !== false,
    detailsOpen: input.detailsOpen === true,
  });
  restoreSearchHistory(input.history);
  // 同一窗口切到有快照的文件夹:换根时已按旧查询重搜(rerunSearch)→ 按恢复的输入重搜 / 取消并清空,结果与输入框一致。
  // 没搜过(重启恢复,status idle)不自动搜,同 rerunSearch。
  if (queryKey() !== before) rerunSearch();
}

/** 只恢复搜索历史(缺省 = 清空);历史是工作区作用域(VSCode workspace storage)。 */
export function restoreSearchHistory(history: RestorableSearchInput['history']): void {
  for (const field of ['pattern', 'include', 'exclude'] as const) {
    const h = searchHistory[field];
    h.clear();
    for (const item of history?.[field] ?? []) h.add(item);
  }
}

function queryKey(): string {
  const s = useSearchStore.getState();
  return JSON.stringify([s.pattern, s.isRegex, s.matchCase, s.wholeWord, s.include, s.exclude, s.useExcludesAndIgnoreFiles]);
}

export function __resetSearchForTest(): void {
  clearTimeout(timer);
  timer = undefined;
  clearTimeout(staleTimer);
  staleTimer = undefined;
  currentId = null;
  seq = 0;
  currentRoot = '';
  searchedInMemory = new Set();
  mergedLimitHit = false;
  clearTimeout(historyTimer);
  historyTimer = undefined;
  unbindResults();
  for (const h of Object.values(searchHistory)) h.clear();
  unsubscribe?.();
  unsubscribe = null;
  useSearchStore.setState({ ...INITIAL, collapsed: new Set() });
}
