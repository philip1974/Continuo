// 清除历史记录(隐私):对齐 VSCode 三条命令,都先确认(「此操作不可逆!」)再清:
// - workbench.action.clearRecentFiles「清除最近打开…」(editorActions.ts ClearRecentFilesAction):全局「最近打开」文件夹列表
//  (workspacesService.clearRecentlyOpened;main 锁内写盘并广播给所有窗口)+ Quick Open 的最近文件(historyService.clearRecentlyOpened)。
//   入口:命令面板、文件菜单「打开最近…」之后(VSCode:文件 ▸ 打开最近 子菜单末项)、「打开最近」选择器底部。
// - workbench.action.clearEditorHistory「清除编辑器历史记录」(ClearEditorHistoryAction → historyService.clear):Quick Open 最近
//   文件 + 最近关闭的编辑器(⇧⌘T)+ 后退 / 前进栈。
// - workbench.action.clearCommandHistory「清除命令历史记录」(commandsQuickAccess.ts ClearCommandHistoryAction):命令面板的
//  「最近使用」。
// 存在 localStorage 的(Quick Open 最近文件、最近命令)删掉存储键,别的窗口随之看不到;最近关闭 / 后退栈只在本窗内存(VSCode 同:
// 每窗口一份 HistoryService)。
// 确认框画在触发命令的窗口(picker 切片的 hostDocument,popout 子窗里触发 → 画在子窗,见 PickerPortal)。
// BDD: src/__tests__/clear-recent-history/

import { create } from 'zustand';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { createPickerSlice, type PickerSlice } from '@/plugins/picker/picker-slice';
import { clearRecentRoots } from '@/lib/persist/explorer-persist';
import { clearRecentFiles } from '@/plugins/quick-open/recent-files';
import { clearRecentCommands } from '@/plugins/command-palette/recent';
import { clearRecentlyClosedEditors } from '@/panels/Editor/recently-closed-editors';
import { clearNavigationHistory } from '@/panels/Editor/navigation-history';

export const CLEAR_RECENT_FILES_COMMAND_ID = 'workbench.action.clearRecentFiles';
export const CLEAR_EDITOR_HISTORY_COMMAND_ID = 'workbench.action.clearEditorHistory';
export const CLEAR_COMMAND_HISTORY_COMMAND_ID = 'workbench.action.clearCommandHistory';

export type ClearHistoryKind = 'recentlyOpened' | 'editorHistory' | 'commandHistory';

/** 清除最近打开的文件夹与文件(VSCode clearRecentFiles:workspacesService + historyService.clearRecentlyOpened)。 */
export function clearRecentlyOpened(): void {
  clearRecentRoots();
  clearRecentFiles();
}

/** 清除编辑器历史(VSCode historyService.clear:最近打开的编辑器、后退 / 前进、最近关闭的编辑器)。 */
export function clearEditorHistory(): void {
  clearRecentFiles();
  clearRecentlyClosedEditors();
  clearNavigationHistory();
}

const CLEAR: Record<ClearHistoryKind, () => void> = {
  recentlyOpened: clearRecentlyOpened,
  editorHistory: clearEditorHistory,
  commandHistory: clearRecentCommands,
};

interface ClearHistoryConfirmState extends PickerSlice {
  /** 正在确认的那种清除。 */
  kind: ClearHistoryKind;
}

export const useClearHistoryConfirmStore = create<ClearHistoryConfirmState>((set) => ({
  ...createPickerSlice(set as Parameters<typeof createPickerSlice>[0]),
  kind: 'recentlyOpened',
}));

/** 请求清除:先弹确认(画在触发窗口);确认 → confirmClearHistory。 */
export function requestClearHistory(kind: ClearHistoryKind): void {
  const store = useClearHistoryConfirmStore.getState();
  useClearHistoryConfirmStore.setState({ kind });
  store.open();
}

/** 确认框「清除」:关闭确认框并清除。 */
export function confirmClearHistory(): void {
  const { kind, close } = useClearHistoryConfirmStore.getState();
  close();
  CLEAR[kind]();
}

export function clearHistoryCommandSpecs(): CommandSpec[] {
  return [
    {
      id: CLEAR_RECENT_FILES_COMMAND_ID,
      title: 'Clear Recently Opened…',
      titleKey: 'commands.file.clear_recent.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: () => requestClearHistory('recentlyOpened'),
    },
    {
      id: CLEAR_EDITOR_HISTORY_COMMAND_ID,
      title: 'Clear Editor History',
      titleKey: 'commands.clear_editor_history.title',
      fn: () => requestClearHistory('editorHistory'),
    },
    {
      id: CLEAR_COMMAND_HISTORY_COMMAND_ID,
      title: 'Clear Command History',
      titleKey: 'commands.clear_command_history.title',
      fn: () => requestClearHistory('commandHistory'),
    },
  ];
}
