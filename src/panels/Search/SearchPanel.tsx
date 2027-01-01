// 在文件中查找视图(dock 单例面板 `search`,对齐 VSCode Search 视图):查询框 + 正则 / 大小写 / 全词开关 + 可折叠的包含 /
// 排除 glob;状态行(静态,结束时经 announce 播一次)给出计数 / 搜索中 / 无结果 / 截断 / 失败 / 已取消,无结果时附排除项提示与入口(打开设置 /
// 在所有文件中重新搜索,VSCode SearchView.onSearchComplete);搜索进行中顶部细进度条(延迟 300ms)+「取消搜索」按钮、
// 结果树 aria-busy,结果树上 Esc 取消(VSCode search.action.cancel);结果按文件分组的虚拟化树(role=tree,
// aria-activedescendant),键盘 ↑↓ / ←→ / Home / End / Enter,单击打开。三个输入框 ↑ / ↓ 翻各自的历史、⌘↓ / ⌘↑ 在输入框与结果树间
// 移动;选项按钮旁「刷新 / 清除搜索结果 / 全部折叠 ↔ 全部展开」(VSCode 视图标题栏操作)。状态与调度在 search-store。
// 结果行右键 / Shift+F10 菜单(VSCode MenuId.SearchContext),外壳同 tab 右键菜单(TabContextMenu)。
// BDD: src/__tests__/workspace-search/、src/__tests__/list-context-menus/

import { FILE_NAME_TEXT_CLASS, revealInvisibleChars } from '@/lib/untrusted-text';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { useVirtualizer, type Range } from '@tanstack/react-virtual';
import { rangeWithPinnedIndex } from '@/lib/virtual-range';
import { useShallow } from 'zustand/react/shallow';
import { Badge, Button, IconButton, Input, ProgressBar, TruncateStart, useDelayedActive } from '@/design';
import { isImeComposing } from '@/design/ime';
import { isInsideMenu } from '@/lib/menu-focus';
import { translateCount, useT } from '@/i18n';
import { matchFindOptionHotkey, type FindOption } from '@/lib/find-options';
import { FindOptionToggles } from '@/lib/FindOptionToggles';
import { announce } from '@/lib/announce';
import { localizeErrorByCode } from '@/lib/localize-error';
import { MAX_SEARCH_QUERY_LEN, regexSyntaxError } from '@/lib/search-query';
import { TabContextMenu, type TabMenuEntry } from '@/lib/TabContextMenu';
import { copyToClipboardOrNotify } from '@/panels/Explorer/copy-to-clipboard';
import { ChevronDownIcon, ClearAllIcon, CollapseAllIcon, ExcludeIcon, ExpandAllIcon, MoreActionsIcon, NewSearchEditorIcon, RefreshIcon, StopIcon } from '@/lib/ui-icons';
import { matchesHotkey } from '@/plugins/command-palette/useCommandHotkeys';
import { OPEN_TO_SIDE_HOTKEY } from '@/panels/Explorer/tree-keyboard';
import { PICKER_MATCH_CLASS_NAME, pickerRowSecondaryClassName, treeRowClassName } from '@/plugins/picker/picker-row';
import { isVirtualIndexRendered } from '@/plugins/picker/use-picker-list';
import { measurePageNavGeometry, pageNavTarget } from '@/lib/list-page-nav';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { coApp } from '@/plugins/co-app';
import { runRegisteredCommand } from '@/lib/run-contributed-action';
import { OPEN_FOLDER_COMMAND } from '@/panels/Explorer/explorer-commands';
import { openSettingsWithQuery } from '@/lib/toggle-settings-panel';
import { useGitStatus } from '@/panels/Explorer/hooks/useGitStatus';
import { fileGitDecoration, GIT_KIND_LABEL_KEY, GIT_KIND_TEXT_CLASS } from '@/panels/Explorer/git-decorations';
import { useSettingValue } from '@/plugins/settings/values-store';
import { announceHistoryValue } from '@/panels/Editor/find-widget-model';
import { SEARCH_DECORATIONS_BADGES, SEARCH_DECORATIONS_COLORS } from '@/plugins/settings/core-setting-specs';
import {
  addFileTypeToSearch,
  dismissSearchResult,
  matchRowKey,
  openSearchMatch,
  openSearchMatchToSide,
  searchHistory,
  searchMatchAriaLabel,
  useSearchStore,
  type SearchHistoryField,
  type SearchRowKey,
} from './search-store';
import { searchAllText, searchFileCopyPath, searchFileText, searchLineDelimiter, searchMatchText } from './search-copy';
import { editorTabTitle, isUntitledPath } from '@/panels/Editor/untitled';
import { detectPlatform, formatHotkey } from '@/plugins/command-palette/format-hotkey';
import { editorSelectionSeed } from './editor-selection-seed';
import { openNewSearchEditor, openSearchResultsInEditor, searchViewOptions } from '../SearchEditor/search-editor-open';
import { SEARCH_MAX_FILES, searchRegExpFlags, searchRegExpSource, type SearchFileResult } from '../../../electron/shared/workspace-search';

