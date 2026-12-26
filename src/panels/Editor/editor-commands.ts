// 工作台编辑器命令(对齐 VSCode 同名命令):
// - workbench.action.closeActiveEditor(⌘W):关当前文件 tab / 其它活动面板,无可关的才关窗口;
// - workbench.action.files.save(⌘S):保存当前活动文件 tab,焦点在哪都生效(无标题文件 → 另存为);
// - workbench.action.files.saveAs(⇧⌘S)/ workbench.action.files.newUntitledFile(⌘N):另存为 / 新建无标题文本文件
//   (BDD: src/__tests__/editor-save-as/);
// - workbench.action.files.revert:还原当前活动文件 tab 为磁盘内容(丢弃未保存修改;同 VSCode 无默认键);
// - workbench.action.files.saveAll(mac ⌥⌘S):保存所有编辑器组里的脏文件 tab,失败处理同 ⌘S;
// - editor.action.toggleWordWrap(⌥Z):切换代码编辑器自动换行(设置 editor.wordWrap,所有编辑器生效);
//   BDD: src/__tests__/workbench-missing-commands/
// - workbench.action.reopenClosedEditor(⇧⌘T):重新打开最近关闭的编辑器(BDD: src/__tests__/editor-reopen-closed/);
// - workbench.action.keepEditor(无默认键):活动预览 tab 转常驻(BDD: src/__tests__/editor-preview-tab/);
// - workbench.action.nextEditor / previousEditor:下一个 / 上一个编辑器(到组尾 / 组首跨到相邻的非空组,首尾相接);
//   nextEditorInGroup / previousEditorInGroup:组内循环(BDD: src/__tests__/editor-tab-management/);
// - 移动编辑器(moveEditorToNext/Previous/First/LastGroup、moveEditorLeft/RightInGroup)、固定(pinEditor / unpinEditor)、
//   按序号打开(openEditorAtIndex1..9 / lastEditorInGroup)、组管理(closeAllEditors / closeAllGroups / closeEditorsAndGroup /
//   joinTwoGroups / joinAllGroups):BDD: src/__tests__/editor-tab-management/;
// - workbench.action.quickOpenPreviousRecentlyUsedEditorInGroup / quickOpenLeastRecentlyUsedEditorInGroup(⌃Tab / ⌃⇧Tab):
//   按组内最近使用顺序切换(BDD: src/__tests__/editor-recent-cycle/);
// - workbench.action.gotoLine(⌃G,各平台同):Quick Open 预填 `:` 转到行 / 列(BDD: src/__tests__/editor-goto-line/);
// - workbench.action.navigateBack / navigateForward(mac ⌃- / ⌃⇧-,Win/Linux Alt+← / Alt+→):后退 / 前进
//   (BDD: src/__tests__/editor-navigation-history/);
// - workbench.action.splitEditor(⌘\)/ splitEditorDown(无默认键)/ focusFirst…EighthEditorGroup(⌘1 … ⌘8):
//   编辑器组(BDD: src/__tests__/editor-groups/)。
// - 组内关闭类(closeOtherEditors / closeEditorsToTheRight / closeUnmodifiedEditors / closeEditorsInGroup)、copyFilePath /
//   copyRelativeFilePath / revealFileInOS、markdown.switchTo*Mode:tab 右键 / 模式切换的同一动作,作用于活动编辑器组的活动 tab
//   (BDD: src/__tests__/command-discoverability/)。
// 编辑器组类命令(保存 / 还原 / 拆分 / 组内关闭 / 复制路径 / 模式切换 / 相邻编辑器)作用于触发它的窗口的编辑器组
// (commandEditorGroupId;VSCode 同),不看全局活动编辑器组 —— 从子窗切回主窗时它可能仍在子窗。作用于活动文件 / 会弹确认框的
// (保存 / 另存为 / 还原 / 组内关闭 / 复制路径 / 编码 / 模式切换)在该组被设置页、冲突比较页等编辑器区面板挡住时 no-op
//(visibleCommandEditorGroupId);活动面板是冲突比较差异 tab 时保存 / 另存为 / 全部保存 / 还原作用于它比较的文档。
// 保存与「关当前 tab」依赖 EditorPanel 内的确认框状态(覆盖确认 / 保存·不保存·取消),由面板挂载时注册实现;
// 本模块只依赖 store / dock api,不静态引入编辑器引擎(EditorPlugin 在启动路径上 import 本模块)。
// BDD: src/__tests__/workbench-editor-commands/

import {
  editorGroupIdsOf,
  editorGroupsOf,
  findEditorTabIndexById,
  getEffectiveMode,
  groupActiveTabIdOf,
  groupStickyTabsOf,
  groupTabMruOf,
  groupTabsOf,
  isTabOpenInOtherGroup,
  isSvgShownAsText,
  isTabSticky,
  useEditorStore,
  type EditorMode,
  type EditorTab,
} from '@/stores/editor.store';
import { isEditorGroupId } from '../../../electron/shared/editor-group-id';
import {
  commandEditorGroupId,
  visibleCommandEditorGroupId,
  editorGroupsInWindow,
  focusEditorGroup,
  joinEditorGroups,
  moveEditor,
  openEditorInGroup,
  splitEditor,
  type MoveEditorTarget,
} from './editor-groups-actions';
import { markEditorGroupCloseApproved } from '@/shell/dock/editor-groups-dock-sync';
import { requestEditorFocus } from './editor-focus-registry';
import { activeClosedLast } from './tab-batch-close';
import type { DockviewApi, IDockviewPanel } from 'dockview-react';
import { getDockApi } from '@/shell/dock/dock-api-ref';
import {
  activateGroupKeepingShown,
  activePanelInDocument,
  mostRecentPanel,
  popoutGroupOfDocument,
} from '@/shell/dock/group-mru';
import { focusDockPanelSoon, focusPanelContent } from '@/shell/dock/panel-focus';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';
import { isPanelClosing, pendingPanelCloseGuard } from '@/shell/dock/wrap-panel-close';
import { hasOpenModal, subscribeOpenModals } from '@/design/Modal';
import { getCommandDocument } from '@/shell/dock/popout-documents';
import { focusWorkbenchPart } from '@/shell/focus-parts';
import { EXIT_DURATION_MS } from '@/shell/motion/tokens';
import { isExplorerTreeFocused } from '@/panels/Explorer/tree-keyboard';
import { revealInExplorerView, SHOW_ACTIVE_FILE_IN_EXPLORER_COMMAND_ID } from '@/panels/Explorer/explorer-commands';
import {
  COPY_FILE_PATH_COMMAND_ID,
  COPY_RELATIVE_FILE_PATH_COMMAND_ID,
  requestExplorer,
} from '@/panels/Explorer/explorer-requests';
import { coApi } from '@/lib/co-api';
import { notifyFailure } from '@/notifications/notify-thrown-error';
import { notifyRevertFailed } from '@/notifications/notify-open-failed';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { pendingSavesOf, revertFile } from './editor-file-actions';
import { activeConflictDiff, replaceConflictCompareWith, resolveConflict, saveConflictDiffDocument } from './conflict-compare';
import { editorTabTitle, isUntitledPath, newUntitledFile } from './untitled';
import { reopenClosedEditor } from './reopen-closed-editor';
import { KEEP_EDITOR_COMMAND_ID, keepActiveEditor } from './editor-preview';
import { editorFileDeps } from './editor-file-deps';
import { findEditorFileTabById } from './editor-tab-lookup';
import { detectPlatform, formatHotkey, type Platform } from '@/plugins/command-palette/format-hotkey';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { displayedCommandHotkey } from '@/lib/hotkey-label';
import { coApp } from '@/plugins/co-app';
import { isWindowActivationSuppressed, withoutWindowActivation } from '@/shell/dock/main-window-focus';
import { osVariantKey, t, tWithFallback } from '@/i18n';
import { tabCloseTargets, type TabCloseKind } from '@/lib/tab-close-targets';
import { isWindowsRuntime, stripRootPrefix } from '@/lib/path-cross';
import { copyToClipboardOrNotify } from '@/panels/Explorer/copy-to-clipboard';
import { revealPathOrNotify } from '@/panels/Explorer/reveal-or-notify';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { showQuickOpen } from '@/plugins/picker/show-picker';
import { GOTO_LINE_PREFIX } from '@/plugins/quick-open/goto-line';
import { GOTO_SYMBOL_PREFIX } from '@/plugins/quick-open/use-goto-symbol';
import { WORKSPACE_SYMBOL_PREFIX } from '@/plugins/quick-open/use-goto-workspace-symbol';
import { findFileReferences, supportsFileReferences } from './markdown-file-references';
import {
  LEAST_RECENT_EDITOR_IN_GROUP_COMMAND,
  RECENT_EDITOR_IN_GROUP_COMMAND,
  openRecentlyUsedEditorInGroup,
} from './editor-recent-cycle';
import { flushEditorWriteBacks } from './editor-writeback-registry';
import { holdsImageFingerprint, isSvgPath, showsImagePreview } from './editor-image';
import { isMarkdownPath } from './editor-path-utils';
import { EDITOR_WORD_WRAP } from '@/plugins/settings/core-setting-specs';
import { getStoredSettingValue, useSettingsValuesStore } from '@/plugins/settings/values-store';
import {
  NAVIGATE_BACK_COMMAND_ID,
  NAVIGATE_FORWARD_COMMAND_ID,
  navigateBack,
  navigateForward,
  navigationCommandHotkeys,
} from './navigation-history';

/** 命令 id 与默认键(终端按生效绑定让出 ⌘W / ⌘S 时与此约定一致)。 */
export const CLOSE_ACTIVE_EDITOR_COMMAND = { id: 'workbench.action.closeActiveEditor', hotkey: 'mod+w' } as const;
/**
 * 关闭编辑器的默认键:Windows 同 VSCode(`win: { primary: Ctrl+F4, secondary: [Ctrl+W] }`,editorCommands CLOSE_EDITOR_COMMAND_ID),
 * 其它平台 ⌘W / Ctrl+W。BDD: src/__tests__/win-linux-parity/
 */
