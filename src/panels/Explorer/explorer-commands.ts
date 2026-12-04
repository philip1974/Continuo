// 资源管理器的键盘入口命令(VSCode explorer.newFile / explorer.newFolder / workbench.action.files.openFolder /
// workbench.view.explorer),由 ExplorerTabPlugin 注册。新建复用 FolderTree 的 creating 流程、打开文件夹复用
// selectWorkspaceFolder:命令只发请求,FolderTree 订阅后在自己的状态里兑现。
// 另有标题栏动作的命令(VSCode 同名):折叠 / 刷新(发请求给文件树)、关闭文件夹(同标题栏菜单),无工作区时无操作
//(BDD: src/__tests__/command-discoverability/)。
//
// 默认键取舍:
//   - 新建文件 / 新建文件夹无默认键(同 VSCode:explorer.newFile / newFolder 无默认键;⌘N 在 VSCode 是
//     newUntitledFile,Continuo 没有 untitled 编辑器,不占用)。
//   - 打开文件夹 mod+O(VSCode mac ⌘O = 打开…(文件 / 文件夹),Windows / Linux Ctrl+O = 打开文件、打开文件夹是 Ctrl+K Ctrl+O 和弦;
//     Continuo 以文件夹为中心且键位模型不支持和弦,⌘O / Ctrl+O 保留给打开文件夹)。
//   - 打开文件…(workbench.action.files.openFile,见 open-file-dialog)无默认键(⌘O 已给打开文件夹)。
//   - 显示资源管理器 mod+shift+E(同 VSCode;焦点已在侧栏 → 回编辑器,见 showExplorerOrFocusEditor)。
//   - 打开最近的文件夹 workbench.action.openRecent:mac ⌃R(同 VSCode);Windows / Linux 不设默认键 —— VSCode 是 Ctrl+R,
//     但 Continuo 应用菜单的「重新加载窗口」占用 CmdOrCtrl+R(菜单 accelerator 先于页面)。终端里 ⌃R 照常进 shell
//    (反向搜索历史;VSCode commandsToSkipShell 不含它)。Quick Pick 见 src/plugins/open-recent/。
// BDD: src/__tests__/explorer-commands/

import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { useLayoutUiStore } from '@/stores/layout-ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  FOCUS_SIDEBAR_COMMAND,
  focusLastSidebarView,
  focusWorkbenchPart,
  forgetLastSidebarView,
  WORKBENCH_PART_ATTR,
} from '@/shell/focus-parts';
import { selectWorkspaceFolder } from './hooks/useSelectWorkspaceFolder';
import { requestExplorer } from './explorer-requests';
import { cancelPendingWorkspaceRootSelection } from '@/lib/workspace-root-guard';
import { handOffFocusAfterRootChange } from './open-recent-root';
import { detectPlatform, type Platform } from '@/plugins/command-palette/format-hotkey';
import { useQuickOpenStore } from '@/plugins/quick-open/store';
import { useCommandPaletteStore } from '@/plugins/command-palette/store';
import { useOpenRecentStore } from '@/plugins/open-recent/store';
import { focusMainWindowFromPopout } from '@/shell/dock/main-window-focus';
import { isSameOrInsidePath, pathEquals } from '@/lib/path-cross';
import { OPEN_FILE_COMMAND_ID, openFileFromDialog } from './open-file-dialog';
import { getCommandDocument } from '@/shell/dock/popout-documents';
import { focusActiveEditorGroupPart } from '@/panels/Editor/editor-groups-actions';

export const NEW_FILE_COMMAND_ID = 'explorer.newFile';
export const NEW_FOLDER_COMMAND_ID = 'explorer.newFolder';
export const OPEN_FOLDER_COMMAND = { id: 'workbench.action.files.openFolder', hotkey: 'mod+o' } as const;
export const SHOW_EXPLORER_COMMAND = { id: 'workbench.view.explorer', hotkey: 'mod+shift+e' } as const;
export const OPEN_RECENT_COMMAND_ID = 'workbench.action.openRecent';
/** 在资源管理器视图中显示活动文件(VSCode ShowActiveFileInExplorer,无默认键;命令在 editor-commands 注册)。 */
export const SHOW_ACTIVE_FILE_IN_EXPLORER_COMMAND_ID = 'workbench.files.action.showActiveFileInExplorer';

/** 打开「打开最近的文件夹」Quick Pick(与命令面板 / Quick Open 互斥)。 */
export function openRecentPicker(): void {
  useQuickOpenStore.getState().close();
  useCommandPaletteStore.getState().close();
  useOpenRecentStore.getState().open();
}

/**
 * 显示资源管理器并聚焦(VSCode openViewContainer(id, true) → ViewPaneContainer.focus():优先上次获焦的视图 lastFocusedPane,
 * 隐藏侧栏不清它):上次获焦的是大纲 → 回到它(侧栏刚显示 → 等渲染出来的下一帧);否则有工作区 → 树的焦点行(等文件树加载),
 * 无 → 空态的「打开文件夹」。view = 'explorer'(新建文件 / 文件夹的前置)→ 总落资源管理器视图。
 */