const ROW_HEIGHT = 22;
const STORE_OPTION: Readonly<Record<FindOption, 'matchCase' | 'wholeWord' | 'isRegex'>> = {
  caseSensitive: 'matchCase',
  wholeWord: 'wholeWord',
  regex: 'isRegex',
};
const CHEVRON_ICON = <ChevronDownIcon size={14} />;
const DETAILS_ICON = <MoreActionsIcon size={14} />;
const NEW_SEARCH_EDITOR_ICON = <NewSearchEditorIcon size={14} />;
/** 在编辑器中打开搜索结果(VSCode search.action.openInEditor:mac ⌘Enter、其它 Alt+Enter,搜索视图获焦且有结果时)。 */
const OPEN_IN_EDITOR_HOTKEY = (): string => (detectPlatform() === 'mac' ? 'mod+enter' : 'alt+enter');
const EXCLUDE_ICON = <ExcludeIcon size={14} />;
const STOP_ICON = <StopIcon size={14} />;
const REFRESH_ICON = <RefreshIcon size={14} />;
const CLEAR_ICON = <ClearAllIcon size={14} />;
const COLLAPSE_ALL_ICON = <CollapseAllIcon size={14} />;
const EXPAND_ALL_ICON = <ExpandAllIcon size={14} />;
/** 输入框之间 / 进结果树的焦点移动(VSCode search.action.focusNextInputBox / focusPreviousInputBox:⌘↓ / ⌘↑)。 */
/** 结果树的方向 / 翻页 / 首末键(带 ⌘ / Ctrl / Alt 时不处理)。 */
const TREE_NAV_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
const FOCUS_NEXT_INPUT_HOTKEY = 'mod+down';
const FOCUS_PREVIOUS_INPUT_HOTKEY = 'mod+up';
/** 进度条的出现延迟(VSCode searchView withProgress delay 300):很快完成的搜索不闪。 */
export const SEARCH_PROGRESS_DELAY_MS = 300;
/** 「刷新」换成「取消搜索」的延迟(VSCode searchView slowTimer 2000 → SearchUIState.SlowSearch)。 */
export const SEARCH_SLOW_DELAY_MS = 2000;
/**
 * 无结果提示「打开设置」的设置查询(照抄 VSCode SearchView.onOpenSettings):排除设置 + 各忽略文件设置。本项目目前只有
 * search.useIgnoreFiles,其余 id 无对应设置项、不显示。
 */
const SEARCH_EXCLUDE_SETTINGS_QUERY =
  '@id:files.exclude,search.exclude,search.useParentIgnoreFiles,search.useGlobalIgnoreFiles,search.useIgnoreFiles';
const PRE_STYLE = { whiteSpace: 'pre' } as const;

type Row =
  | {
      readonly kind: 'file';
      readonly key: SearchRowKey;
      readonly file: SearchFileResult;
      readonly collapsed: boolean;
      /** 第几个文件(0 起;读屏「第几项 / 共几项」)。 */
      readonly fileIndex: number;
    }
  | { readonly kind: 'match'; readonly key: SearchRowKey; readonly file: SearchFileResult; readonly index: number };

function buildRows(files: readonly SearchFileResult[], collapsed: ReadonlySet<string>): Row[] {
  const rows: Row[] = [];
  for (const [fileIndex, file] of files.entries()) {
    const isCollapsed = collapsed.has(file.path);
    rows.push({ kind: 'file', key: file.path, file, collapsed: isCollapsed, fileIndex });
    if (isCollapsed) continue;
    for (let i = 0; i < file.matches.length; i += 1) rows.push({ kind: 'match', key: matchRowKey(file.path, i), file, index: i });
  }
  return rows;
}

function splitRel(relPath: string): { name: string; dir: string } {
  const at = relPath.lastIndexOf('/');
  return at < 0 ? { name: relPath, dir: '' } : { name: relPath.slice(at + 1), dir: relPath.slice(0, at) };
}