export function closeActiveEditorDefaultHotkeys(windows: boolean): {
  readonly hotkey: string;
  readonly secondaryHotkeys?: readonly string[];
} {
  return windows ? { hotkey: 'ctrl+f4', secondaryHotkeys: [CLOSE_ACTIVE_EDITOR_COMMAND.hotkey] } : { hotkey: CLOSE_ACTIVE_EDITOR_COMMAND.hotkey };
}
export const SAVE_COMMAND = { id: 'workbench.action.files.save', hotkey: 'mod+s' } as const;
/** 另存为(VSCode 同:⇧⌘S / Ctrl+Shift+S)。 */
export const SAVE_AS_COMMAND = { id: 'workbench.action.files.saveAs', hotkey: 'mod+shift+s' } as const;
/** 新建无标题文本文件(VSCode 同:⌘N / Ctrl+N;新建窗口是 ⇧⌘N,见 WindowPlugin)。 */
export const NEW_UNTITLED_FILE_COMMAND = { id: 'workbench.action.files.newUntitledFile', hotkey: 'mod+n' } as const;
export const NEXT_EDITOR_COMMAND_ID = 'workbench.action.nextEditor';
export const PREVIOUS_EDITOR_COMMAND_ID = 'workbench.action.previousEditor';
export const REVERT_COMMAND_ID = 'workbench.action.files.revert';
/**
 * 全部保存(VSCode workbench.action.files.saveAll):mac ⌥⌘S;Windows / Linux 在 VSCode 是组合键 Ctrl+K S,Continuo 不支持
 * 组合键 → 无默认键(可在快捷键设置里绑)。
 */
export const SAVE_ALL_COMMAND_ID = 'workbench.action.files.saveAll';
/** 切换自动换行(VSCode editor.action.toggleWordWrap,各平台 ⌥Z / Alt+Z)。 */
export const TOGGLE_WORD_WRAP_COMMAND = { id: 'editor.action.toggleWordWrap', hotkey: 'alt+z' } as const;
export const SPLIT_EDITOR_COMMAND = { id: 'workbench.action.splitEditor', hotkey: 'mod+\\' } as const;
/** 重新打开已关闭的编辑器(VSCode 同:⇧⌘T / Ctrl+Shift+T;BDD: src/__tests__/editor-reopen-closed/)。 */
export const REOPEN_CLOSED_EDITOR_COMMAND = { id: 'workbench.action.reopenClosedEditor', hotkey: 'mod+shift+t' } as const;
export const SPLIT_EDITOR_DOWN_COMMAND_ID = 'workbench.action.splitEditorDown';
/**
 * 转到行 / 列(VSCode 同:mac ⌃G、Windows / Linux Ctrl+G —— 两平台都是 Control 键,不是 mod)。CodeMirror 自带的 ⌘⌥G 小面板与
 * Win/Linux 上 Ctrl+G = 查找下一个已去掉(见 codemirror-basic-setup;查找下一个为 F3 / 查找框内 Enter,mac 另有 ⌘G)。
 */
export const GOTO_LINE_COMMAND = { id: 'workbench.action.gotoLine', hotkey: 'ctrl+g' } as const;

/** 打开 Quick Open 并预填 `:`(与命令面板互斥,同 ⌘P)。 */
export function openGotoLine(): void {
  showQuickOpen(GOTO_LINE_PREFIX);
}

/**
 * 转到编辑器中的符号(VSCode workbench.action.gotoSymbol:mac ⇧⌘O、Windows / Linux Ctrl+Shift+O)。BDD: src/__tests__/markdown-outline/
 */
export const GOTO_SYMBOL_COMMAND = { id: 'workbench.action.gotoSymbol', hotkey: 'mod+shift+o' } as const;

/** 打开 Quick Open 并预填 `@`(与命令面板互斥,同 ⌘P)。 */
export function openGotoSymbol(): void {
  showQuickOpen(GOTO_SYMBOL_PREFIX);
}

/**
 * 转到工作区中的符号(VSCode workbench.action.showAllSymbols:mac ⌘T、Windows / Linux Ctrl+T)。Continuo 的 ⌘T / Ctrl+T 是新建终端
 *(已登记的刻意差异)→ 不给默认键,命令面板 / 快捷键设置可用。符号 = 工作区 Markdown 的标题。BDD: src/__tests__/markdown-workspace-symbols/
 */
export const SHOW_ALL_SYMBOLS_COMMAND_ID = 'workbench.action.showAllSymbols';

/** 打开 Quick Open 并预填 `#`(与命令面板互斥,同 ⌘P)。 */
export function openWorkspaceSymbols(): void {
  showQuickOpen(WORKSPACE_SYMBOL_PREFIX);
}
/** 聚焦第 N 个编辑器组(N = 1..8)的命令 id 与默认键(VSCode 同:⌘1 … ⌘8,其它平台 Ctrl+1 …)。 */
export const FOCUS_EDITOR_GROUP_COMMANDS = [
  { id: 'workbench.action.focusFirstEditorGroup', hotkey: 'mod+1', index: 1, title: 'Focus First Editor Group' },
  { id: 'workbench.action.focusSecondEditorGroup', hotkey: 'mod+2', index: 2, title: 'Focus Second Editor Group' },
  { id: 'workbench.action.focusThirdEditorGroup', hotkey: 'mod+3', index: 3, title: 'Focus Third Editor Group' },
  { id: 'workbench.action.focusFourthEditorGroup', hotkey: 'mod+4', index: 4, title: 'Focus Fourth Editor Group' },
  { id: 'workbench.action.focusFifthEditorGroup', hotkey: 'mod+5', index: 5, title: 'Focus Fifth Editor Group' },
  { id: 'workbench.action.focusSixthEditorGroup', hotkey: 'mod+6', index: 6, title: 'Focus Sixth Editor Group' },
  { id: 'workbench.action.focusSeventhEditorGroup', hotkey: 'mod+7', index: 7, title: 'Focus Seventh Editor Group' },
  { id: 'workbench.action.focusEighthEditorGroup', hotkey: 'mod+8', index: 8, title: 'Focus Eighth Editor Group' },
] as const;

/** 组内下一个 / 上一个编辑器(VSCode nextEditorInGroup / previousEditorInGroup:默认键是和弦 ⌘K ⌥⌘→ 等,不支持 → 无默认键)。 */
export const NEXT_EDITOR_IN_GROUP_COMMAND_ID = 'workbench.action.nextEditorInGroup';
export const PREVIOUS_EDITOR_IN_GROUP_COMMAND_ID = 'workbench.action.previousEditorInGroup';
/** 组内最后一个编辑器(VSCode lastEditorInGroup:mac ⌃0,附加 ⌘9;Windows / Linux Alt+0)。 */
export const LAST_EDITOR_IN_GROUP_COMMAND_ID = 'workbench.action.lastEditorInGroup';

/** 按序号打开组内第 N 个编辑器(VSCode openEditorAtIndex1..9:mac ⌃1…⌃9,Windows / Linux Alt+1…Alt+9;9 = 第 9 个,不是最后一个)。 */
export function openEditorAtIndexCommands(isMac: boolean): readonly { id: string; hotkey: string; index: number }[] {
  return [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
    id: `workbench.action.openEditorAtIndex${n}`,
    hotkey: `${isMac ? 'ctrl' : 'alt'}+${n}`,
    index: n,
  }));
}

/**
 * 移动编辑器的命令(VSCode 同 id 与默认键):移到上一组 / 下一组 mac ⌃⌘← / ⌃⌘→、Windows / Linux Ctrl+Alt+← / Ctrl+Alt+→;移到第一组 /
 * 最后一组 mac ⌃⌘1 / ⌃⌘9、Windows / Linux Shift+Alt+1 / Shift+Alt+9;组内左移 / 右移 Windows / Linux Ctrl+Shift+PageUp / PageDown,mac
 * 是和弦 ⌘K ⇧⌘← / ⌘K ⇧⌘→(不支持 → 无默认键)。
 */
export function moveEditorCommands(
  isMac: boolean,
): readonly { id: string; to: MoveEditorTarget; title: string; titleKey: string; hotkey?: string }[] {
  return [
    {
      id: 'workbench.action.moveEditorToPreviousGroup',
      to: 'previous',
      title: 'Move Editor into Previous Group',
      titleKey: 'commands.editor.move_previous_group.title',
      hotkey: isMac ? 'ctrl+mod+left' : 'ctrl+alt+left',
    },
    {
      id: 'workbench.action.moveEditorToNextGroup',
      to: 'next',
      title: 'Move Editor into Next Group',
      titleKey: 'commands.editor.move_next_group.title',
      hotkey: isMac ? 'ctrl+mod+right' : 'ctrl+alt+right',
    },
    {
      id: 'workbench.action.moveEditorToFirstGroup',
      to: 'first',
      title: 'Move Editor into First Group',
      titleKey: 'commands.editor.move_first_group.title',
      hotkey: isMac ? 'ctrl+mod+1' : 'shift+alt+1',
    },
    {
      id: 'workbench.action.moveEditorToLastGroup',
      to: 'last',
      title: 'Move Editor into Last Group',
      titleKey: 'commands.editor.move_last_group.title',
      hotkey: isMac ? 'ctrl+mod+9' : 'shift+alt+9',
    },
    {
      id: 'workbench.action.moveEditorLeftInGroup',
      to: 'left',
      title: 'Move Editor Left',
      titleKey: 'commands.editor.move_left.title',
      ...(isMac ? {} : { hotkey: 'ctrl+shift+pageup' }),
    },
    {
      id: 'workbench.action.moveEditorRightInGroup',
      to: 'right',
      title: 'Move Editor Right',
      titleKey: 'commands.editor.move_right.title',
      ...(isMac ? {} : { hotkey: 'ctrl+shift+pagedown' }),
    },
  ];
}

/** 固定 / 取消固定编辑器(VSCode pinEditor / unpinEditor:默认键是和弦 ⌘K ⇧Enter,不支持 → 无默认键)。 */
export const PIN_EDITOR_COMMAND_ID = 'workbench.action.pinEditor';
export const UNPIN_EDITOR_COMMAND_ID = 'workbench.action.unpinEditor';

/**
 * 保存命令当前生效绑定的显示文本(按平台:⌘S / Ctrl+S),供提示文案的 `{hotkey}` 占位(「按 {hotkey} 选择覆盖」等):
 * 改绑后跟随,不写死 Cmd/Ctrl+S。未绑定 / 与别的命令冲突落败(按下不保存)→ 命令标题。
 */
export function saveHotkeyLabel(platform: Platform = detectPlatform()): string {
  const overrides = useKeybindingsStore.getState().overrides;
  const combo = displayedCommandHotkey(SAVE_COMMAND, coApp.commands.getAll(), platform, overrides);
  return combo ? formatHotkey(combo, platform) : tWithFallback('commands.file.save.title', 'Save');
}

