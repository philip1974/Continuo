// 内置「搜索编辑器」插件(VSCode searchEditor.contribution):命令「搜索编辑器: 新建搜索编辑器」(search.action.openNewEditor,
// 编辑器单行选区带入查询)与「搜索编辑器: 在编辑器中打开结果」(search.action.openInEditor,按搜索视图的查询与选项;
// 搜索视图里 ⌘Enter / Alt+Enter 同,见 SearchPanel)。视图在 panels/SearchEditor。BDD: src/__tests__/search-editor/

import { Plugin } from '@/plugins/Plugin';
import { editorSelectionSeed } from '@/panels/Search/editor-selection-seed';
import { useSearchStore } from '@/panels/Search/search-store';
import { openNewSearchEditor, openSearchResultsInEditor } from '@/panels/SearchEditor/search-editor-open';

export const OPEN_NEW_SEARCH_EDITOR_COMMAND_ID = 'search.action.openNewEditor';
export const OPEN_SEARCH_RESULTS_IN_EDITOR_COMMAND_ID = 'search.action.openInEditor';

export default class SearchEditorPlugin extends Plugin {
  onload(): void {
    this.addCommand({
      id: OPEN_NEW_SEARCH_EDITOR_COMMAND_ID,
      title: 'New Search Editor',
      titleKey: 'commands.search_editor.new.title',
      category: 'Search Editor',
      categoryKey: 'commands.search_editor.category',
      fn: () => {
        const seed = editorSelectionSeed();
        openNewSearchEditor(seed === undefined ? {} : { query: seed });
      },
    });
    this.addCommand({
      id: OPEN_SEARCH_RESULTS_IN_EDITOR_COMMAND_ID,
      title: 'Open Results in Editor',
      titleKey: 'commands.search_editor.open_in_editor.title',
      category: 'Search Editor',
      categoryKey: 'commands.search_editor.category',
      fn: () => {
        openSearchResultsInEditor(useSearchStore.getState());
      },
    });
  }
}