export function showExplorer(view: 'last' | 'explorer' = 'last'): void {
  // 侧栏在主窗:从 popout 子窗触发(菜单 显示 → 资源管理器)→ 激活主窗,焦点随之进文件树
  focusMainWindowFromPopout();
  const wasOpen = useLayoutUiStore.getState().sidebarOpen;
  useLayoutUiStore.getState().setSidebarOpen(true);
  if (view === 'explorer') forgetLastSidebarView();
  const root = useWorkspaceStore.getState().root;
  // 无工作区:等侧栏渲染出来(下一帧)再按 F6 的侧栏规则聚焦(上次获焦的大纲,或第一个控件 =「打开文件夹」)。
  if (!root) {
    requestAnimationFrame(() => focusWorkbenchPart('sidebar'));
    return;
  }
  // 文件树落点的焦点起点记发命令时的(下一帧才发请求时也不把期间用户新给的焦点当起点)
  const origin = document.activeElement;
  const focusLastViewOrTree = (): void => {
    if (!focusLastSidebarView()) requestExplorer({ kind: 'focusTree', root, origin });
  };
  if (wasOpen) focusLastViewOrTree();
  else requestAnimationFrame(focusLastViewOrTree);
}

/**
 * ⇧⌘E(VSCode registerOpenViewContainerAction):侧栏显示且焦点在侧栏里(资源管理器树 / 大纲 —— VSCode 大纲同在资源管理器视图
 * 容器)→ 焦点回活动编辑器组,连按在视图与编辑器间切换;否则显示资源管理器并聚焦。从 popout 子窗触发 → 侧栏没有焦点。
 */
function showExplorerOrFocusEditor(): void {
  const sidebar = document.querySelector(`[${WORKBENCH_PART_ATTR}="sidebar"]`);
  const focused =
    getCommandDocument() === document &&
    useLayoutUiStore.getState().sidebarOpen &&
    sidebar?.contains(document.activeElement) === true;
  if (focused) focusActiveEditorGroupPart();
  else showExplorer();
}

/**
 * 聚焦侧栏(VSCode workbench.action.focusSideBar:侧栏隐藏时先显示,再聚焦其中的视图)。侧栏已显示 → 按 F6 的侧栏落点
 *(上次获焦的视图 —— 大纲 —— 或文件树当前项 / 第一个控件);隐藏 / 还没有可聚焦的内容 → 同「显示资源管理器」(显示后同样先回上次
 * 获焦的视图,否则等文件树就绪再聚焦)。
 */
export function focusSideBar(): void {
  if (useLayoutUiStore.getState().sidebarOpen) {
    focusMainWindowFromPopout();
    if (focusWorkbenchPart('sidebar')) return;
  }
  showExplorer();
}

/**
 * 在资源管理器视图中显示 path(VSCode revealInExplorer):只认工作区内的路径(工作区外 / 根本身 → 无操作);显示侧栏,
 * 文件树逐级展开父目录、选中并聚焦该行(文件树未挂载时请求挂起到挂载后)。
 */
export function revealInExplorerView(path: string): void {
  const root = useWorkspaceStore.getState().root;
  if (!root || pathEquals(root, path) || !isSameOrInsidePath(root, path)) return;
  focusMainWindowFromPopout();
  useLayoutUiStore.getState().setSidebarOpen(true);
  requestExplorer({ kind: 'reveal', path });
}

/**
 * ⌘B 切换侧栏(VSCode workbench.action.toggleSidebarVisibility)。隐藏的侧栏里有焦点(如资源管理器树)→ 焦点交给活动
 * dock 面板(同 F6 的 dock 落点规则;VSCode:隐藏含焦点的侧栏后活动编辑器获焦),否则侧栏隐藏后焦点落 body、键入丢失。
 * 焦点不在侧栏里、或是显示侧栏 → 不动焦点(VSCode 显示侧栏也不抢焦点)。
 */
export function toggleSidebarVisibility(doc: Document = document): void {
  const { sidebarOpen, toggleSidebar } = useLayoutUiStore.getState();
  const sidebar = doc.querySelector(`[${WORKBENCH_PART_ATTR}="sidebar"]`);
  const focusInSidebar = sidebarOpen && sidebar !== null && sidebar.contains(doc.activeElement);
  toggleSidebar();
  if (focusInSidebar) focusWorkbenchPart('dock', doc);
}

/**
 * 关闭文件夹(标题栏菜单与命令共用):回到未打开工作区。文件树(含菜单 / 命令面板的焦点还原目标)随之卸载 → 下一帧焦点已丢失或
 * 在侧栏里(命令面板还原到已卸载树行的祖先时会落到调宽拖拽条)才交给侧栏空态(「打开文件夹」),不落 body;焦点在别处(编辑器
 * 等)不抢 —— 同切换 root 的 handOffFocusAfterRootChange。
 */