/** EditorPanel 提供的动作(依赖面板内确认框状态)。 */
export interface EditorPanelActions {
  /** 显式保存当前活动 tab(磁盘已被外部修改 → 弹覆盖确认;其它失败按 code 提示)。 */
  readonly save: () => Promise<void>;
  /** 另存为当前活动 tab(给 tabId → 该文档,如冲突比较差异 tab 里的另存为;无此 tab → 无操作)。返回保存到的 tab id;未保存 → null。 */
  readonly saveAs: (tabId?: string) => Promise<string | null>;
  /** 按 tab × 同一路径关闭当前活动 tab;无活动 tab → false。 */
  readonly closeActiveTab: () => boolean;
  /** 按 tab 右键「关闭其他 / 右侧 / 已保存 / 全部」同一路径关闭这些 tab(脏 tab 弹确认)。 */
  readonly closeTabs: (ids: readonly string[]) => void;
  /**
   * 关闭编辑器组 / 全部关闭前确认将随之关闭的文档 ids(脏的:保存 / 不保存 / 取消,多个合并一个框);true = 都可以关闭
   *(已保存或选了不保存),false = 取消;CloseDocsPartial = 选了保存但有的没保存成(keep,仍脏)/ 无标题的另存成了新 id(renamed)。
   */
  readonly confirmCloseDocs: (
    ids: readonly string[],
    /** 关闭集合此刻是否仍含该文档(框开着时移到别处的不再随之关闭 → 不再问、不挡框收起);缺省 = 仍打开即随之关闭。 */
    stillClosing?: (id: string) => boolean,
  ) => Promise<boolean | CloseDocsPartial>;
  /**
   * 全部保存的单个 tab:失败处理同显式保存(磁盘已被外部修改 / 写保护 → 覆盖确认;其它 → 按 code 提示)。
   * allowPrompt = false(这次全部保存已弹过一个确认框)→ 确认类失败也只提示,不再弹框。返回是否弹了确认框。
   */
  readonly saveTabForSaveAll: (tabId: string, allowPrompt: boolean, onlyIfDirty?: boolean) => Promise<boolean>;
  /** saveTabForSaveAll 为该 tab 弹出的确认框结束(覆盖 / 取消 / 关闭,含覆盖引出的保存与随后的确认框)后 resolve。 */
  readonly whenPromptSettled?: (tabId: string) => Promise<void>;
  /** 还原会丢掉未保存修改且无法撤销(见 revertLeavesMilkdown)时的确认框;true = 继续还原。 */
  readonly confirmRevertLosingUndo: (tab: EditorTab) => Promise<boolean>;
}

// 按编辑器组(= 面板 id)登记:每个组面板各自一份。
const panelActions = new Map<string, EditorPanelActions>();

/** EditorPanel 挂载时注册;返回的 disposer 只注销自己注册的那份(重挂载时不误删新实例)。 */
export function registerEditorPanelActions(actions: EditorPanelActions, groupId: string = 'editor'): () => void {
  panelActions.set(groupId, actions);
  return () => {
    if (panelActions.get(groupId) === actions) panelActions.delete(groupId);
  };
}

// Markdown 模式切换(EditorPanel 的 requestModeChange:unsafe 文档确认框 / 较大文档渲染提示在面板内),同样按组登记。
const markdownModeActions = new Map<string, (mode: EditorMode) => void>();

/** EditorPanel 挂载时注册本组的模式切换(活动 tab 不是 Markdown 时传入的实现自己忽略);disposer 只注销自己那份。 */
export function registerMarkdownModeAction(fn: (mode: EditorMode) => void, groupId: string = 'editor'): () => void {
  markdownModeActions.set(groupId, fn);
  return () => {
    if (markdownModeActions.get(groupId) === fn) markdownModeActions.delete(groupId);
  };
}

/**
 * 切换预览(VSCode markdown.togglePreview,⇧⌘V / Ctrl+Shift+V,when: Markdown 编辑器获焦):活动 Markdown tab 不在预览 → 切到预览;
 * 在预览 → 回到进入预览前的模式(未记过 → 源码,VSCode 预览回到文本编辑器)。切换后焦点进入新视图(再按一次即切回)。
 * BDD: src/__tests__/workbench-vscode-default-keys/
 */
export const MARKDOWN_TOGGLE_PREVIEW_COMMAND = { id: 'markdown.togglePreview', hotkey: 'mod+shift+v' } as const;
let modeBeforePreview: EditorMode = 'source';

/**
 * 模式切换请求(EditorPanel requestModeChange:分段控件 / 命令面板 / ⇧⌘V 共用)时调用:从非预览进入预览 → 记下进入前的(实际显示)模式。
 * 只在 ⇧⌘V 进入时记录会让分段控件 / 命令面板进入的预览回到更早记下的模式。模式是全局的,记录同样全局。
 */
export function noteMarkdownModeRequest(current: EditorMode, next: EditorMode): void {
  if (next === 'preview' && current !== 'preview') modeBeforePreview = current;
}

function toggleMarkdownPreview(): void {
  switchMarkdownMode((current) => (current === 'preview' ? modeBeforePreview : 'preview'));
}

/**
 * 切换触发窗口编辑器组活动 Markdown tab 的模式(⇧⌘V 与命令面板 markdown.switchTo*Mode 共用),之后焦点进入新视图
 *(VSCode 打开 / 切换 Markdown 预览后它获焦;命令面板关闭时还原的旧视图已随模式切换卸载)。活动 tab 不是 Markdown → 无操作。
 * 切到编辑弹出 unsafe 确认框时它在打开时拉回焦点,不受此影响。BDD: src/__tests__/workbench-vscode-default-keys/
 */
function switchMarkdownMode(target: (current: EditorMode) => EditorMode): void {
  const groupId = visibleCommandEditorGroupId();
  const action = groupId === undefined ? undefined : markdownModeActions.get(groupId);
  const tab = activeGroupTab();
  if (!action || !tab || !isMarkdownPath(tab.filePath)) return;
  action(target(getEffectiveMode(tab)));
  requestEditorFocus(tab.id, groupId);
}

/**
 * 触发窗口的编辑器组面板的动作(该组面板未挂载 → 任一已挂载的组面板;该窗口没有编辑器组、或该组被设置页 / 冲突比较页等编辑器区
 * 面板挡住 → undefined,见 visibleCommandEditorGroupId:不对用户看不见的文件动手,面板的确认框也画在被挡住的组里、看不见)。
 */
function activeGroupActions(): EditorPanelActions | undefined {
  const groupId = visibleCommandEditorGroupId();
  if (groupId === undefined) return undefined;
  return panelActions.get(groupId) ?? recentPanelActions();
}

/**
 * 目标组面板未挂载 / 触发窗口没有编辑器组(只有终端的子窗)时的回退:最近使用的编辑器组(活动组,再按组 MRU)的面板,都未挂载才
 * 取任一已挂载的。不按注册顺序取:否则可能落到任意一个子窗的组、弹框并激活那个窗口(第 132 轮;VSCode 作用于活动编辑器组)。
 */
function recentPanelActions(): EditorPanelActions | undefined {
  const s = useEditorStore.getState();
  for (const id of [s.activeGroupId, ...s.groupMru]) {
    const actions = panelActions.get(id);
    if (actions) return actions;
  }
  return panelActions.values().next().value;
}

/**
 * 异步命令在第一个 await 之前记下来源(见 withoutWindowActivation),返回的 runner 之后按它调面板动作:程序来源(插件执行命令)
 * 弹出的确认框在另一个窗口时只把该窗口移到最上层,不激活它(动作入口据此记来源,见 EditorPanel RevealGroupForPrompt)。
 */
function callerSource(): <T>(fn: () => T) => T {
  return isWindowActivationSuppressed() ? (fn) => withoutWindowActivation(fn) : (fn) => fn();
}

/**
 * 保存(⌘S / 菜单 / 命令面板):触发窗口的活动面板是保存冲突差异 tab → 保存它比较的文档(VSCode 差异编辑器保存修改侧;冲突提示
 * 不弹进被挡住的编辑器组,见 saveConflictDiffDocument);否则保存可见编辑器组的活动文件 tab(编辑器面板未挂载 / 组被挡住 → no-op)。
 * BDD: src/__tests__/editor-save-conflict-compare/
 */
export async function saveActiveEditor(): Promise<void> {
  const diff = activeConflictDiff();
  if (diff) {
    await saveConflictDiffDocument(diff.tabId);
    return;
  }
  await activeGroupActions()?.save();
}

/** 另存为:活动面板是差异 tab → 另存为它比较的文档(经原编辑器组面板);否则同 saveActiveEditor 的组规则。 */
export async function saveActiveEditorAs(): Promise<void> {
  const diff = activeConflictDiff();
  if (diff) {
    const saved = await (panelActions.get(diff.groupId) ?? recentPanelActions())?.saveAs(diff.tabId);
    // 存到了别的文件 → 差异 tab 换成它(VSCode editorService.save:另存为结果是另一个编辑器 → 在本组替换原编辑器)
    if (saved != null && saved !== diff.tabId) replaceConflictCompareWith(diff, saved);
    return;
  }
  await activeGroupActions()?.saveAs();
}

/**
 * 全部保存(VSCode saveAll):所有编辑器组里的脏文件 tab 逐个保存(先把编辑器里尚未上抛的输入写回 store;图片 tab 只读不算)。
 * 每个 tab 交给它所在编辑器组的面板(覆盖确认框在那个面板里);一次全部保存最多弹一个确认框,其余确认类失败只提示。
 * 有路径的文件先保存;有内容的无标题文件随后逐个处理:先切到该 tab(让用户看到内容)再弹另存为对话框,取消 / 失败即中止其余无标题文件
 *(VSCode editorService.save:非无标题的先并行保存,无标题的逐个 openEditor 后 save,`!result` 即 break);有路径文件弹了覆盖确认框 →
 * 等它结束(覆盖 / 取消都接着往下)再处理无标题文件;已删除的文件按 ⌘S 同一约定重建。
 * 确认框只弹在看得见的组面板里:组面板被同 dock 组的别的面板挡住 → 确认类失败也只提示(否则框开在看不见的面板里,切回时才突然出现);
 * 触发时活动面板是保存冲突差异 tab → 它比较的文档按差异 tab 里的保存处理(同 saveActiveEditor)。
 */