export function SearchPanel() {
  const t = useT();
  const s = useSearchStore(
    useShallow((st) => ({
      pattern: st.pattern,
      isRegex: st.isRegex,
      matchCase: st.matchCase,
      wholeWord: st.wholeWord,
      include: st.include,
      exclude: st.exclude,
      useExcludesAndIgnoreFiles: st.useExcludesAndIgnoreFiles,
      detailsOpen: st.detailsOpen,
      status: st.status,
      searchRun: st.searchRun,
      files: st.files,
      resultCount: st.resultCount,
      emptyOnCompletion: st.emptyOnCompletion,
      limitHit: st.limitHit,
      filesLimitHit: st.filesLimitHit,
      skippedLarge: st.skippedLarge,
      skippedUnreadable: st.skippedUnreadable,
      error: st.error,
      collapsed: st.collapsed,
      activeKey: st.activeKey,
      revealRequest: st.revealRequest,
      focusRequest: st.focusRequest,
    })),
  );
  const actions = useSearchStore.getState();
  const idPrefix = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const includeRef = useRef<HTMLInputElement>(null);
  const excludeRef = useRef<HTMLInputElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);

  // ⇧⌘F:焦点进查询框并全选(已打开时面板不重挂,靠 focusRequest)。只兑现未处理过的请求 —— 启动恢复出的面板 /
  // 拖进 popout 重挂载不抢焦点。
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || s.focusRequest === useSearchStore.getState().focusHandled) return;
    useSearchStore.setState({ focusHandled: s.focusRequest });
    el.focus();
    el.select();
  }, [s.focusRequest]);

  // 工作区切换后的重搜在 search-store 里订阅 workspace.root(面板没打开时也作废旧结果)。
  const root = useWorkspaceStore((w) => w.root);

  // 结果文件行的 git 装饰(VSCode searchResultsView fileDecorations = search.decorations.colors / badges,默认都开);
  // 与资源管理器 / 编辑器 tab 共用窗口级数据源,无结果或两项都关时不查询。BDD: src/__tests__/editor-search-git-decorations/
  const gitColors = useSettingValue(SEARCH_DECORATIONS_COLORS.id, SEARCH_DECORATIONS_COLORS.default);
  const gitBadges = useSettingValue(SEARCH_DECORATIONS_BADGES.id, SEARCH_DECORATIONS_BADGES.default);
  const gitIndex = useGitStatus(root ?? '', (gitColors || gitBadges) && root !== null && s.files.length > 0, true);

  const rows = useMemo(() => buildRows(s.files, s.collapsed), [s.files, s.collapsed]);
  const activeIndex = s.activeKey === null ? -1 : rows.findIndex((r) => r.key === s.activeKey);
  // 活动行常驻渲染(同资源管理器焦点行,rangeWithPinnedIndex):滚轮把它滚出视口后 aria-activedescendant 仍指向它,Shift+F10 /
  // 菜单键仍按它弹该行菜单(VSCode 列表键盘菜单作用于焦点项,不管是否在视口)。BDD: src/__tests__/list-context-menus/
  const keepActiveRowRange = useCallback((range: Range) => rangeWithPinnedIndex(range, activeIndex), [activeIndex]);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => treeRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    rangeExtractor: keepActiveRowRange,
  });
  // 活动行只在用户导航(revealRequest 递增)与挂载时滚入视图;结果模型变化使其序号移动(实时重算、流式插到前面)不滚动,
  // 用户滚开的位置保持(VSCode 只在键盘导航 / F4 等用户操作时 reveal)
  const revealedRef = useRef<number | null>(null);
  useEffect(() => {
    if (revealedRef.current === s.revealRequest) return;
    revealedRef.current = s.revealRequest;
    if (activeIndex >= 0) virtualizer.scrollToIndex(activeIndex);
  }, [s.revealRequest, activeIndex, virtualizer]);
  const virtualItems = virtualizer.getVirtualItems();
  const rowId = (i: number) => `${idPrefix}-row-${i}`;
  const activeRendered = activeIndex >= 0 && isVirtualIndexRendered(virtualItems, activeIndex);

  // 与 search-store 发起搜索时同一校验(同一正则源与 flags,含 `u`:`\p{…}` 合法、`u` 下的非法写法同样标红)
  const regexError = s.isRegex && s.pattern ? regexSyntaxError(searchRegExpSource(s), searchRegExpFlags(s.matchCase)) : null;
  // 未打开文件夹(VSCode SearchView.showSearchWithoutFolderMessage:空工作台下一直显示「尚未打开文件夹」+「打开文件夹」,不等用户
  // 先搜一次);非法正则照常提示。
  const noFolder = root === null && s.status !== 'invalid';
  const openFolderLabel = t('panels.explorer.empty.open_folder');
  const statusText = noFolder ? t('quick_open.no_workspace') : searchStatusText(s, t);
  const statusAction = noFolder ? null : searchStatusAction(s);
  const searching = s.status === 'searching';
  // 每次新搜索都先回「刷新」、从新搜索起重新计时(VSCode doSearch:state = Searching + 新 slowTimer)。进度条不按搜索重置:
  // VSCode 已显示的进度条在新搜索时保持(ProgressBar.show(delay) 不先隐藏)。
  const slowSearch = useDelayedActive(searching, SEARCH_SLOW_DELAY_MS, s.searchRun);
  // 读屏:状态行不是 live region(流式期间的中间计数不播);状态进入结束态(完成 / 取消 / 失败)或非法正则 / 无文件夹时经常驻
  // 播报区播一次当时的状态行文案(VSCode onSearchComplete 的 aria.status;正则无效 InputBox 错误消息 aria.alert)。之后结果被移除
  // 等计数变化不播,挂载时不播。
  const announcedStatusRef = useRef(s.status);
  useEffect(() => {
    const prev = announcedStatusRef.current;
    announcedStatusRef.current = s.status;
    if (prev === s.status || s.status === 'idle' || s.status === 'searching' || statusText === '') return;
    const politeness = s.status === 'invalid' || s.status === 'error' ? 'assertive' : 'polite';
    announce(statusText, { politeness, doc: treeRef.current?.ownerDocument });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.status]);
  // 被点的「取消搜索」/ 行内链接随状态卸载,焦点交回查询框而不是掉到 body。VSCode:cancelSearch(focus = true) →
  // searchWidget.focus()(全选);「重新搜索」/「在所有文件中重新搜索」triggerQueryChange({ preserveFocus: false }) →
  // searchWidget.focus(false)(不全选)。
  const focusQueryInput = (select: boolean) => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    if (select) el.select();
  };
  const cancelSearch = () => {
    actions.cancelSearch();
    focusQueryInput(true);
  };
  const runStatusAction = () => {
    if (statusAction === 'open-settings') openSettingsWithQuery(SEARCH_EXCLUDE_SETTINGS_QUERY);
    else if (statusAction === 'search-all') {
      actions.searchInAllFiles();
      focusQueryInput(false);
    } else if (statusAction === 'search-again') {
      actions.searchNow();
      focusQueryInput(false);
    }
  };

  // 打开匹配(VSCode ResourceNavigator / 列表命令):单击 / Space(list.toggleExpand → selectElement(retainCurrentFocus))以预览
  // 方式、焦点留在结果树;双击的第二下 / Enter(list.select)常驻并聚焦编辑器;⌘ / ⌃ / ⌥ 单击(sideBySide)同样方式打开到侧边。
  // 文件行:切换折叠。BDD: src/__tests__/workspace-search/、src/__tests__/editor-preview-tab/
  const activate = (row: Row, how: { readonly keepFocus?: boolean; readonly side?: boolean } = {}) => {
    if (row.kind === 'file') {
      actions.toggleCollapsed(row.file.path);
      return;
    }
    const opts = { preview: how.keepFocus === true, preserveFocus: how.keepFocus === true };
    void (how.side === true ? openSearchMatchToSide(row.file, row.index, opts) : openSearchMatch(row.file, row.index, opts));
  };

  const onTreeKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Esc 取消在途搜索(VSCode search.action.cancel:焦点在结果列表时 Escape;同样经 cancelSearch() 把焦点交回查询框)
    if (e.key === 'Escape' && searching) {
      e.preventDefault();
      e.stopPropagation();
      cancelSearch();
      return;
    }
    if (rows.length === 0) return;
    // 带 ⌘ / Ctrl / Alt 的方向 / 翻页 / 首末键不归结果树(VSCode 列表键位要求修饰键完全匹配):不处理也不 preventDefault,交给全局绑定
    //(mac ⌥⌘← / ⌥⌘→ 上 / 下一个编辑器)
    if ((e.metaKey || e.ctrlKey || e.altKey) && TREE_NAV_KEYS.has(e.key)) return;
    // 无活动行(指针获焦不设默认行):↑ / ↓ / Home / End / 翻页从第一行起算(VSCode list.focusNext / focusPrevious 无焦点项时聚焦
    // 第一项);→ / ← / Enter / Space 消费按键但不作用于任何行(list.expand / collapse / select / toggleExpand 无焦点项时不做事)
    const cur = activeIndex < 0 ? 0 : activeIndex;
    const row = activeIndex < 0 ? undefined : rows[activeIndex];
    const go = (i: number) => {
      e.preventDefault();
      actions.setActiveKey(rows[Math.max(0, Math.min(rows.length - 1, i))]!.key);
    };
    switch (e.key) {
      case 'ArrowDown':
        return go(activeIndex < 0 ? 0 : cur + 1);
      case 'ArrowUp':
        return go(cur - 1);
      case 'Home':
        return go(0);
      case 'End':
        return go(rows.length - 1);
      // VSCode list.focusPageDown / focusPageUp:先到可视区末 / 首行,再按可视行数翻页(list-page-nav)
      case 'PageDown':
      case 'PageUp': {
        const el = treeRef.current;
        if (!el) return;
        const dir = e.key === 'PageDown' ? 1 : -1;
        return go(pageNavTarget(dir, activeIndex, rows.length, measurePageNavGeometry(el, el.firstElementChild as HTMLElement | null, ROW_HEIGHT)));
      }
      case 'ArrowRight':
        if (row?.kind === 'match') return;
        e.preventDefault();
        if (!row) return;
        if (row.collapsed) actions.toggleCollapsed(row.file.path, false);
        else go(cur + 1);
        return;
      case 'ArrowLeft':
        e.preventDefault();
        if (!row) return;
        if (row.kind === 'match') actions.setActiveKey(row.file.path);
        else actions.toggleCollapsed(row.file.path, true);
        return;
      // 移除活动行(VSCode search.action.remove:Delete,mac ⌘⌫;与右键「移除」同一动作)
      case 'Delete':
      case 'Backspace': {
        const mac = detectPlatform() === 'mac';
        const hit = mac
          ? e.key === 'Backspace' && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
          : e.key === 'Delete' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
        if (!hit) return;
        e.preventDefault();
        if (row) dismissSearchResult(row.key);
        return;
      }
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (!row) return;
        actions.setActiveKey(row.key);
        // 在侧边打开(VSCode search.action.openResultToSide:mac ⌃Enter、其它 Ctrl+Enter;只对匹配行)
        if (row.kind === 'match' && matchesHotkey(OPEN_TO_SIDE_HOTKEY, e.nativeEvent)) void openSearchMatchToSide(row.file, row.index);
        else activate(row, { keepFocus: e.key === ' ' });
        return;
    }
  };

  // 右键菜单(VSCode MenuId.SearchContext,同组同序):移除 / 排除 · 包含此文件类型(文件行)─ 复制 / 复制路径(文件行)/
  // 全部复制。右键的行成为活动行(VSCode 同);空白处只有「全部复制」;无结果不弹。
  // 跳过:替换类(本视图无替换)、文件夹行项(结果不按文件夹分组)、在资源管理器视图中显示(资源管理器无外部定位入口)。
  const menuRowRef = useRef<Row | null>(null);
  // 菜单打开时的搜索轮次:菜单开着时新一轮搜索换掉了结果 →「移除」不动新结果(VSCode RemoveAction 按旧元素,新查询建了新的 FileMatch)
  const menuRunRef = useRef(0);
  const onTreeContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-row-index]');
    const row = el ? (rows[Number(el.dataset['rowIndex'])] ?? null) : null;
    menuRowRef.current = row;
    menuRunRef.current = useSearchStore.getState().searchRun;
    if (row) actions.setActiveKey(row.key);
    else if (rows.length === 0) e.preventDefault(); // 阻止 Radix 打开空菜单
  };
  const menuEntries = (): TabMenuEntry[] => {
    const row = menuRowRef.current;
    const copyFailed = t('panels.terminal.ctx.copy_failed');
    const copy = (text: string) => () => void copyToClipboardOrNotify(text, copyFailed);
    const eol = searchLineDelimiter();
    const copyAll: TabMenuEntry = {
      label: t('panels.search.ctx.copy_all'),
      onSelect: () => void copyToClipboardOrNotify(searchAllText(useSearchStore.getState().files, eol), copyFailed),
    };
    if (!row) return [copyAll];
    const entries: TabMenuEntry[] = [
      {
        label: t('panels.search.ctx.dismiss'),
        onSelect: () =>
          dismissSearchResult(row.key, row.kind === 'match' ? row.file.matches[row.index] : undefined, menuRunRef.current),
      },
    ];
    if (row.kind === 'file') {
      entries.push(
        { label: t('panels.search.ctx.exclude_file_type'), onSelect: () => addFileTypeToSearch(row.file, 'exclude') },
        { label: t('panels.search.ctx.include_file_type'), onSelect: () => addFileTypeToSearch(row.file, 'include') },
      );
    }
    entries.push('separator', {
      label: t('panels.search.ctx.copy'),
      onSelect: copy(row.kind === 'file' ? searchFileText(row.file, eol) : searchMatchText(row.file.matches[row.index]!)),
    });
    if (row.kind === 'file') {
      entries.push({ label: t('panels.explorer.ctx.copy_path'), onSelect: copy(searchFileCopyPath(row.file)) });
    }
    entries.push(copyAll);
    return entries;
  };

  // 结果树上按下指针(左键 / 右键):随后的获焦来自指针(获焦是 mousedown 的默认动作,同一任务内),本任务结束后复位
  const pointerDownRef = useRef(false);
  const onTreeMouseDown = () => {
    pointerDownRef.current = true;
    setTimeout(() => {
      pointerDownRef.current = false;
    }, 0);
  };

  // 焦点进结果树(VSCode selectTreeIfNotSelected:没有活动行时选中第一行);无结果不动
  const focusTree = () => {
    if (rows.length === 0) return;
    if (activeIndex < 0) actions.setActiveKey(rows[0]!.key);
    treeRef.current?.focus();
  };
  const focusInput = (el: HTMLInputElement | null) => {
    el?.focus();
    el?.select();
  };
  // 三个输入框共用的键:Enter 搜索(VSCode 回车立即记入历史)、↑ / ↓ 翻各自的历史(VSCode HistoryInputBox)、⌘↓ / ⌘↑ 在
  // 查询 →(详情展开时)包含 → 排除 → 结果树之间移动(VSCode focusNextInputBox / focusPreviousInputBox)
  const onInputKeyDown = (field: SearchHistoryField, value: string, setValue: (v: string) => void) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(e.nativeEvent)) return;
    const native = e.nativeEvent;
    if (matchesHotkey(FOCUS_NEXT_INPUT_HOTKEY, native) || matchesHotkey(FOCUS_PREVIOUS_INPUT_HOTKEY, native)) {
      e.preventDefault();
      const next = matchesHotkey(FOCUS_NEXT_INPUT_HOTKEY, native);
      if (field === 'pattern') {
        if (!next) return;
        if (s.detailsOpen) focusInput(includeRef.current);
        else focusTree();
      } else if (field === 'include') {
        focusInput(next ? excludeRef.current : inputRef.current);
      } else if (next) {
        focusTree();
      } else {
        focusInput(includeRef.current);
      }
      return;
    }
    if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault();
      actions.recordHistory(field, value);
      actions.searchNow();
      return;
    }
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const up = e.key === 'ArrowUp';
    const term = actions.withHistory(field, (h) => (up ? h.previous(value) : h.next()));
    if (term === undefined) return;
    setValue(term);
    announceHistoryValue(term, e.currentTarget.ownerDocument);
  };
  const onQueryKeyDown = onInputKeyDown('pattern', s.pattern, actions.setPattern);
  const onIncludeKeyDown = onInputKeyDown('include', s.include, actions.setInclude);
  const onExcludeKeyDown = onInputKeyDown('exclude', s.exclude, actions.setExclude);
  const onInputChange = (field: SearchHistoryField, setValue: (v: string) => void) => (v: string) => {
    searchHistory[field].resetCursor();
    setValue(v);
  };

  // 视图标题栏操作(VSCode searchActionsTopBar,同序):刷新(搜索进行中换成「取消搜索」)/ 清除搜索结果 / 全部折叠 ↔ 全部展开。
  const hasResults = s.files.length > 0;
  const allCollapsed = hasResults && s.files.every((f) => s.collapsed.has(f.path));
  const canClear = hasResults || s.pattern !== '' || s.include !== '' || s.exclude !== '';
  const refreshLabel = t('commands.search.refresh.title');
  const clearLabel = t('commands.search.clear_results.title');
  const collapseLabel = t(allCollapsed ? 'commands.search.expand_all.title' : 'commands.search.collapse_all.title');
  const refresh = () => {
    actions.searchNow();
    focusQueryInput(false);
  };
  const clearResults = () => {
    actions.clearResults();
    // 按钮随之禁用,焦点交回查询框而不是掉到 body
    focusQueryInput(false);
  };

  // 三处查找共用的选项名称 / 切换键(src/lib/find-options):⌥⌘C / ⌥⌘W / ⌥⌘R(Windows / Linux Alt+C / W / R),焦点在本视图内即生效。
  // 结果行右键菜单 portal 出去,但 React 事件沿组件树冒泡到这里:菜单开着时按键只归菜单(VSCode 同,见 hotkey-menu-suppression)。
  const onViewKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (isImeComposing(e.nativeEvent) || isInsideMenu(e.target)) return;
    const option = matchFindOptionHotkey(e.nativeEvent);
    if (!option) return;
    e.preventDefault();
    // 截住冒泡:同键的全局命令(编辑器之外 ⌥⌘C = 复制路径)不再执行(VSCode 查找框里归切换选项)
    e.stopPropagation();
    actions.toggleOption(STORE_OPTION[option]);
  };
  // ⌘Enter / Alt+Enter:有结果时在编辑器中打开(先于查询框 / 结果树自己的 Enter 处理)
  const onViewKeyDownCapture = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' || isImeComposing(e.nativeEvent) || s.resultCount === 0 || isInsideMenu(e.target)) return;
    if (!matchesHotkey(OPEN_IN_EDITOR_HOTKEY(), e.nativeEvent)) return;
    e.preventDefault();
    e.stopPropagation();
    openSearchResultsInEditor(useSearchStore.getState());
  };
  const openInEditorTitle = `${t('panels.search.open_in_editor_tooltip')} (${formatHotkey(OPEN_IN_EDITOR_HOTKEY(), detectPlatform())})`;

  return (
    <div
      className="relative flex h-full w-full min-w-0 flex-col bg-canvas text-fg"
      data-testid="search-panel"
      onKeyDown={onViewKeyDown}
      onKeyDownCapture={onViewKeyDownCapture}
    >
      <ProgressBar
        active={searching}
        delayMs={SEARCH_PROGRESS_DELAY_MS}
        aria-label={t('panels.search.searching')}
        className="absolute inset-x-0 top-0 z-10"
      />
      <div className="flex flex-col gap-1.5 border-b border-line p-2">
        {/* 窄宽(侧栏最窄 170)时选项按钮换到下一行靠右,一行仍放不下时按钮组自身再换行(靠右),不被面板右边界裁掉 */}
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <Input
            ref={inputRef}
            size="sm"
            value={s.pattern}
            maxLength={MAX_SEARCH_QUERY_LEN}
            onChange={(e) => onInputChange('pattern', actions.setPattern)(e.target.value)}
            onKeyDown={onQueryKeyDown}
            placeholder={t('panels.search.query_label')}
            aria-label={t('panels.search.query_label')}
            aria-invalid={regexError ? true : undefined}
            title={regexError ?? undefined}
            className="min-w-24 flex-1"
          />
          <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1">
            {/* 选项 toggle 组与终端 / Markdown 查找条共用(Aa / ab / .*) */}
            <FindOptionToggles
              values={{ caseSensitive: s.matchCase, wholeWord: s.wholeWord, regex: s.isRegex }}
              onToggle={(option) => actions.toggleOption(STORE_OPTION[option])}
            />
            {/* VSCode 搜索进行中把标题栏「刷新」换成「取消搜索」;本视图无标题栏,操作放在选项按钮旁;同 VSCode slowTimer 满 2s 才换(进度条 300ms) */}
            {slowSearch ? (
              <IconButton
                size="xs"
                aria-label={t('panels.search.cancel')}
                title={t('panels.search.cancel')}
                onClick={cancelSearch}
                className="shrink-0"
              >
                {STOP_ICON}
              </IconButton>
            ) : (
              <IconButton
                size="xs"
                aria-label={refreshLabel}
                title={refreshLabel}
                disabled={s.pattern === ''}
                onClick={refresh}
                className="shrink-0"
              >
                {REFRESH_ICON}
              </IconButton>
            )}
            <IconButton size="xs" aria-label={clearLabel} title={clearLabel} disabled={!canClear} onClick={clearResults} className="shrink-0">
              {CLEAR_ICON}
            </IconButton>
            <IconButton
              size="xs"
              aria-label={collapseLabel}
              title={collapseLabel}
              disabled={!hasResults}
              onClick={allCollapsed ? actions.expandAll : actions.collapseAll}
              className="shrink-0"
            >
              {allCollapsed ? EXPAND_ALL_ICON : COLLAPSE_ALL_ICON}
            </IconButton>
            <IconButton
              size="xs"
              aria-label={t('panels.search.toggle_details')}
              title={t('panels.search.toggle_details')}
              aria-expanded={s.detailsOpen}
              onClick={actions.toggleDetails}
              className="shrink-0"
            >
              {DETAILS_ICON}
            </IconButton>
            {/* VSCode 搜索视图标题栏「打开新的搜索编辑器」(search.action.openNewEditorFromView):带上视图的选项,查询取编辑器选区 */}
            <IconButton
              size="xs"
              aria-label={t('panels.search.new_search_editor')}
              title={t('panels.search.new_search_editor')}
              onClick={(e) => {
                // 选区按按钮所在窗口的焦点取(popout 子窗里的搜索视图不读主窗)
                const seed = editorSelectionSeed(e.currentTarget.ownerDocument);
                openNewSearchEditor({ ...searchViewOptions(useSearchStore.getState()), ...(seed === undefined ? {} : { query: seed }) });
              }}
              className="shrink-0"
            >
              {NEW_SEARCH_EDITOR_ICON}
            </IconButton>
          </div>
        </div>
        {s.detailsOpen && (
          <>
            <Input
              ref={includeRef}
              size="sm"
              value={s.include}
              onChange={(e) => onInputChange('include', actions.setInclude)(e.target.value)}
              onKeyDown={onIncludeKeyDown}
              placeholder={t('panels.search.include_placeholder')}
              aria-label={t('panels.search.include_label')}
              title={t('panels.search.include_placeholder')}
            />
            {/* VSCode 排除框内的「使用排除设置与忽略文件」开关(默认开;关 → 本次搜索不用默认排除表与 .gitignore / .ignore) */}
            <div className="flex min-w-0 items-center gap-1">
              <Input
                ref={excludeRef}
                size="sm"
                value={s.exclude}
                onChange={(e) => onInputChange('exclude', actions.setExclude)(e.target.value)}
                onKeyDown={onExcludeKeyDown}
                placeholder={t('panels.search.exclude_placeholder')}
                aria-label={t('panels.search.exclude_label')}
                title={t('panels.search.exclude_placeholder')}
                className="min-w-0 flex-1"
              />
              <IconButton
                size="xs"
                aria-label={t('panels.search.use_excludes_and_ignore_files')}
                title={t('panels.search.use_excludes_and_ignore_files')}
                aria-pressed={s.useExcludesAndIgnoreFiles}
                onClick={actions.toggleUseExcludesAndIgnoreFiles}
                className="shrink-0"
              >
                {EXCLUDE_ICON}
              </IconButton>
            </div>
          </>
        )}
        <div
          title={regexError ?? undefined}
          className={`min-h-4 break-words text-xs ${s.status === 'invalid' || s.status === 'error' ? 'text-error' : 'text-fg-dim'}`}
        >
          <span data-search-status="">{statusText}</span>
          {statusAction !== null && (
            <>
              {' '}
              {/* native:状态行内的行内文字链接(VSCode SearchLinkButton),design Button 的内边距 / 底色不适用;复用语义 token。 */}
              <button
                type="button"
                className="cursor-pointer rounded-sm text-accent underline-offset-2 hover:underline"
                onClick={runStatusAction}
              >
                {t(STATUS_ACTION_LABEL_KEY[statusAction])}
              </button>
            </>
          )}
          {s.resultCount > 0 && s.status !== 'searching' && (
            <>
              {' - '}
              {/* native:行内文字链接(VSCode「在编辑器中打开」SearchLinkButton),同上 */}
              <button
                type="button"
                title={openInEditorTitle}
                className="cursor-pointer rounded-sm text-accent underline-offset-2 hover:underline"
                onClick={() => openSearchResultsInEditor(useSearchStore.getState())}
              >
                {t('panels.search.open_in_editor')}
              </button>
            </>
          )}
        </div>
        {noFolder && (
          <Button
            variant="outlined"
            size="sm"
            className="self-start"
            data-open-folder
            onClick={() => void runRegisteredCommand(coApp.commands, OPEN_FOLDER_COMMAND.id, openFolderLabel)}
          >
            {openFolderLabel}
          </Button>
        )}
      </div>
      {/* Shift+F10 / 菜单键:焦点在树容器上,菜单定位到活动行 */}
      <TabContextMenu
        entries={menuEntries}
        keyboardAnchor={() => treeRef.current?.querySelector<HTMLElement>(`[data-row-index="${activeIndex}"]`) ?? null}
      >
        <div
          ref={treeRef}
          role="tree"
          aria-label={t('panels.search.results_label')}
          data-selection-tree=""
          tabIndex={rows.length > 0 ? 0 : -1}
          aria-busy={searching || undefined}
          aria-activedescendant={activeRendered ? rowId(activeIndex) : undefined}
          onKeyDown={onTreeKeyDown}
          onContextMenu={onTreeContextMenu}
          onMouseDown={onTreeMouseDown}
          onFocus={() => {
            // 指针按下引起的获焦不设默认行:否则滚到第一行,mouseup / click 落到别处(由点到的行设活动行)
            if (pointerDownRef.current) return;
            if (activeIndex < 0 && rows.length > 0) actions.setActiveKey(rows[0]!.key);
          }}
          className="relative min-h-0 flex-1 overflow-auto outline-none focus-visible:outline-solid focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-focus-ring"
        >
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualItems.map((item) => {
              const row = rows[item.index]!;
              const selected = item.index === activeIndex;
              const style = { position: 'absolute' as const, top: 0, left: 0, right: 0, height: ROW_HEIGHT, transform: `translateY(${item.start}px)` };
              if (row.kind === 'file') {
                // 无标题编辑器:tab 显示名、无目录(VSCode 资源标签 = 名称);根外文件:文件名 + 绝对目录(VSCode 工作区外的路径标签为完整路径)
                const untitled = isUntitledPath(row.file.path);
                const fileLabel = untitled ? editorTabTitle(row.file.path) : row.file.relPath;
                const { name: rawName, dir: rawDir } = untitled ? { name: fileLabel, dir: '' } : splitRel(row.file.relPath);
                // 文件名 / 目录里的双向控制 / 零宽字符可见化(只改显示)
                const name = revealInvisibleChars(rawName);
                const dir = revealInvisibleChars(rawDir);
                const count = row.file.matches.length;
                // 名称着色 + 字母(在匹配数左侧,与名称同色、aria-hidden);悬浮提示追加状态,可访问名称不加(VSCode fileMatchAriaLabel)
                const git = fileGitDecoration(gitIndex, root, row.file.path);
                const gitClass = git !== null && gitColors ? GIT_KIND_TEXT_CLASS[git.kind] : '';
                const gitLetter = git !== null && gitBadges ? git.letter : '';
                const gitLabel = git !== null && git.kind !== 'ignored' ? t(GIT_KIND_LABEL_KEY[git.kind]) : null;
                return (
                  <div
                    key={row.key}
                    id={rowId(item.index)}
                    data-row-index={item.index}
                    role="treeitem"
                    aria-level={1}
                    // 虚拟树只挂载可视窗口内的行 → 显式给同级总数与序号(VSCode AbstractTree:aria-setsize = 父节点
                    // visibleChildrenCount,aria-posinset = visibleChildIndex + 1;文件行的同级 = 全部结果文件)
                    aria-setsize={s.files.length}
                    aria-posinset={row.fileIndex + 1}
                    aria-expanded={!row.collapsed}
                    aria-selected={selected}
                    aria-label={t('panels.search.file_aria', { path: fileLabel, results: translateCount('panels.search.result_count', count) })}
                    title={gitLabel === null ? fileLabel : `${fileLabel} · ${gitLabel}`}
                    style={style}
                    className={`${treeRowClassName(selected)} min-w-0 pl-1`}
                    onClick={() => {
                      actions.setActiveKey(row.key);
                      activate(row);
                    }}
                  >
                    <span className={`shrink-0 text-fg-muted ${row.collapsed ? '-rotate-90' : ''}`} aria-hidden="true">
                      {CHEVRON_ICON}
                    </span>
                    {/* 超长时目录先收缩(收缩权重远大于文件名)、再截断文件名;徽标 shrink-0 始终可见(VSCode 搜索结果文件行同) */}
                    <span
                      className={`min-w-0 ${FILE_NAME_TEXT_CLASS} font-medium ${gitClass || 'text-fg'}`}
                      data-git-title={gitClass ? git!.kind : undefined}
                    >
                      {name}
                    </span>
                    {dir && <span className={`min-w-0 shrink-[1000] ${FILE_NAME_TEXT_CLASS} ${pickerRowSecondaryClassName(selected)}`}>{dir}</span>}
                    {gitLetter !== '' && (
                      <span aria-hidden="true" data-git-letter="" className={`ml-auto shrink-0 font-medium ${GIT_KIND_TEXT_CLASS[git!.kind]}`}>
                        {gitLetter}
                      </span>
                    )}
                    <Badge size="xs" className={`${gitLetter !== '' ? '' : 'ml-auto '}shrink-0`} aria-hidden="true">
                      {row.file.truncated ? `${count}+` : count}
                    </Badge>
                  </div>
                );
              }
              const m = row.file.matches[row.index]!;
              return (
                <div
                  key={row.key}
                  id={rowId(item.index)}
                  data-row-index={item.index}
                  role="treeitem"
                  aria-level={2}
                  // 匹配行的同级 = 所在文件的全部匹配(折叠的文件不渲染其匹配行)
                  aria-setsize={row.file.matches.length}
                  aria-posinset={row.index + 1}
                  aria-selected={selected}
                  aria-label={searchMatchAriaLabel(m)}
                  title={m.preview}
                  style={style}
                  className={`${treeRowClassName(selected)} min-w-0 pl-7`}
                  onClick={(e) => {
                    actions.setActiveKey(row.key);
                    activate(row, { keepFocus: e.detail < 2, side: e.ctrlKey || e.metaKey || e.altKey });
                  }}
                >
                  {/* 预览用 UI 比例字体(VSCode .linematch 不设 font-family,继承工作台字体)。命中前文已按词边界截短
                      (workspace-search previewBefore);行仍放不下时先截后文(收缩权重大)、再从左侧截前文(TruncateStart,
                      省略号在左),命中词始终可见,过长的命中自身在末尾截断。三段都保留空白(white-space: pre):后文 / 命中
                      不用 truncate(它的 nowrap 会合并空格);前文的 Tab 与行尾空白由 TruncateStart 处理(rtl 截断下的双向重排)。 */}
                  <span className="flex min-w-0 whitespace-pre" data-search-preview="">
                    <TruncateStart text={m.preview.slice(0, m.previewStart)} title={m.preview} style={PRE_STYLE} data-preview-before="" />
                    <mark className={`${PICKER_MATCH_CLASS_NAME} max-w-full shrink-0 overflow-hidden text-ellipsis whitespace-pre`}>
                      {m.preview.slice(m.previewStart, m.previewStart + m.previewLength)}
                    </mark>
                    <span className="min-w-0 shrink-[1000] overflow-hidden text-ellipsis whitespace-pre">
                      {m.preview.slice(m.previewStart + m.previewLength)}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </TabContextMenu>
    </div>
  );
}

interface StatusInput {
  readonly status: string;
  /** 缺省 ''(旧调用方 / 测试未传)。 */
  readonly include?: string;
  readonly exclude?: string;
  /** 「使用排除设置与忽略文件」;缺省 true。 */
  readonly useExcludesAndIgnoreFiles?: boolean;
  readonly files: readonly SearchFileResult[];
  readonly resultCount: number;
  /** 搜索结束时没有任何结果(见 search-store);之后被全部移除的只显示 0 计数。 */
  readonly emptyOnCompletion: boolean;
  readonly limitHit: boolean;
  readonly filesLimitHit: boolean;
  readonly skippedLarge: number;
  /** 缺省 0(旧调用方 / 测试未传)。 */
  readonly skippedUnreadable?: number;
  readonly error: { readonly code: string; readonly message: string } | null;
}

type StatusAction = 'open-settings' | 'search-all' | 'search-again';
const STATUS_ACTION_LABEL_KEY = {
  'open-settings': 'panels.search.open_settings',
  'search-all': 'panels.search.search_all_files',
  'search-again': 'panels.search.search_again',
} as const satisfies Record<StatusAction, string>;

/**
 * 无结果时状态行后的行内入口(VSCode SearchView.onSearchComplete):取消时还没有结果 →「重新搜索」;有包含 / 排除条件 →
 * 「在所有文件中重新搜索」;否则在使用排除设置与忽略文件时 →「打开设置」(关掉开关后已不受它们影响,不提示)。
 */
export function searchStatusAction(s: StatusInput): StatusAction | null {
  if (!s.emptyOnCompletion) return null;
  if (s.status === 'cancelled') return 'search-again';
  if (s.status !== 'done') return null;
  if ((s.include ?? '').trim() !== '' || (s.exclude ?? '').trim() !== '') return 'search-all';
  return s.useExcludesAndIgnoreFiles === false ? null : 'open-settings';
}

/** 无结果的主句:有包含 / 排除条件时写明(VSCode noResultsIncludes / noResultsExcludes / noResultsIncludesExcludes)。 */
function noResultsText(s: StatusInput, t: ReturnType<typeof useT>): string {
  const include = (s.include ?? '').trim();
  const exclude = (s.exclude ?? '').trim();
  if (include !== '' && exclude !== '') return t('panels.search.no_results_in_excluding', { include, exclude });
  if (include !== '') return t('panels.search.no_results_in', { include });
  if (exclude !== '') return t('panels.search.no_results_excluding', { exclude });
  return t('panels.search.no_results');
}

/** 状态行文案(VSCode 搜索视图消息):搜索中 / 计数 / 无结果 / 已取消 / 截断 / 文件数上限 / 失败 / 非法正则 / 无工作区。 */
export function searchStatusText(s: StatusInput, t: ReturnType<typeof useT>): string {
  switch (s.status) {
    case 'invalid':
      return t('editor.find.invalid_regex');
    case 'no-workspace':
      return t('quick_open.no_workspace');
    case 'error':
      return t('panels.search.failed', { reason: s.error ? localizeErrorByCode(s.error.code, s.error.message) : '' });
    case 'idle':
      return '';
  }
  if (s.status === 'searching' && s.resultCount === 0) return t('panels.search.searching');
  // 取消时还没有结果(VSCode searchCanceled);有结果 → 计数后注明已取消(结果不完整)。
  // 结束时就没有结果才算「未找到 / 取消前未找到」;结果之后被全部移除 → 0 计数(VSCode updateSearchResultCount)
  if (s.status === 'cancelled' && s.emptyOnCompletion) return t('panels.search.cancelled_no_results');
  const parts = [
    s.status === 'done' && s.emptyOnCompletion
      ? noResultsText(s, t)
      : t('panels.search.summary', {
          results: translateCount('panels.search.result_count', s.resultCount),
          files: translateCount('panels.search.file_count', s.files.length),
        }),
  ];
  if (s.status === 'cancelled') parts.push(t('panels.search.cancelled'));
  if (s.limitHit) parts.push(t('panels.search.limit_hit'));
  // 文件数上限 / 跳过大文件:无结果时同样提示(否则「未找到结果」看不出搜索范围不完整)。
  if (s.filesLimitHit) parts.push(t('panels.search.files_limit_hit', { max: SEARCH_MAX_FILES }));
  if (s.skippedLarge > 0) parts.push(translateCount('panels.search.skipped_large', s.skippedLarge));
  // 读不了的子目录(无权限 / 路径超长):已跳过,其余结果照常给出(VSCode / ripgrep 同);合成一条计数,不逐个刷屏。
  if ((s.skippedUnreadable ?? 0) > 0) {
    parts.push(translateCount('panels.search.skipped_unreadable', s.skippedUnreadable ?? 0));
  }
  // 无结果且受排除设置与忽略文件影响(VSCode noResultsFound「查看设置中配置的排除项并检查 gitignore 文件」),后接「打开设置」
  if (searchStatusAction(s) === 'open-settings') parts.push(t('panels.search.no_results_hint'));
  return parts.join(t('panels.search.message_separator'));
}
