// 打开搜索编辑器(VSCode searchEditorActions.openNewSearchEditor / createEditorFromSearchResult / openSearchEditor):新建的是
// 未保存的搜索编辑器 tab(`untitled:Search-N`,内容 = `.code-search` 文本:头部 + 结果),常驻、落在触发窗口的编辑器组并聚焦其查询框;
// 带查询时随即搜索(VSCode search.searchOnType 默认开时 openNewSearchEditor 自动 triggerSearch)。上下文行数缺省取设置
// search.searchEditor.defaultNumberOfContextLines(默认 1)。另含 F4 / ⇧F4 的活动搜索编辑器登记(VSCode 活动编辑器是搜索编辑器时
// F4 在其结果间跳转,否则交给搜索视图)。BDD: src/__tests__/search-editor/

import type { EditorView } from '@codemirror/view';
import { beginUserActivation, createTab, groupActiveTabIdOf, groupTabsOf, useEditorStore, type EditorTab } from '@/stores/editor.store';
import { getStoredSettingValue } from '@/plugins/settings/values-store';
import { SEARCH_EDITOR_DEFAULT_CONTEXT_LINES } from '@/plugins/settings/core-setting-specs';
import { requestEditorFocus } from '../Editor/editor-focus-registry';
import { editorGroupForOpen } from '../Editor/editor-open-group';
import { searchEditorUntitledNumberOf, searchEditorUntitledPath } from '../../../electron/shared/untitled';
import { SEARCH_CONTEXT_LINES_MAX } from '../../../electron/shared/search-editor-lines';
import { defaultSearchConfig, serializeSearchEditor, type SearchEditorConfig } from './search-editor-serialization';

/** 设置里的默认上下文行数(非法值 → 默认 1;截到 0..SEARCH_CONTEXT_LINES_MAX)。 */
export function defaultSearchEditorContextLines(): number {
  const v = getStoredSettingValue(SEARCH_EDITOR_DEFAULT_CONTEXT_LINES.id);
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : SEARCH_EDITOR_DEFAULT_CONTEXT_LINES.default;
  return Math.max(0, Math.min(SEARCH_CONTEXT_LINES_MAX, n));
}

/** 下一个未保存搜索编辑器的编号:当前没被占用的最小正整数。 */
function nextSearchEditorNumber(tabs: readonly Pick<EditorTab, 'filePath'>[]): number {
  const used = new Set<number>();
  for (const tab of tabs) {
    const n = searchEditorUntitledNumberOf(tab.filePath);
    if (n !== null) used.add(n);
  }
  let n = 1;
  while (used.has(n)) n += 1;
  return n;
}

/** 新开的搜索编辑器挂载后要立即搜索的(tab id);视图挂载时取走。 */
const pendingInitialSearch = new Set<string>();

/** 视图挂载时调用:是否要立即搜索(只取一次)。 */
export function takeInitialSearch(tabId: string): boolean {
  return pendingInitialSearch.delete(tabId);
}

/**
 * 新建搜索编辑器并激活、聚焦查询框;config 未给的项用默认值(上下文行数 = 设置)。query 非空 → 挂载后立即搜索。返回 tab id;
 * 拒开(tab 数上限)→ null。
 */
export function openNewSearchEditor(config: Partial<SearchEditorConfig> = {}, requestedGroupId?: string): string | null {
  const groupId = requestedGroupId ?? editorGroupForOpen();
  const store = useEditorStore.getState();
  const id = searchEditorUntitledPath(nextSearchEditorNumber(store.tabs));
  const full: SearchEditorConfig = {
    ...defaultSearchConfig(),
    ...config,
    contextLines: config.contextLines ?? defaultSearchEditorContextLines(),
  };
  if (full.query !== '') pendingInitialSearch.add(id);
  store.openTab(createTab(id, serializeSearchEditor(full, '')), groupId === undefined ? { preview: false } : { preview: false, groupId });
  const after = useEditorStore.getState();
  const gid = groupId ?? after.activeGroupId;
  if (!groupTabsOf(after, gid).some((t) => t.id === id)) {
    pendingInitialSearch.delete(id);
    return null;
  }
  beginUserActivation(); // 同 newUntitledFile:新建是更晚的用户选择,在途的读盘打开不抢活动标签
  requestEditorFocus(id, gid);
  return id;
}

/** 搜索视图的当前输入(「在编辑器中打开搜索结果」/ 视图里的「新建搜索编辑器」带过去)。 */
export interface SearchViewInput {
  readonly pattern: string;
  readonly isRegex: boolean;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  readonly include: string;
  readonly exclude: string;
  readonly useExcludesAndIgnoreFiles: boolean;
}

/** 搜索视图输入 → 搜索编辑器配置(不含查询;VSCode openSearchEditor 的参数)。 */
export function searchViewOptions(s: SearchViewInput): Partial<SearchEditorConfig> {
  return {
    isRegexp: s.isRegex,
    isCaseSensitive: s.matchCase,
    matchWholeWord: s.wholeWord,
    filesToInclude: s.include,
    filesToExclude: s.exclude,
    useExcludeSettingsAndIgnoreFiles: s.useExcludesAndIgnoreFiles,
    showIncludesExcludes: !!(s.include || s.exclude || !s.useExcludesAndIgnoreFiles),
  };
}

/**
 * 在编辑器中打开搜索结果(VSCode search.action.openInEditor):按搜索视图的查询与选项新建搜索编辑器,上下文行数取设置,
 * 重新搜索(VSCode 默认上下文行数非 0 时同样重新搜索;为 0 时 VSCode 直接拷贝视图里的结果,这里同样重新搜索)。查询为空 → 不打开。
 */
export function openSearchResultsInEditor(s: SearchViewInput): string | null {
  if (s.pattern === '') return null;
  return openNewSearchEditor({ ...searchViewOptions(s), query: s.pattern });
}

// ── 活动搜索编辑器(F4 / ⇧F4)─────────────────────────────────────────────────

export interface SearchEditorHandle {
  /** 跳到下 / 上一个命中(选中并聚焦结果)。 */
  focusNextResult(reverse: boolean): void;
  /** 结果区视图(VSCode SearchEditor.getControl():焦点不在结果区时转到行等命令的目标,见 commandTextTarget)。 */
  resultView(): EditorView | null;
}

const handles = new Map<string, SearchEditorHandle>();
const keyOf = (tabId: string, groupId: string) => `${groupId}\0${tabId}`;

/** 视图挂载时登记(同组同 tab 后登记者取代先登记者);返回注销函数。 */
export function registerSearchEditorHandle(tabId: string, groupId: string, handle: SearchEditorHandle): () => void {
  const key = keyOf(tabId, groupId);
  handles.set(key, handle);
  return () => {
    if (handles.get(key) === handle) handles.delete(key);
  };
}

/** 该组该 tab 的搜索编辑器句柄(不是搜索编辑器 / 未挂载 → null)。 */
export function searchEditorHandleOf(tabId: string, groupId: string): SearchEditorHandle | null {
  return handles.get(keyOf(tabId, groupId)) ?? null;
}

/** 该编辑器组(缺省:活动编辑器组)的活动 tab 是搜索编辑器 → 它的句柄;否则 null。 */
export function activeSearchEditorHandle(groupId = useEditorStore.getState().activeGroupId): SearchEditorHandle | null {
  const tabId = groupActiveTabIdOf(useEditorStore.getState(), groupId);
  return tabId === null ? null : searchEditorHandleOf(tabId, groupId);
}