export async function saveAllEditors(): Promise<void> {
  const asSource = callerSource();
  const diff = activeConflictDiff();
  flushEditorWriteBacks(useEditorStore.getState().tabs.map((t) => t.id));
  const dirty = useEditorStore.getState().tabs.filter((t) => t.dirty && !holdsImageFingerprint(t));
  const groupAndActions = (tabId: string) => {
    const s = useEditorStore.getState();
    const groupId = editorGroupIdsOf(s).find((g) => groupTabsOf(s, g).some((t) => t.id === tabId));
    return { groupId, actions: (groupId !== undefined ? panelActions.get(groupId) : undefined) ?? recentPanelActions() };
  };
  let prompt: (() => Promise<void> | undefined) | undefined;
  for (const tab of dirty) {
    if (isUntitledPath(tab.filePath)) continue;
    if (tab.id === diff?.tabId) {
      await saveConflictDiffDocument(tab.id);
      continue;
    }
    const { groupId, actions } = groupAndActions(tab.id);
    if (!actions) return;
    const hidden = groupId !== undefined && getDockApi()?.getPanel(groupId)?.api.isVisible === false;
    if (await asSource(() => actions.saveTabForSaveAll(tab.id, prompt === undefined && !hidden, true))) {
      prompt = () => actions.whenPromptSettled?.(tab.id);
    }
  }
  // 弹了覆盖确认框且还有无标题文件要另存 → 等用户处理完那个框(覆盖 / 取消都接着往下)再切 tab、弹另存为:否则另存为对话框与
  // 确认框同时出现,确认框所指的文件被切走(VSCode 先 await 有路径文件的保存,再逐个处理无标题文件)
  if (prompt && dirty.some((t) => isUntitledPath(t.filePath))) await prompt();
  for (const tab of dirty) {
    if (!isUntitledPath(tab.filePath)) continue;
    // 前面的保存期间已关闭 / 已不脏 → 跳过(VSCode editor.isDisposed() → continue)
    if (!findEditorFileTabById(useEditorStore.getState().tabs, tab.id)?.dirty) continue;
    const { groupId, actions } = groupAndActions(tab.id);
    if (!actions) return;
    const saved = await asSource(() => {
      useEditorStore.getState().switchTab(tab.id, groupId === undefined ? undefined : { groupId });
      return actions.saveAs(tab.id);
    });
    if (saved === null) break;
  }
}

/**
 * 按显式保存的同一流程保存一个文件 tab(交给它所在编辑器组的面板:磁盘已被外部修改 / 写保护 → 覆盖确认框,其它失败按 code 提示)。
 * 组面板被挡住 → 确认类失败也只提示(同全部保存)。没有编辑器组面板 → false(调用方自己提示)。
 */
export async function saveTabWithPrompts(tabId: string): Promise<boolean> {
  const asSource = callerSource();
  const s = useEditorStore.getState();
  const groupId = editorGroupIdsOf(s).find((g) => groupTabsOf(s, g).some((t) => t.id === tabId));
  const actions = (groupId !== undefined ? panelActions.get(groupId) : undefined) ?? panelActions.values().next().value;
  if (!actions) return false;
  const hidden = groupId !== undefined && getDockApi()?.getPanel(groupId)?.api.isVisible === false;
  await asSource(() => actions.saveTabForSaveAll(tabId, !hidden));
  return true;
}

/** 切换自动换行:翻转设置 editor.wordWrap(所有代码编辑器随之 reconfigure;设置页同一开关)。 */
export function toggleWordWrap(): void {
  const on = (getStoredSettingValue(EDITOR_WORD_WRAP.id) ?? EDITOR_WORD_WRAP.default) === true;
  useSettingsValuesStore.getState().updateValue(EDITOR_WORD_WRAP.id, !on);
}

/**
 * 还原触发窗口的编辑器组的活动文件 tab 为磁盘内容(无活动 tab → no-op;读盘失败按 code 提示,tab 不变)。还原可撤销;唯一
 * 不可撤销的情况(脏、且磁盘版本只能以源码模式显示)先经该组面板确认(破坏性,初始焦点在取消)。
 * 活动面板是保存冲突差异 tab → 还原它比较的文档(VSCode 还原差异编辑器的修改侧),同差异工具栏「使用磁盘版本」:成功后关闭差异 tab、
 * 回到原 tab。编辑器组被设置页等挡住 → no-op(activeGroupTab)。
 */
export async function revertActiveEditor(): Promise<void> {
  const asSource = callerSource();
  const diff = activeConflictDiff();
  if (diff) {
    await resolveConflict(diff.tabId, diff.groupId, 'revert');
    return;
  }
  const tab = activeGroupTab();
  if (!tab) return;
  const actions = activeGroupActions();
  const confirmLosingUndo = actions && ((target: EditorTab) => asSource(() => actions.confirmRevertLosingUndo(target)));
  const r = await revertFile(tab.id, editorFileDeps, confirmLosingUndo ? { confirmLosingUndo } : undefined);
  if (!r.ok) notifyRevertFailed(editorTabTitle(tab.filePath), r);
}

/**
 * ⌘W:作用于触发它的窗口(按键所在窗口 / 命令面板所在的主窗;VSCode 同)的活动面板 —— 编辑器且有活动文件 tab → 关该 tab;
 * 其它面板 / 编辑器已无 tab → 关闭该面板(panel.api.close:与 dock tab × 同一路径,含面板自己的关闭守卫)。
 * 该窗口没有可关的面板 → 关闭该窗口:popout 子窗只关这个子窗,主窗走 window:close。不看全局 activePanel:从子窗切回
 * 主窗(或反过来)时它仍停在另一个窗口,⌘W 会关掉别的窗口的面板,子窗里更会关掉整个主窗。
 */
export function closeActiveEditor(): void {
  closeActiveEditorIn(getCommandDocument());
}

function closeActiveEditorIn(doc: Document): void {
  const api = getDockApi();
  if (api && doc !== document) {
    const group = popoutGroupOfDocument(api, doc);
    if (!group) return; // 子窗已不在
    const panel = group.activePanel;
    if (panel) closeTargetOf(api, panel, doc);
    else doc.defaultView?.close();
    return;
  }
  const active = api ? activePanelInDocument(api, document) : undefined;
  if (!api || !active) {
    void coApi.window.close().then((r) => {
      if (!r.ok) notifyFailure(r);
    });
    return;
  }
  closeTargetOf(api, active, doc);
}

/**
 * 连按 ⌘W 每按一次关一个(VSCode:关闭是同步的,关完下一个编辑器立即成为活动的):
 * - 活动面板已开始关闭(EXIT 动画中,dockview 里仍是活动面板)→ 改关它关掉后会成为活动的面板(同组最近使用的、不在关闭中的;
 *   组将随之移除 → 同窗最近使用的其它组的活动面板);都在关闭中 → 不动(不提前关窗口)。
 * - 活动面板的关闭守卫还在等结果(终端问 main 有无运行中的程序)→ 等它:放行且期间没弹确认框 → 按同样规则关下一个;
 *   弹了确认框(运行中的程序)→ 这次按键并入那次确认(VSCode 同一编辑器的关闭确认只弹一次),不连环关掉需要确认的终端。
 */
function closeTargetOf(api: DockviewApi, active: IDockviewPanel, doc: Document): void {
  const target = isPanelClosing(active.api.id) ? nextAfterClosing(api, active, doc) : active;
  if (!target) return;
  const guarding = pendingPanelCloseGuard(target.api.id);
  if (!guarding) {
    closePanelOrActiveTab(target);
    return;
  }
  let dialogShown = hasOpenModal();
  const off = subscribeOpenModals(() => {
    if (hasOpenModal()) dialogShown = true;
  });
  void guarding.then((ok) => {
    off();
    if (ok && !dialogShown) closeActiveEditorIn(doc);
  });
}

/** 正在关闭的活动面板关掉后会成为活动的面板(见 closeTargetOf);没有 → undefined。 */
function nextAfterClosing(api: DockviewApi, closing: IDockviewPanel, doc: Document): IDockviewPanel | undefined {
  const open = (panel: IDockviewPanel): boolean => !isPanelClosing(panel.api.id);
  const inWindow = (panel: IDockviewPanel): boolean =>
    doc === document ? panel.api.location.type !== 'popout' : panel.group === closing.group;
  return (
    mostRecentPanel(api, (panel) => panel.group === closing.group && open(panel)) ??
    mostRecentPanel(
      api,
      (panel) => inWindow(panel) && panel.group !== closing.group && panel.group.activePanel === panel && open(panel),
    )
  );
}

function closePanelOrActiveTab(active: IDockviewPanel): void {
  if (
    active.view.contentComponent === 'editor' &&
    isEditorGroupId(active.id) &&
    panelActions.get(active.id)?.closeActiveTab()
  ) {
    return;
  }
  active.api.close();
}

/**
 * 触发窗口的编辑器组的活动文件 tab(无 → null)。该组被设置页 / 冲突比较页等编辑器区面板挡住 → null(visibleCommandEditorGroupId:
 * 复制路径 / 编码 / 缩进 / 还原 / 模式切换等不作用于看不见的文件)。
 */
export function activeGroupTab(): EditorTab | null {
  const groupId = visibleCommandEditorGroupId();
  if (groupId === undefined) return null;
  const s = useEditorStore.getState();
  return findEditorFileTabById(s.tabs, groupActiveTabIdOf(s, groupId));
}

/** tab 在触发窗口的编辑器组里是否显示图片预览(svg 的源文本 / 预览按组记,见 isSvgShownAsText)。 */
export function showsImagePreviewInCommandGroup(tab: EditorTab): boolean {
  const groupId = commandEditorGroupId();
  return showsImagePreview(tab, groupId !== undefined && isSvgShownAsText(useEditorStore.getState(), groupId, tab.id));
}

/**
 * svg 以源文本 / 图片预览重新打开(VSCode imagePreview.reopenAsText「Reopen as Source Text」/ imagePreview.reopenAsPreview
 *「Reopen as Image Preview」,编辑器标题栏按钮;Continuo 另在 tab 右键):同一个 tab 就地切换(内容 / 未保存修改 / 撤销留在 tab 里),
 * 焦点进入新视图。target 缺省 = 触发窗口编辑器组的活动 tab;不是 svg / 已是该视图 → 无操作。BDD: src/__tests__/svg-preview/
 */
export const REOPEN_SVG_AS_TEXT_COMMAND_ID = 'imagePreview.reopenAsText';
export const REOPEN_SVG_AS_PREVIEW_COMMAND_ID = 'imagePreview.reopenAsPreview';

/**
 * 命令的 precondition(VSCode mediaPreviewActions:reopenAsText = 活动编辑器是 svg 的图片预览,reopenAsPreview = 是 svg 的文本编辑器):
 * 触发窗口编辑器组的活动 tab 是 svg,且在该组里正显示另一种视图。
 */
function activeSvgShownAsText(asText: boolean): boolean {
  const groupId = commandEditorGroupId();
  if (groupId === undefined) return false;
  const s = useEditorStore.getState();
  const tab = findEditorFileTabById(s.tabs, groupActiveTabIdOf(s, groupId));
  return tab !== null && isSvgPath(tab.filePath) && isSvgShownAsText(s, groupId, tab.id) === asText;
}

/**
 * 查找文件引用(VSCode markdown.findAllFileReferences;命令面板只在活动编辑器是 Markdown 时列出 —— 这里另含图片,见
 * markdown-file-references)。资源管理器 / 编辑器 tab 右键菜单带上目标文件。BDD: src/__tests__/markdown-file-references/
 */
