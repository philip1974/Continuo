// 内置「在文件中查找」插件(VSCode Search 视图 workbench.action.findInFiles):注册单例 dock 面板 `search` 与命令
// ⇧⌘F(打开 / 激活面板并聚焦查询框,编辑器单行选区带入)、F4 / ⇧F4(下一个 / 上一个搜索结果)、刷新 / 清除搜索结果 /
// 全部折叠 / 全部展开(VSCode searchActionsTopBar,同 id 与可用条件;视图里的同名按钮调同一 store 动作)。
// 新建的面板放在主窗 dock 网格最左侧的独立组(VSCode 侧栏位置,见 shell/dock/side-panel),已存在只聚焦。BDD: src/__tests__/workspace-search/

import { Plugin } from '@/plugins/Plugin';
import { lazyPanel, preloadableLazy } from '@/lib/lazy-panel';
import { getDockApi, openOrFocusPanel } from '@/shell/dock/dock-api-ref';
import { SEARCH_PANEL_ID, SIDE_PANEL_POSITION } from '@/shell/dock/side-panel';
import { sidePanelInitialWidth } from '@/shell/dock/side-panel-width';
import { focusNextSearchResult, useSearchStore } from '@/panels/Search/search-store';
import { findInFilesSeed } from '@/panels/Search/editor-selection-seed';
import { getCommandDocument } from '@/shell/dock/popout-documents';
import { activeSearchEditorHandle } from '@/panels/SearchEditor/search-editor-open';

const searchPanel = preloadableLazy(() =>
  import('@/panels/Search/SearchPanel').then((m) => ({ default: m.SearchPanel })),
);
/** 启动空闲时预取(main-app):冷启动 ⇧⌘F 后搜索框同步挂载,立刻键入不丢字。BDD: src/__tests__/open-panel-focus/ */
export const preloadSearchPanel = searchPanel.preload;

export const SEARCH_PANEL_TYPE = SEARCH_PANEL_ID;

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
        openOrFocusPanel(
          SEARCH_PANEL_TYPE,
          SEARCH_PANEL_TYPE,
          'Search',
          'panels.search.title',
          SIDE_PANEL_POSITION,
          sidePanelInitialWidth(getDockApi()),
        );
      },
    });
    this.addCommand({
      id: 'search.action.focusNextSearchResult',
      title: 'Focus Next Search Result',
      titleKey: 'commands.search.next_result.title',
      category: 'Search',
      categoryKey: 'commands.search.category',
      hotkey: 'f4',
      // 活动编辑器是搜索编辑器 → 在它的结果间跳转(VSCode focusNextSearchResult),否则搜索视图
      fn: () => {
        const editor = activeSearchEditorHandle();
        return editor ? editor.focusNextResult(false) : focusNextSearchResult(1);
      },
    });
    this.addCommand({
      id: 'search.action.focusPreviousSearchResult',
      title: 'Focus Previous Search Result',
      titleKey: 'commands.search.previous_result.title',
      category: 'Search',
      categoryKey: 'commands.search.category',
      hotkey: 'shift+f4',
      fn: () => {
        const editor = activeSearchEditorHandle();
        return editor ? editor.focusNextResult(true) : focusNextSearchResult(-1);
      },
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