export function closeWorkspaceFolder(): void {
  // race(R28):关闭文件夹是同步 root 变更,须先作废所有在途异步 root 选择,否则
  // 迟到的 open/drop/recent resolve 仍会 setRoot(oldPath) 撤销关闭、持久化写错 root。
  cancelPendingWorkspaceRootSelection();
  useWorkspaceStore.getState().setRoot(null);
  handOffFocusAfterRootChange();
}

/** 有工作区才把折叠 / 刷新请求发给文件树。 */
function requestTreeAction(kind: 'collapseAll' | 'refresh'): void {
  if (useWorkspaceStore.getState().root) requestExplorer({ kind });
}

/** 撤销 / 重做文件操作:先显示侧栏(结果在树里可见;文件树未挂载时请求挂起到挂载后执行)。 */
function requestFileUndo(kind: 'undo' | 'redo'): void {
  if (!useWorkspaceStore.getState().root) return;
  useLayoutUiStore.getState().setSidebarOpen(true);
  requestExplorer({ kind });
}

function createInExplorer(type: 'file' | 'dir'): void {
  if (!useWorkspaceStore.getState().root) {
    showExplorer('explorer');
    return;
  }
  useLayoutUiStore.getState().setSidebarOpen(true);
  requestExplorer({ kind: 'create', type });
}

export function explorerCommandSpecs(platform: Platform = detectPlatform()): CommandSpec[] {
  return [
    {
      id: NEW_FILE_COMMAND_ID,
      title: 'New File…',
      titleKey: 'commands.explorer.new_file.title',
      category: 'Explorer',
      categoryKey: 'commands.explorer.category',
      fn: () => createInExplorer('file'),
    },
    {
      id: NEW_FOLDER_COMMAND_ID,
      title: 'New Folder…',
      titleKey: 'commands.explorer.new_folder.title',
      category: 'Explorer',
      categoryKey: 'commands.explorer.category',
      fn: () => createInExplorer('dir'),
    },
    {
      id: OPEN_FILE_COMMAND_ID,
      title: 'Open File…',
      titleKey: 'commands.file.open_file.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: openFileFromDialog,
    },
    {
      ...OPEN_FOLDER_COMMAND,
      title: 'Open Folder…',
      titleKey: 'commands.file.open_folder.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: async () => {
        // 选定后焦点交给新文件树(selectWorkspaceFolder 内发 focusTree 请求),先确保侧栏可见。
        await selectWorkspaceFolder({ onSelected: () => useLayoutUiStore.getState().setSidebarOpen(true) });
      },
    },
    {
      id: OPEN_RECENT_COMMAND_ID,
      title: 'Open Recent…',
      titleKey: 'commands.file.open_recent.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      ...(platform === 'mac' ? { hotkey: 'ctrl+r' } : {}),
      fn: openRecentPicker,
    },
    {
      ...SHOW_EXPLORER_COMMAND,
      title: 'Show Explorer',
      titleKey: 'commands.view.show_explorer.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: showExplorerOrFocusEditor,
    },
    {
      ...FOCUS_SIDEBAR_COMMAND,
      title: 'Focus into Primary Side Bar',
      titleKey: 'commands.view.focus_side_bar.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: focusSideBar,
    },
    {
      id: 'workbench.files.action.collapseExplorerFolders',
      title: 'Collapse Folders in Explorer',
      titleKey: 'commands.explorer.collapse_folders.title',
      category: 'Explorer',
      categoryKey: 'commands.explorer.category',
      fn: () => requestTreeAction('collapseAll'),
    },
    {
      id: 'workbench.files.action.refreshFilesExplorer',
      title: 'Refresh Explorer',
      titleKey: 'commands.explorer.refresh.title',
      category: 'Explorer',
      categoryKey: 'commands.explorer.category',
      fn: () => requestTreeAction('refresh'),
    },
    // 树内键位 mod+Z / mod+shift+Z(tree-keyboard.ts,只在树聚焦时生效)不经命令热键,命令无默认键 ——
    // 全局 ⌘Z 归编辑器。BDD: src/__tests__/explorer-file-undo/
    {
      id: 'explorer.undo',
      title: 'Undo File Operation',
      titleKey: 'commands.explorer.undo.title',
      category: 'Explorer',
      categoryKey: 'commands.explorer.category',
      fn: () => requestFileUndo('undo'),
    },
    {
      id: 'explorer.redo',
      title: 'Redo File Operation',
      titleKey: 'commands.explorer.redo.title',
      category: 'Explorer',
      categoryKey: 'commands.explorer.category',
      fn: () => requestFileUndo('redo'),
    },
    {
      id: 'workbench.action.closeFolder',
      title: 'Close Folder',
      titleKey: 'commands.file.close_folder.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: () => {
        if (useWorkspaceStore.getState().root) closeWorkspaceFolder();
      },
    },
  ];
}