export const FIND_ALL_FILE_REFERENCES_COMMAND_ID = 'markdown.findAllFileReferences';

/** 触发窗口编辑器组的活动 tab 的文件路径(没有 / 组被挡住 → null,见 activeGroupTab)。 */
function activeEditorFilePath(): string | null {
  return activeGroupTab()?.filePath ?? null;
}

export function reopenSvgAs(asText: boolean, target?: { readonly tabId: string; readonly groupId: string }): void {
  const groupId = target?.groupId ?? commandEditorGroupId();
  if (groupId === undefined) return;
  const s = useEditorStore.getState();
  const tab = findEditorFileTabById(s.tabs, target?.tabId ?? groupActiveTabIdOf(s, groupId));
  if (!tab || !isSvgPath(tab.filePath) || isSvgShownAsText(s, groupId, tab.id) === asText) return;
  s.setSvgAsText(tab.id, asText, groupId);
  requestEditorFocus(tab.id, groupId);
}

/**
 * 触发窗口的编辑器组内,以活动 tab 为目标做 tab 右键的关闭类动作(无活动 tab / 组面板未挂载 / 组被设置页等挡住 → no-op:
 * 不关看不见的 tab,脏 tab 的确认框也画在被挡住的组里)。
 */
export function closeActiveGroupEditors(kind: TabCloseKind): void {
  const groupId = visibleCommandEditorGroupId();
  if (groupId === undefined) return;
  const s = useEditorStore.getState();
  const activeId = groupActiveTabIdOf(s, groupId);
  if (activeId === null) return;
  // 留下的活动 tab 是预览 → 转常驻(VSCode closeOtherEditors / closeEditorsToTheRight 关闭前 pinEditor;BDD: src/__tests__/editor-preview-tab/)
  if (kind === 'others' || kind === 'right') s.keepTab(activeId, groupId);
  const ids = tabCloseTargets(closeItemsOfGroup(groupId, kind), activeId, kind);
  if (ids.length > 0) panelActions.get(groupId)?.closeTabs(ids);
}

/**
 * 「关闭已保存」按执行那一刻的脏状态取目标(VSCode closeEditors savedOnly 当场 isDirty()):先把 Milkdown 还没上抛的输入回写进 store
 *(防抖 200ms 起)。此前刚打的字还没进 store,该 tab 被算进「已保存」,随后关闭时回写变脏 → 弹「是否保存」,整批卡住不关。
 */
export function withFlushedDirty<T extends { readonly id: string; readonly dirty?: boolean }>(items: readonly T[]): T[] {
  flushEditorWriteBacks(items.map((i) => i.id));
  const tabs = useEditorStore.getState().tabs;
  return items.map((i) => {
    const tab = findEditorFileTabById(tabs, i.id);
    return tab ? { ...i, dirty: dirtyForCloseSaved(tab.id, tab.dirty) } : i;
  });
}

/**
 * 「关闭已保存」眼里的脏:正在保存的算已保存(VSCode doGetEditorsToClose savedOnly:`!isDirty() || isSaving()`;关闭时等保存结束再判,
 * 见 EditorPanel whenCloseSettled)。此前保存中的 tab 仍按脏留下。
 */
function dirtyForCloseSaved(id: string, dirty: boolean): boolean {
  return dirty && pendingSavesOf([id]) === undefined;
}

/** 组内 tab 的关闭类目标项(带脏 / 固定:「关闭其他 / 右侧 / 已保存 / 全部」跳过固定的,VSCode excludeSticky)。 */
function closeItemsOfGroup(groupId: string, kind: TabCloseKind): { id: string; dirty: boolean; sticky: boolean }[] {
  if (kind === 'saved') flushEditorWriteBacks(groupTabsOf(useEditorStore.getState(), groupId).map((t) => t.id));
  const s = useEditorStore.getState();
  const sticky = groupStickyTabsOf(s, groupId);
  return groupTabsOf(s, groupId).map((t) => ({ id: t.id, dirty: dirtyForCloseSaved(t.id, t.dirty), sticky: sticky.includes(t.id) }));
}

/**
 * ⌘W / 菜单「关闭编辑器」遇固定的活动 tab:不关闭,改打开组内最近使用的非固定编辑器;组内没有 → 按组的最近使用顺序在别的组里找;
 * 都没有 → 不动(VSCode closeEditorHandler,preventPinnedEditorClose 默认 keyboardAndMouse)。
 */
export function revealNextNonStickyEditor(groupId: string): void {
  const s = useEditorStore.getState();
  const order = [groupId, ...s.groupMru.filter((id) => id !== groupId), ...editorGroupIdsOf(s)];
  for (const gid of new Set(order)) {
    const ids = groupTabsOf(s, gid).map((t) => t.id);
    const candidates = [...(groupTabMruOf(s, gid) ?? []), ...ids];
    const next = candidates.find((id) => ids.includes(id) && !isTabSticky(s, gid, id));
    if (next !== undefined) {
      openEditorInGroup(gid, next);
      return;
    }
  }
}

/** 已登记的编辑器组面板动作(未挂载 → undefined)。 */
function panelActionsOf(groupId: string): EditorPanelActions | undefined {
  return panelActions.get(groupId);
}

/** confirmCloseDocs 选了「保存」后的部分结果:renamed = 无标题另存后旧 id → 新 id;keep = 没保存成、仍脏的(新)id(不关)。 */
export interface CloseDocsPartial {
  readonly renamed: ReadonlyMap<string, string>;
  readonly keep: ReadonlySet<string>;
}

/** 组里只在本组打开的文档(关掉本组即随之关闭的)。 */
function exclusiveDocsOf(groupId: string): string[] {
  const s = useEditorStore.getState();
  return groupTabsOf(s, groupId)
    .map((t) => t.id)
    .filter((id) => !isTabOpenInOtherGroup(s, id, groupId));
}

/**
 * 关组前确认只在本组打开的脏文档;确认框开着时又有文档变成「只在本组」(两组共有的在另一组被关掉)且是脏的 → 再问一次,
 * 直到没有没问过的(否则它随组关闭而用户从未被问到)。false = 取消 / 有没保存成的。
 */
async function confirmExclusiveDocs(groupId: string, actions: EditorPanelActions): Promise<boolean> {
  const asked = new Set<string>();
  // 第一轮照常问(没有独占文档 / 都干净时 confirmCloseDocs 直接放行);之后只在有没问过的脏文档时再问。
  // 「是否第一轮」不能用 asked 是否为空判断:组里没有独占文档时 asked 一直是空的,会无限循环。
  for (let first = true; ; first = false) {
    pruneClean(asked);
    let ids = exclusiveDocsOf(groupId).filter((id) => !asked.has(id));
    if (!first) {
      // 再问只列脏的
      ids = dirtyDocs(ids);
      if (ids.length === 0) return true;
    }
    const outcome = await actions.confirmCloseDocs(ids, (id) => exclusiveDocsOf(groupId).includes(id));
    if (outcome === false || (outcome !== true && outcome.keep.size > 0)) return false;
    // 只记此刻仍脏的(选了「不保存」的):问的时候是干净的 / 已保存的若在下一轮框开着时又变脏,得再问(同面板内确认框的口径)。
    // 此刻已不只在本组的(框开着时移到别的组)不记:框可能因它离开而自动收起,用户没对它答过;之后移回本组照常再问
    const exclusiveNow = new Set(exclusiveDocsOf(groupId));
    for (const id of dirtyDocs(ids)) if (exclusiveNow.has(id)) asked.add(id);
  }
}

/** 剔掉此刻不脏的。已问过的(答了「不保存」之后在别处被保存):之后再变脏是没问过的修改,要再问(同面板内确认框)。 */
function pruneClean(ids: Set<string>): void {
  const dirty = new Set(dirtyDocs([...ids]));
  for (const id of ids) if (!dirty.has(id)) ids.delete(id);
}

/** ids 里脏的文档(未上抛的输入先进 store;只按指纹算脏的图片 tab 不算,同关组守卫)。 */
function dirtyDocs(ids: readonly string[]): string[] {
  flushEditorWriteBacks(ids);
  const tabs = useEditorStore.getState().tabs;
  return ids.filter((id) => tabs.some((t) => t.id === id && t.dirty && !holdsImageFingerprint(t)));
}



/**
 * 编辑器组 dock 面板的关闭守卫(dock tab × / 中键 / 面板菜单关闭 / ⌘W 关空组等所有 api.close 入口):多个组时,只在本组打开的文档里
 * 有脏的 → 经本组面板确认(保存 / 不保存 / 取消,多个合并一个框;VSCode 关闭含脏编辑器的组逐个确认,这里按用户选定合并);确认通过 →
 * 面板移除时这些文档全部关闭(「不保存」的可在重新打开后 ⌘Z 找回);取消 / 保存失败 → 组不关。唯一的组(文档保留)、组已不在 store
 *(组随最后一个 tab 关闭后关面板)、没有脏文档 → 直接放行。BDD: src/__tests__/editor-groups/(close-dirty-group)
 */
export function editorGroupCloseGuard(groupId: string): boolean | Promise<boolean> {
  const s = useEditorStore.getState();
  if (!editorGroupIdsOf(s).includes(groupId) || editorGroupIdsOf(s).length < 2) return true;
  const ids = exclusiveDocsOf(groupId);
  flushEditorWriteBacks(ids);
  const tabs = useEditorStore.getState().tabs;
  const anyDirty = ids.some((id) => tabs.some((t) => t.id === id && t.dirty && !holdsImageFingerprint(t)));
  const actions = panelActionsOf(groupId);
  if (!anyDirty || !actions) return true;
  // 有没保存成的 → 组不关(VSCode editorGroupView 关组时仍脏的编辑器否决关闭);另存成新 id 的随组关闭
  return confirmExclusiveDocs(groupId, actions).then((ok) => {
    if (ok) markEditorGroupCloseApproved(groupId);
    return ok;
  });
}

/**
 * 关闭编辑器组(VSCode workbench.action.closeEditorsAndGroup,命令面板「关闭编辑器组」):关闭组内全部编辑器(含固定的),组变空后关闭;
 * 只在本组打开的脏文档先确认(同 dock tab ×);取消 → 不动。唯一的组 → 只关闭其编辑器(组保留,同 VSCode)。
 * 缺省组被设置页等挡住 → no-op(同 closeActiveGroupEditors)。
 */
