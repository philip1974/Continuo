// 内置「在文件中查找」插件(VSCode Search 视图 workbench.action.findInFiles):注册单例 dock 面板 `search` 与命令
// ⇧⌘F(打开 / 激活面板并聚焦查询框,编辑器单行选区带入)、F4 / ⇧F4(下一个 / 上一个搜索结果)、刷新 / 清除搜索结果 /
// 全部折叠 / 全部展开(VSCode searchActionsTopBar,同 id 与可用条件;视图里的同名按钮调同一 store 动作)。
// 新建的面板放在主窗 dock 网格最左侧的独立组(VSCode 侧栏位置,见 shell/dock/side-panel),已存在只聚焦。BDD: src/__tests__/workspace-search/

import { Plugin } from '@/plugins/Plugin';
import { lazyPanel, preloadableLazy } from '@/lib/lazy-panel';
import { getDockApi, openOrFocusSidePanel } from '@/shell/dock/dock-api-ref';
import { useEditorStore } from '@/stores/editor.store';
import { revealPanelOfTypeWithoutFocus } from '@/shell/dock/dock-panel-actions';
import { SEARCH_PANEL_ID } from '@/shell/dock/side-panel';
import { focusNextSearchResult, useSearchStore } from '@/panels/Search/search-store';
import { findInFilesSeed } from '@/panels/Search/editor-selection-seed';
import { getCommandDocument, getDispatchingDocument } from '@/shell/dock/popout-documents';
import { activeSearchEditorHandle } from '@/panels/SearchEditor/search-editor-open';
import { commandEditorGroupId } from '@/panels/Editor/editor-groups-actions';

const searchPanel = preloadableLazy(() =>
  import('@/panels/Search/SearchPanel').then((m) => ({ default: m.SearchPanel })),
);
/** 启动空闲时预取(main-app):冷启动 ⇧⌘F 后搜索框同步挂载,立刻键入不丢字。BDD: src/__tests__/open-panel-focus/ */
export const preloadSearchPanel = searchPanel.preload;

export const SEARCH_PANEL_TYPE = SEARCH_PANEL_ID;

/**
 * F4 / ⇧F4(VSCode searchActionsNav focusNextSearchResult):活动编辑器是搜索编辑器 → 在它的结果间跳转;否则先显示搜索视图
 *(openSearchView(viewsService),focus 缺省 → 不聚焦视图;被同组其它视图遮住 / 已关掉时也露出来),再选下一个匹配(以预览方式
 * 打开并聚焦编辑器)。没有结果 → 无操作(VSCode precondition HasSearchResults,不打开视图)。搜索视图被拖进活动编辑器组所在的
 * dock 组 → 不切过去(匹配随即在该组的编辑器里打开、又盖住它,只会闪一下;VSCode 搜索视图不会与编辑器同组)。
 * popout 子窗里按键触发(子窗分发,见 POPOUT_HOTKEY_COMMAND_IDS)→ 看该子窗的编辑器组(commandEditorGroupId;全局活动组不一定在该子窗,
 * VSCode 辅助窗口同样作用于本窗口的活动编辑器);不是搜索编辑器 → 无操作(刻意差异:搜索视图在主窗,子窗分发的命令不在主窗画东西;
 * VSCode 会在主窗露出搜索视图)。只认分发的显式上下文(getDispatchingDocument):子窗命令面板、插件调用等不在分发中,即使子窗获焦也照上
 * (同 VSCode,在主窗露出搜索视图)。
 */
function nextResult(delta: 1 | -1): Promise<void> | void {
  const dispatching = getDispatchingDocument();
  const popout = dispatching !== null && dispatching !== document;
  const groupId = popout ? commandEditorGroupId() : useEditorStore.getState().activeGroupId;
  const editor = groupId === undefined ? null : activeSearchEditorHandle(groupId);
  if (editor) return editor.focusNextResult(delta < 0);
  if (popout) return;
  if (useSearchStore.getState().files.length === 0) return;
  const api = getDockApi();
  const view = api?.getPanel(SEARCH_PANEL_TYPE);
  if (view === undefined || view.group !== api?.getPanel(useEditorStore.getState().activeGroupId)?.group) {
    revealPanelOfTypeWithoutFocus(SEARCH_PANEL_TYPE);
  }
  return focusNextSearchResult(delta);
}

export default class SearchPlugin extends Plugin {
  onload(): void {
    this.registerPanel({
      type: SEARCH_PANEL_TYPE,
      title: 'Search',
      titleKey: 'panels.search.title',
      factory: lazyPanel(searchPanel.Component),
    });
    this.addCommand({
      id: 'workbench.action.findInFiles',
      title: 'Find in Files',
      titleKey: 'commands.search.find_in_files.title',
      category: 'Search',
      categoryKey: 'commands.search.category',
      hotkey: 'mod+shift+f',
      fn: () => {
        // 先取选区 / 查找控件的查找词:打开面板会把焦点移到查询框。取触发命令的窗口(popout 子窗的菜单 / 按键 → 该子窗,
        // VSCode 取获焦窗口的活动编辑器),不读主窗残留的焦点与查找框。
        useSearchStore.getState().requestFocus(findInFilesSeed(getCommandDocument()));
        openOrFocusSidePanel(SEARCH_PANEL_TYPE, 'Search', 'panels.search.title');
      },
    });
    this.addCommand({
      id: 'search.action.focusNextSearchResult',
      title: 'Focus Next Search Result',
      titleKey: 'commands.search.next_result.title',
      category: 'Search',
      categoryKey: 'commands.search.category',
      hotkey: 'f4',
      fn: () => nextResult(1),
    });
    this.addCommand({
      id: 'search.action.focusPreviousSearchResult',
      title: 'Focus Previous Search Result',
      titleKey: 'commands.search.previous_result.title',
      category: 'Search',
      categoryKey: 'commands.search.category',
      hotkey: 'shift+f4',
      fn: () => nextResult(-1),
    });
    const st = () => useSearchStore.getState();
    const view = [
      // VSCode precondition:ViewHasSearchPattern
      { id: 'search.action.refreshSearchResults', title: 'Refresh', key: 'refresh', precondition: () => st().pattern !== '', fn: () => st().searchNow() },
      // HasSearchResults || ViewHasSearchPattern || ViewHasFilePattern
      {
        id: 'search.action.clearSearchResults',
        title: 'Clear Search Results',
        key: 'clear_results',
        precondition: () => st().files.length > 0 || st().pattern !== '' || st().include !== '' || st().exclude !== '',
        fn: () => st().clearResults(),
      },
      // HasSearchResults && ViewHasSomeCollapsible(有展开着的文件)
      {
        id: 'search.action.collapseSearchResults',
        title: 'Collapse All',
        key: 'collapse_all',
        precondition: () => st().files.some((f) => !st().collapsed.has(f.path)),
        fn: () => st().collapseAll(),
      },
      // HasSearchResults && !ViewHasSomeCollapsible
      {
        id: 'search.action.expandSearchResults',
        title: 'Expand All',
        key: 'expand_all',
        precondition: () => st().files.length > 0 && st().files.every((f) => st().collapsed.has(f.path)),
        fn: () => st().expandAll(),
      },
    ] as const;
    for (const c of view) {
      this.addCommand({
        id: c.id,
        title: c.title,
        titleKey: `commands.search.${c.key}.title`,
        category: 'Search',
        categoryKey: 'commands.search.category',
        precondition: c.precondition,
        fn: c.fn,
      });
    }
  }
}