export async function closeEditorGroup(groupId: string | undefined = visibleCommandEditorGroupId()): Promise<void> {
  if (groupId === undefined) return;
  const ids = groupTabsOf(useEditorStore.getState(), groupId).map((t) => t.id);
  if (ids.length === 0) {
    // 空组:直接关它的面板(多个组时;唯一的空组保留)
    if (editorGroupIdsOf(useEditorStore.getState()).length > 1) getDockApi()?.getPanel(groupId)?.api.close();
    return;
  }
  const actions = panelActionsOf(groupId);
  if (actions) {
    if (!(await confirmExclusiveDocs(groupId, actions))) return;
    // 确认框开着时该组已不在(tab 都被移走 / 关掉)→ 无事可做;否则单组模式下 closeTab 不看组,会关掉剩下那个组里的同名文档
    if (!editorGroupIdsOf(useEditorStore.getState()).includes(groupId)) return;
  }
  // 按此刻组里的关(VSCode 确认后重新取):无标题另存后换了 id、确认框开着时组里新来了 tab(脏且只在本组的已被问到)
  closeEditorsConfirmed([{ groupId, ids: groupTabsOf(useEditorStore.getState(), groupId).map((t) => t.id) }]);
}

/** 「全部关闭」此刻的计划:各组要关的 tab(plan)与随之关闭的文档(closing:它所在的每个组都要关掉它;在某组固定的仍留着)。 */
function closeAllPlan(includeSticky: boolean): { plan: { groupId: string; ids: string[] }[]; closing: string[] } {
  const s = useEditorStore.getState();
  const plan = editorGroupsOf(s).map((g) => {
    const sticky = includeSticky ? [] : groupStickyTabsOf(s, g.id);
    return { groupId: g.id, ids: g.tabIds.filter((id) => !sticky.includes(id)) };
  });
  const remaining = new Set<string>();
  for (const g of editorGroupsOf(s)) {
    const closingHere = plan.find((p) => p.groupId === g.id)?.ids ?? [];
    for (const id of g.tabIds) if (!closingHere.includes(id)) remaining.add(id);
  }
  return { plan, closing: [...new Set(plan.flatMap((p) => p.ids))].filter((id) => !remaining.has(id)) };
}

/**
 * 全部关闭(VSCode closeAllEditors:各组里除固定外的编辑器;closeAllGroups:全部编辑器含固定的,随后空组关闭):随之关闭的脏文档
 * 合并成一个确认框(VSCode AbstractCloseAllAction 跨组只问一次),取消 → 都不关。确认框在触发窗口的编辑器组面板里。
 */
export async function closeAllEditors(includeSticky: boolean): Promise<void> {
  const asked = new Set<string>();
  // 选了保存但没保存成的(另存后的新 id):留下(VSCode 关全部后再为仍脏的单独确认;这里留着、失败已提示)
  const keep = new Set<string>();
  // 确认框开着时计划可能变了(在别的组固定着的共有脏文档离开了那个组 → 变成随之关闭;tab 被固定 / 另存后换了 id)→ 每轮按此刻
  // 的状态重算;有没问过的脏文档就再问一次(否则它没被问到就关掉),直到没有 —— 最后按此刻的计划关(VSCode 同:确认后重新取)。
  for (let first = true; ; first = false) {
    pruneClean(asked);
    const { plan, closing } = closeAllPlan(includeSticky);
    const unasked = closing.filter((id) => !asked.has(id) && !keep.has(id));
    // 再问只列脏的
    const fresh = first ? unasked : dirtyDocs(unasked);
    const gid = commandEditorGroupId();
    const actions = (gid === undefined ? undefined : panelActionsOf(gid)) ?? recentPanelActions();
    // 上一轮有没保存成的 → 面板里可能还开着覆盖 / 写保护确认框:不再叠一个框,没问过的脏文档留下(同面板内「迟到的只留下」)
    const leave = keep.size > 0 ? fresh : [];
    if (!actions || fresh.length === 0 || leave.length > 0) {
      const rest = plan.map((p) => ({ groupId: p.groupId, ids: p.ids.filter((id) => !keep.has(id) && !leave.includes(id)) }));
      // 可关的 tab 都是在别的组里固定着的文档(文档不随之关闭、不必确认)时照样关掉这些 tab;此前整条命令什么也不做
      if (rest.some((p) => p.ids.length > 0)) closeEditorsConfirmed(rest);
      if (includeSticky) removeEmptyEditorGroups();
      return;
    }
    const outcome = await actions.confirmCloseDocs(fresh);
    if (outcome === false) return;
    // 只记此刻仍脏的,理由同 confirmExclusiveDocs
    for (const id of dirtyDocs(fresh)) asked.add(id);
    if (outcome !== true) for (const id of outcome.keep) keep.add(id);
  }
}

/**
 * 「关闭所有编辑器组」收尾:移除空组(本就为空的也算;关闭时变空的已由 commitGroups 移除),只剩一个组 —— 全空时留活动组(同
 * commitGroups 的约定)。VSCode CloseAllEditorGroupsAction.doCloseAll 关完后对每个 count === 0 的组 removeGroup。组面板随 store
 * 移除而关闭(editor-groups-dock-sync)。
 */
function removeEmptyEditorGroups(): void {
  const s = useEditorStore.getState();
  const groups = editorGroupsOf(s);
  const empty = groups.filter((g) => g.tabIds.length === 0).map((g) => g.id);
  const keep = empty.length === groups.length ? (empty.includes(s.activeGroupId) ? s.activeGroupId : empty[0]) : undefined;
  for (const id of empty) if (id !== keep) useEditorStore.getState().removeGroup(id, 'none');
}

/**
 * 已确认后按组关闭(逐个 closeTab:入最近关闭栈、「不保存」的留撤销历史)。关闭前焦点在某个编辑器组里或已丢失 → 之后焦点
 * 交给活动编辑器组(同 EditorPanel closeTabs):有活动 tab → 它的编辑器;组已空 → 空编辑器组根(不随卸载的编辑区掉到 body);
 * 组随关闭被移除时活动组已回落到最近使用的组。焦点在别处(终端 / Explorer)不动。BDD: src/__tests__/focus-after-close/
 */
function closeEditorsConfirmed(plan: readonly { readonly groupId: string; readonly ids: readonly string[] }[]): void {
  const doc = getCommandDocument();
  const refocus = focusWithinOrLost(doc, null) || doc.activeElement?.closest('[data-editor-panel-root]') != null;
  for (const { groupId, ids } of plan) {
    // 组内活动的最后关(同 EditorPanel closeTabs,见 activeClosedLast)
    for (const id of activeClosedLast(ids, groupActiveTabIdOf(useEditorStore.getState(), groupId))) {
      useEditorStore.getState().closeTab(id, groupId);
    }
  }
  if (refocus) focusActiveEditorGroup(doc);
}

/**
 * 关闭后把焦点交给活动编辑器组(关闭所有编辑器 / 组随最后一个 tab 关闭回落到最近使用的组共用):有活动 tab → 它的编辑器;
 * 组已空 → 空编辑器组根(不随卸载的编辑区掉到 body);该 dock 组正显示别的面板 → 不切走,焦点交给它。
 * 活动编辑器组在别的窗口(最近使用的组在 popout 子窗 / 主窗)→ 焦点留在触发关闭的窗口 doc(VSCode:每个窗口各有编辑器部件,
 * 关闭编辑器不把焦点交给别的窗口):本窗口的活动 dock 面板,主窗没有面板时是空态;不对另一个窗口的元素 focus(那个窗口未激活,
 * 键入丢失)。触发关闭的子窗随这次关闭整个关掉(子窗组里只剩已关掉的编辑器组)/ 已不在 → 不算「另一个窗口」:同 VSCode
 * auxiliaryEditorPart doRemoveLastGroup,激活并聚焦最近使用的组(主窗随子窗关闭获得系统焦点)。BDD: src/__tests__/focus-after-close/
 */
export function focusActiveEditorGroup(doc: Document): void {
  const s = useEditorStore.getState();
  const gid = s.activeGroupId;
  const active = groupActiveTabIdOf(s, gid);
  const api = getDockApi();
  const panel = api?.getPanel(gid);
  const closedGroupPanel = (p: IDockviewPanel): boolean => isEditorGroupId(p.id) && !editorGroupIdsOf(useEditorStore.getState()).includes(p.id);
  const popout = api && doc !== document ? popoutGroupOfDocument(api, doc) : undefined;
  const windowGone = doc !== document && (!popout || popout.panels.every(closedGroupPanel));
  if (api && panel && !windowGone) {
    const sameWindow = popout ? panel.group === popout : doc === document && panel.api.location.type !== 'popout';
    if (!sameWindow) {
      // 被关的组要等关闭动画(EXIT_DURATION_MS)结束才从 dock 移除、主窗空态随后才渲染:逐帧等到 dock 里没有已关掉的编辑器组面板、
      // 且焦点给得出去;按时间限时(不按帧数:高刷新率 / 不限帧率时帧数先于动画耗尽)。其间焦点已不在丢失状态(用户点了别处)就不管。
      const deadline = performance.now() + EXIT_DURATION_MS + 500;
      const attempt = (): void => {
        if (!focusWithinOrLost(doc, null)) return;
        const stale = api.panels.some(closedGroupPanel);
        const own = doc === document ? undefined : activePanelInDocument(api, doc);
        const done = !stale && (doc === document ? focusWorkbenchPart('dock', doc) : own !== undefined && focusPanelContent(own.api));
        if (!done && performance.now() < deadline) requestAnimationFrame(attempt);
      };
      requestAnimationFrame(attempt);
      return;
    }
  }
  // 先激活它的 dock 面板(否则随后 dock 移除被关的组时才把它设为活动面板、重挂内容,刚给的焦点掉到 body);该 dock 组正显示
  // 别的面板(终端 / 设置页)时不切走,焦点交给它(同 closeTabs)。
  const shown = panel ? activateGroupKeepingShown(panel) : undefined;
  if (shown && shown !== panel) focusDockPanelSoon(shown, () => shown.api.isActive);
  else if (active !== null) requestEditorFocus(active, gid);
  else if (panel) {
    // 下一帧(同 requestEditorFocus):被关编辑器的可编辑区此时已卸载,落点是空编辑器组根。
    requestAnimationFrame(() => {
      if (panel.api.isActive) focusPanelContent(panel.api);
    });
  }
}

/** 复制活动文件的路径(relative:相对工作区根,同 tab 右键「复制相对路径」)。 */
function copyActiveFilePath(relative: boolean): void {
  const tab = activeGroupTab();
  if (!tab || isUntitledPath(tab.filePath)) return; // 无标题文件没有路径
  const root = useWorkspaceStore.getState().root;
  const text = relative && root !== null ? stripRootPrefix(root, tab.filePath) : tab.filePath;
  void copyToClipboardOrNotify(text, t('panels.explorer.copy_path_failed'));
}

/**
 * 复制路径 / 复制相对路径的默认键(VSCode fileCommands.ts COPY_PATH_COMMAND_ID / COPY_RELATIVE_PATH_COMMAND_ID):
 * - 编辑器之外(when !editorFocus):mac ⌥⌘C / ⇧⌥⌘C,Linux Ctrl+Alt+C / Ctrl+Shift+Alt+C;Windows 复制路径 Shift+Alt+C(编辑器里也是,
 *   VSCode 两条规则同键 → 不带条件),复制相对路径是和弦 Ctrl+K Ctrl+Shift+C(不支持和弦 → 不给默认键)。
 * - 编辑器里 mac / Linux 是和弦 ⌘K ⌥⌘C / ⌘K ⇧⌥⌘C(不支持 → 编辑器里不响应;⌥⌘C 留给查找的区分大小写)。
 * 终端里只有带 ⌘ 的按键让出(VSCode commandsToSkipShell 默认列表不含这两条,见 terminal-hotkeys TERMINAL_KEPT_COMMAND_IDS)。
 * BDD: src/__tests__/explorer-commands/
 */
export function copyPathCommandKeys(
  platform: Platform,
  windows: boolean,
): Record<'copyFilePath' | 'copyRelativeFilePath', Pick<CommandSpec, 'id' | 'hotkey' | 'when'>> {
  if (platform !== 'mac' && windows) {
    return {
      copyFilePath: { id: COPY_FILE_PATH_COMMAND_ID, hotkey: 'shift+alt+c' },
      copyRelativeFilePath: { id: COPY_RELATIVE_FILE_PATH_COMMAND_ID },
    };
  }
  return {
    copyFilePath: { id: COPY_FILE_PATH_COMMAND_ID, hotkey: 'mod+alt+c', when: '!editorFocus' },
    copyRelativeFilePath: { id: COPY_RELATIVE_FILE_PATH_COMMAND_ID, hotkey: 'mod+shift+alt+c', when: '!editorFocus' },
  };
}

/** 资源管理器文件树获焦 → 复制其焦点项 / 多选项(同右键菜单);否则复制活动文件(VSCode getMultiSelectedResources)。 */
function copyFocusedPath(relative: boolean): void {
  if (isExplorerTreeFocused(getCommandDocument())) requestExplorer({ kind: 'copyPath', relative });
  else copyActiveFilePath(relative);
}

/** 在系统文件管理器中显示活动文件(文件已删除的 orphaned tab 无处可显示 → no-op)。 */
function revealActiveFile(): void {
  const tab = activeGroupTab();
  if (tab && tab.orphaned !== true && !isUntitledPath(tab.filePath)) void revealPathOrNotify(tab.filePath);
}

/**
 * 在编辑器组(缺省触发窗口的编辑器组)内切到相邻文件 tab(首尾相接)并聚焦它的编辑器(VSCode nextEditorInGroup / previousEditorInGroup;
 * 打开时不带 preserveFocus,焦点随之进编辑器);组内 tab 数 < 2 → no-op。
 */
export function openAdjacentEditorInGroup(delta: 1 | -1, groupId?: string): void {
  const gid = groupId ?? visibleCommandEditorGroupId();
  if (gid === undefined) return;
  const s = useEditorStore.getState();
  const tabs = groupTabsOf(s, gid);
  if (tabs.length < 2) return;
  const activeTabId = groupActiveTabIdOf(s, gid);
  const index = activeTabId === null ? -1 : findEditorTabIndexById(tabs, activeTabId);
  const from = index < 0 ? (delta > 0 ? -1 : 0) : index;
  const next = tabs[(from + delta + tabs.length) % tabs.length]!.id;
  s.switchTab(next, { groupId: gid });
  requestEditorFocus(next, gid);
}

/**
 * 下一个 / 上一个编辑器(VSCode nextEditor / previousEditor):组内切到相邻 tab;已在组尾(组首)→ 所在窗口按空间顺序的下一个(上一个)
 * 非空组的第一个(最后一个)编辑器,首尾相接(只有一个非空组时即组内循环)。焦点随之进编辑器。
 */
export function openAdjacentEditor(delta: 1 | -1, groupId?: string): void {
  const gid = groupId ?? visibleCommandEditorGroupId();
  if (gid === undefined) return;
  const s = useEditorStore.getState();
  const tabs = groupTabsOf(s, gid);
  const activeTabId = groupActiveTabIdOf(s, gid);
  const index = activeTabId === null ? -1 : findEditorTabIndexById(tabs, activeTabId);
  const inGroup = index < 0 ? (delta > 0 ? 0 : tabs.length - 1) : index + delta;
  const nextInGroup = tabs[inGroup];
  if (nextInGroup) {
    s.switchTab(nextInGroup.id, { groupId: gid });
    requestEditorFocus(nextInGroup.id, gid);
    return;
  }
  const order = editorGroupsInWindow(gid);
  const at = order.indexOf(gid);
  for (let step = 1; step <= order.length; step++) {
    const target = order[(((at + delta * step) % order.length) + order.length) % order.length]!;
    const targetTabs = groupTabsOf(s, target);
    if (targetTabs.length === 0) continue;
    const next = targetTabs[delta > 0 ? 0 : targetTabs.length - 1]!.id;
    if (target === gid && next === activeTabId) return;
    openEditorInGroup(target, next);
    return;
  }
}

/** 按序号打开触发窗口的编辑器组里第 n 个(1 起)编辑器;n = Infinity → 最后一个。不存在 → no-op。 */
export function openEditorAtIndex(n: number): void {
  const gid = visibleCommandEditorGroupId();
  if (gid === undefined) return;
  const tabs = groupTabsOf(useEditorStore.getState(), gid);
  const tab = n === Infinity ? tabs.at(-1) : tabs[n - 1];
  if (tab) openEditorInGroup(gid, tab.id);
}

/** 固定 / 取消固定触发窗口的编辑器组的活动编辑器。 */
function setActiveEditorSticky(sticky: boolean): void {
  // 组被设置页 / 冲突比较页挡住时不动(此前固定的是看不见的那个文件,并改了它的位置)
  const gid = visibleCommandEditorGroupId();
  if (gid === undefined) return;
  const s = useEditorStore.getState();
  const id = groupActiveTabIdOf(s, gid);
  if (id === null) return;
  if (sticky) s.pinEditor(id, gid);
  else s.unpinEditor(id, gid);
}

export const CLOSE_OTHER_EDITORS_COMMAND_ID = 'workbench.action.closeOtherEditors';

/**
 * 组内关闭类命令(VSCode 同名;tab 右键「关闭其他 / 关闭右侧 / 关闭已保存 / 全部关闭」)。默认键只有「关闭其他」mac ⌥⌘T(VSCode
 * editorCommands CLOSE_OTHER_EDITORS_IN_GROUP_COMMAND_ID `mac: { primary: CtrlCmd | Alt | KeyT }`,其它平台无);其余是和弦或无键。
 */
const CLOSE_GROUP_EDITORS_COMMANDS: readonly {
  id: string;
  kind: TabCloseKind;
  title: string;
  titleKey: string;
  macHotkey?: string;
}[] = [
  {
    id: CLOSE_OTHER_EDITORS_COMMAND_ID,
    kind: 'others',
    title: 'Close Other Editors in Group',
    titleKey: 'commands.editor.close_others.title',
    macHotkey: 'mod+alt+t',
  },
  {
    id: 'workbench.action.closeEditorsToTheRight',
    kind: 'right',
    title: 'Close Editors to the Right in Group',
    titleKey: 'commands.editor.close_right.title',
  },
  {
    id: 'workbench.action.closeUnmodifiedEditors',
    kind: 'saved',
    title: 'Close Saved Editors in Group',
    titleKey: 'commands.editor.close_saved.title',
  },
  {
    id: 'workbench.action.closeEditorsInGroup',
    kind: 'all',
    title: 'Close All Editors in Group',
    titleKey: 'commands.editor.close_all.title',
  },
];

/** Markdown 编辑 / 源码 / 预览模式(编辑器的模式切换控件同一动作)。 */
const MARKDOWN_MODE_COMMANDS: readonly { id: string; mode: EditorMode; title: string; titleKey: string }[] = [
  { id: 'markdown.switchToEditMode', mode: 'edit', title: 'Switch to Edit Mode', titleKey: 'commands.markdown.edit_mode.title' },
  {
    id: 'markdown.switchToSourceMode',
    mode: 'source',
    title: 'Switch to Source Mode',
    titleKey: 'commands.markdown.source_mode.title',
  },
  {
    id: 'markdown.switchToPreviewMode',
    mode: 'preview',
    title: 'Switch to Preview Mode',
    titleKey: 'commands.markdown.preview_mode.title',
  },
];

/**
 * 命令 spec(EditorPlugin 注册)。下一个 / 上一个编辑器的默认键按平台对齐 VSCode:
 * mac ⌥⌘→ / ⌥⌘←,其它 Ctrl+PageDown / Ctrl+PageUp。
 */
export function editorCommandSpecs(platform: Platform, windows: boolean = isWindowsRuntime()): CommandSpec[] {
  const isMac = platform === 'mac';
  const navigationKeys = navigationCommandHotkeys(isMac);
  return [
    {
      ...CLOSE_ACTIVE_EDITOR_COMMAND,
      ...closeActiveEditorDefaultHotkeys(windows),
      title: 'Close Editor',
      titleKey: 'commands.editor.close.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: closeActiveEditor,
    },
    {
      ...SAVE_COMMAND,
      title: 'Save',
      titleKey: 'commands.file.save.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: saveActiveEditor,
    },
    {
      ...SAVE_AS_COMMAND,
      title: 'Save As…',
      titleKey: 'commands.file.save_as.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: saveActiveEditorAs,
    },
    {
      ...NEW_UNTITLED_FILE_COMMAND,
      title: 'New Untitled Text File',
      titleKey: 'commands.file.new_untitled.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: () => void newUntitledFile(commandEditorGroupId()),
    },
    {
      id: SAVE_ALL_COMMAND_ID,
      title: 'Save All',
      titleKey: 'commands.file.save_all.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      ...(isMac ? { hotkey: 'mod+alt+s' } : {}),
      fn: saveAllEditors,
    },
    {
      ...TOGGLE_WORD_WRAP_COMMAND,
      title: 'Toggle Word Wrap',
      titleKey: 'commands.editor.toggle_word_wrap.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: toggleWordWrap,
    },
    {
      ...REOPEN_CLOSED_EDITOR_COMMAND,
      title: 'Reopen Closed Editor',
      titleKey: 'commands.editor.reopen_closed.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => void reopenClosedEditor(),
    },
    {
      // VSCode 默认键 ⌘K Enter 是组合键,Continuo 不支持 → 无默认键(BDD: src/__tests__/editor-preview-tab/)
      id: KEEP_EDITOR_COMMAND_ID,
      title: 'Keep Editor',
      titleKey: 'commands.editor.keep.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: keepActiveEditor,
    },
    {
      id: REVERT_COMMAND_ID,
      title: 'Revert File',
      titleKey: 'commands.file.revert.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: revertActiveEditor,
    },
    {
      id: NEXT_EDITOR_COMMAND_ID,
      title: 'Open Next Editor',
      titleKey: 'commands.editor.next.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      hotkey: isMac ? 'mod+alt+right' : 'ctrl+pagedown',
      // VSCode mac 附加默认键 ⇧⌘](Windows / Linux 无)
      ...(isMac ? { secondaryHotkeys: ['mod+shift+]'] } : {}),
      fn: () => openAdjacentEditor(1),
    },
    {
      id: PREVIOUS_EDITOR_COMMAND_ID,
      title: 'Open Previous Editor',
      titleKey: 'commands.editor.previous.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      hotkey: isMac ? 'mod+alt+left' : 'ctrl+pageup',
      // VSCode mac 附加默认键 ⇧⌘[(Windows / Linux 无)
      ...(isMac ? { secondaryHotkeys: ['mod+shift+['] } : {}),
      fn: () => openAdjacentEditor(-1),
    },
    {
      ...RECENT_EDITOR_IN_GROUP_COMMAND,
      title: 'Open Previous Recently Used Editor in Group',
      titleKey: 'commands.editor.recent_in_group.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => openRecentlyUsedEditorInGroup(1),
    },
    {
      ...LEAST_RECENT_EDITOR_IN_GROUP_COMMAND,
      title: 'Open Least Recently Used Editor in Group',
      titleKey: 'commands.editor.least_recent_in_group.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => openRecentlyUsedEditorInGroup(-1),
    },
    {
      ...GOTO_LINE_COMMAND,
      title: 'Go to Line/Column…',
      titleKey: 'commands.editor.goto_line.title',
      // 无分类(VSCode GotoLineAction / 下面四条同:命令面板不带「View:」前缀)
      fn: openGotoLine,
    },
    {
      ...GOTO_SYMBOL_COMMAND,
      title: 'Go to Symbol in Editor…',
      titleKey: 'commands.editor.goto_symbol.title',
      fn: openGotoSymbol,
    },
    {
      id: SHOW_ALL_SYMBOLS_COMMAND_ID,
      title: 'Go to Symbol in Workspace…',
      titleKey: 'commands.editor.show_all_symbols.title',
      fn: openWorkspaceSymbols,
    },
    {
      id: NAVIGATE_BACK_COMMAND_ID,
      title: 'Go Back',
      titleKey: 'commands.editor.navigate_back.title',
      hotkey: navigationKeys.back,
      fn: () => void navigateBack(),
    },
    {
      id: NAVIGATE_FORWARD_COMMAND_ID,
      title: 'Go Forward',
      titleKey: 'commands.editor.navigate_forward.title',
      hotkey: navigationKeys.forward,
      fn: () => void navigateForward(),
    },
    {
      ...SPLIT_EDITOR_COMMAND,
      title: 'Split Editor',
      titleKey: 'commands.editor.split.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => void splitEditor('right'),
    },
    {
      id: SPLIT_EDITOR_DOWN_COMMAND_ID,
      title: 'Split Editor Down',
      titleKey: 'commands.editor.split_down.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => void splitEditor('down'),
    },
    ...CLOSE_GROUP_EDITORS_COMMANDS.map(
      (c): CommandSpec => ({
        id: c.id,
        ...(isMac && c.macHotkey !== undefined ? { hotkey: c.macHotkey } : {}),
        title: c.title,
        titleKey: c.titleKey,
        category: 'View',
        categoryKey: 'commands.view.category',
        fn: () => closeActiveGroupEditors(c.kind),
      }),
    ),
    {
      ...copyPathCommandKeys(platform, windows).copyFilePath,
      title: 'Copy Path of Active File',
      titleKey: 'commands.file.copy_path.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: () => copyFocusedPath(false),
    },
    {
      ...copyPathCommandKeys(platform, windows).copyRelativeFilePath,
      title: 'Copy Relative Path of Active File',
      titleKey: 'commands.file.copy_relative_path.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: () => copyFocusedPath(true),
    },
    // VSCode ShowActiveFileInExplorer(f1,无默认键):在资源管理器视图里展开、选中并聚焦活动文件。BDD: src/__tests__/explorer-commands/
    {
      id: SHOW_ACTIVE_FILE_IN_EXPLORER_COMMAND_ID,
      title: 'Reveal Active File in Explorer View',
      titleKey: 'commands.file.show_active_file_in_explorer.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: () => {
        const tab = activeGroupTab();
        if (tab) revealInExplorerView(tab.filePath);
      },
    },
    {
      id: 'revealFileInOS',
      title: 'Reveal Active File in Finder',
      // Windows「在文件资源管理器中显示」、Linux「打开所在的文件夹」(VSCode REVEAL_IN_OS_LABEL)
      titleKey: osVariantKey('commands.file.reveal.title'),
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: revealActiveFile,
    },
    ...MARKDOWN_MODE_COMMANDS.map(
      (c): CommandSpec => ({
        id: c.id,
        title: c.title,
        titleKey: c.titleKey,
        category: 'Markdown',
        categoryKey: 'commands.markdown.category',
        fn: () => switchMarkdownMode(() => c.mode),
      }),
    ),
    {
      ...MARKDOWN_TOGGLE_PREVIEW_COMMAND,
      title: 'Toggle Preview',
      titleKey: 'commands.markdown.toggle_preview.title',
      category: 'Markdown',
      categoryKey: 'commands.markdown.category',
      when: 'markdownEditorFocus',
      fn: toggleMarkdownPreview,
    },
    {
      id: REOPEN_SVG_AS_TEXT_COMMAND_ID,
      title: 'Reopen as Source Text',
      titleKey: 'commands.image_preview.reopen_as_text.title',
      category: 'Image Preview',
      categoryKey: 'commands.image_preview.category',
      precondition: () => activeSvgShownAsText(false),
      fn: () => reopenSvgAs(true),
    },
    {
      id: REOPEN_SVG_AS_PREVIEW_COMMAND_ID,
      title: 'Reopen as Image Preview',
      titleKey: 'commands.image_preview.reopen_as_preview.title',
      category: 'Image Preview',
      categoryKey: 'commands.image_preview.category',
      precondition: () => activeSvgShownAsText(true),
      fn: () => reopenSvgAs(false),
    },
    {
      id: FIND_ALL_FILE_REFERENCES_COMMAND_ID,
      title: 'Find File References',
      titleKey: 'commands.markdown.find_file_references.title',
      category: 'Markdown',
      categoryKey: 'commands.markdown.category',
      precondition: () => {
        const path = activeEditorFilePath();
        return path !== null && supportsFileReferences(path);
      },
      fn: () => {
        const path = activeEditorFilePath();
        if (path !== null && supportsFileReferences(path)) void findFileReferences(path);
      },
    },
    ...FOCUS_EDITOR_GROUP_COMMANDS.map(
      (c): CommandSpec => ({
        id: c.id,
        hotkey: c.hotkey,
        title: c.title,
        titleKey: `commands.editor.focus_group_${c.index}.title`,
        category: 'View',
        categoryKey: 'commands.view.category',
        fn: () => focusEditorGroup(c.index),
      }),
    ),
    {
      id: NEXT_EDITOR_IN_GROUP_COMMAND_ID,
      title: 'Open Next Editor in Group',
      titleKey: 'commands.editor.next_in_group.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => openAdjacentEditorInGroup(1),
    },
    {
      id: PREVIOUS_EDITOR_IN_GROUP_COMMAND_ID,
      title: 'Open Previous Editor in Group',
      titleKey: 'commands.editor.previous_in_group.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => openAdjacentEditorInGroup(-1),
    },
    ...openEditorAtIndexCommands(isMac).map(
      (c): CommandSpec => ({
        id: c.id,
        hotkey: c.hotkey,
        title: `Open Editor at Index ${c.index}`,
        titleKey: `commands.editor.open_at_index_${c.index}.title`,
        category: 'View',
        categoryKey: 'commands.view.category',
        fn: () => openEditorAtIndex(c.index),
      }),
    ),
    {
      id: LAST_EDITOR_IN_GROUP_COMMAND_ID,
      title: 'Open Last Editor in Group',
      titleKey: 'commands.editor.last_in_group.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      hotkey: isMac ? 'ctrl+0' : 'alt+0',
      // VSCode secondary 所有平台 CtrlCmd+9(mac ⌘9 / Win·Linux Ctrl+9)
      secondaryHotkeys: ['mod+9'],
      fn: () => openEditorAtIndex(Infinity),
    },
    ...moveEditorCommands(isMac).map(
      (c): CommandSpec => ({
        id: c.id,
        ...(c.hotkey === undefined ? {} : { hotkey: c.hotkey }),
        title: c.title,
        titleKey: c.titleKey,
        category: 'View',
        categoryKey: 'commands.view.category',
        fn: () => void moveEditor(c.to),
      }),
    ),
    {
      id: PIN_EDITOR_COMMAND_ID,
      title: 'Pin Editor',
      titleKey: 'commands.editor.pin.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => setActiveEditorSticky(true),
    },
    {
      id: UNPIN_EDITOR_COMMAND_ID,
      title: 'Unpin Editor',
      titleKey: 'commands.editor.unpin.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => setActiveEditorSticky(false),
    },
    {
      // VSCode 默认键 ⌘K ⌘W 是和弦,不支持 → 无默认键;closeAllGroups(⌘K ⇧⌘W)同
      id: 'workbench.action.closeAllEditors',
      title: 'Close All Editors',
      titleKey: 'commands.editor.close_all_editors.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => void closeAllEditors(false),
    },
    {
      id: 'workbench.action.closeAllGroups',
      title: 'Close All Editor Groups',
      titleKey: 'commands.editor.close_all_groups.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => void closeAllEditors(true),
    },
    {
      id: 'workbench.action.closeEditorsAndGroup',
      title: 'Close Editor Group',
      titleKey: 'commands.editor.close_group.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => void closeEditorGroup(),
    },
    {
      id: 'workbench.action.joinTwoGroups',
      title: 'Join Editor Group with Next Group',
      titleKey: 'commands.editor.join_two_groups.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => joinEditorGroups(false),
    },
    {
      id: 'workbench.action.joinAllGroups',
      title: 'Join All Editor Groups',
      titleKey: 'commands.editor.join_all_groups.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => joinEditorGroups(true),
    },
  ];
}
