// 在终端中运行所选文本 / 活动文件(VSCode workbench.action.terminal.runSelectedText / runActiveFile,
// src/vs/workbench/contrib/terminal/browser/terminalActions.ts):
// - 所选文本:触发窗口活动编辑器的主选区;选区为空 → 光标所在行(去首尾空白)。Markdown 编辑模式(Milkdown)取 ProseMirror
//   选区的纯文本 / 光标所在行(markdown-selection-registry 的近似)。冲突比较差异 tab 活动 → 其「你的版本」一侧;编辑器组被
//   设置页 / 欢迎页等编辑器区面板挡住 → 不执行,被终端 / 输出挡住 → 照常作用于该组。终端程序开了 bracketed paste 时包上
//   `\x1b[200~ … \x1b[201~`(多行作为一次粘贴,不被逐行执行),换行统一成回车,末尾不是回车就补一个(= 执行)。
// - 活动文件:活动编辑器的文件路径按该终端 shell 的引号规则引用后发送并回车(VSCode sendPath:只发路径,不经 bracketed
//   paste;PowerShell 前加调用运算符 `&`;脏文件不先保存,运行磁盘上的版本);含控制字符等无法安全引用的路径 → 提示;无标题(未落盘)→ 提示「只能在终端中运行磁盘上的文件」。
// - 「活动终端」= 触发窗口最近使用的、仍在运行的终端;没有 → 主窗的;主窗也没有 → 任一 popout 子窗里最近使用的(VSCode
//   getActiveOrCreateInstance 取全局活动终端,不分窗口);都没有 → 新建一个(createUserTerminal)。
//   已有终端在其组里露出但不抢焦点、不换活动组(VSCode revealActiveTerminal(preserveFocus) / showPanel());与活动编辑器同组时
//   不切过去(不盖住编辑器)。
// - 写入走终端既有写入通道 coApi.terminal.write(与拖放路径同一 IPC,会话只允许本窗口、单次 ≤ 2MB):超过单次上限切成块数组
//   一次 IPC 发出,main 在同一次调用里按序写完(VSCode sendText 整段一次写入:期间用户在终端打的字只排在整段之后,不插进
//   粘贴内容 / 行首);每块 ≤ 上限,不切开代理对与 bracketed paste 标记,标记只包整体一次;超过块数上限(≈ 64MB)→ 提示,不写
//   (所选文本在取 / 建终端之前按最坏情况判,超限不新建终端)。
// BDD: src/__tests__/terminal-run-in-terminal/

import type { IDockviewPanel } from 'dockview-react';
import type { EditorView } from '@codemirror/view';
import { coApi } from '@/lib/co-api';
import { notify } from '@/notifications/notify';
import { t } from '@/i18n';
import { quoteDropPaths } from '@/lib/terminal-drop-quote';
import { TERMINAL_PANEL_TYPE } from '@/panels/Terminal/constants';
import { readTerminalPanelBracketedPasteMode } from '@/panels/Terminal/terminal-panel-handles';
import { commandEditorGroupId, isEditorGroupCoveredByEditorArea } from '@/panels/Editor/editor-groups-actions';
import { conflictDiffMineViewOf } from '@/panels/Editor/conflict-diff-mine-view';
import { conflictDiffParamsOf } from '@/panels/Editor/conflict-diff-constants';
import { groupActiveTabIdOf, liveEditorViewOf, useEditorStore } from '@/stores/editor.store';
import { getIndexedTerminalSessionById, getShellFamily, useTerminalStore } from '@/stores/terminal.store';
import { isUntitledPath } from '../../../electron/shared/untitled';
import { TERMINAL_WRITE_MAX_BYTES, TERMINAL_WRITE_MAX_CHUNKS } from '../../../electron/shared/terminal-session-limits';
import { utf8BytesExceed } from '../../../electron/shared/utf8-byte-length';
import { markdownSelectionTextOf } from '@/panels/Editor/markdown-selection-registry';
import { getDockApi } from './dock-api-ref';
import { activePanelInDocument, mostRecentPanel, mostRecentPanelInDocument } from './group-mru';
import { getCommandDocument } from './popout-documents';
import { createUserTerminal } from './create-user-terminal';
import { sessionIdFromPanel } from './terminal-panel-id';

export const TERMINAL_RUN_SELECTED_TEXT_COMMAND_ID = 'workbench.action.terminal.runSelectedText';
export const TERMINAL_RUN_ACTIVE_FILE_COMMAND_ID = 'workbench.action.terminal.runActiveFile';

/**
 * 发往终端的数据(Ported from microsoft/vscode TerminalInstance.sendText,MIT,© Microsoft Corporation;see
 * LICENSE-3RD-PARTY.md):bracketed → 包粘贴标记;`\r?\n` → `\r`(= 回车键);execute 且末尾不是 `\r` → 补 `\r`。
 */
export function prepareTerminalSendText(text: string, execute: boolean, bracketed: boolean): string {
  let data = bracketed ? `\x1b[200~${text}\x1b[201~` : text;
  data = data.replace(/\r?\n/g, '\r');
  if (execute && !data.endsWith('\r')) data += '\r';
  return data;
}

const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';

/**
 * 把发往终端的数据切成按顺序写入的块,每块 UTF-8 字节数 ≤ maxBytes(terminal:write 单次上限):只在码点边界切(代理对
 * 不拆开,否则两半各编码成 U+FFFD),bracketed paste 标记整体留在一块里。不超限 → 原样一块。
 */
export function chunkTerminalWrite(data: string, maxBytes: number = TERMINAL_WRITE_MAX_BYTES): string[] {
  if (!utf8BytesExceed(data, maxBytes)) return [data];
  const chunks: string[] = [];
  let start = 0;
  let bytes = 0;
  for (let i = 0; i < data.length; ) {
    const c = data.charCodeAt(i);
    let units = 1;
    let size: number;
    if (c === 0x1b && (data.startsWith(PASTE_START, i) || data.startsWith(PASTE_END, i))) {
      units = PASTE_START.length;
      size = units;
    } else if (c < 0x80) size = 1;
    else if (c < 0x800) size = 2;
    else if (c >= 0xd800 && c <= 0xdbff && (data.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      units = 2;
      size = 4;
    } else size = 3; // 其它 BMP 字符;lone surrogate 同 main 按 U+FFFD 计
    if (bytes + size > maxBytes && i > start) {
      chunks.push(data.slice(start, i));
      start = i;
      bytes = 0;
    }
    bytes += size;
    i += units;
  }
  chunks.push(data.slice(start));
  return chunks;
}

interface RunTarget {
  /** 终端面板(新建时为 null:面板尚未挂载)。 */
  readonly panel: IDockviewPanel | null;
  readonly sessionId: string;
}

const isRunningTerminalPanel = (panel: IDockviewPanel): boolean => {
  if (panel.view?.contentComponent !== TERMINAL_PANEL_TYPE) return false;
  const id = sessionIdFromPanel(panel);
  if (!id) return false;
  // VSCode getActiveOrCreateInstance({ acceptsInput: true }):已退出(保留快照)的终端不接受输入
  return getIndexedTerminalSessionById(useTerminalStore.getState().sessions, id)?.exitCode === null;
};

/**
 * 触发窗口最近使用的运行中终端(没有 → 主窗的 → 任一窗口最近使用的,即 popout 子窗里的);都没有 → 新建。新建失败 → null
 *(createUserTerminal 已提示)。
 */
async function activeOrCreateTerminal(): Promise<RunTarget | null> {
  const api = getDockApi();
  const doc = getCommandDocument();
  const panel =
    api &&
    (mostRecentPanelInDocument(api, doc, isRunningTerminalPanel) ??
      (doc !== document ? mostRecentPanelInDocument(api, document, isRunningTerminalPanel) : undefined) ??
      mostRecentPanel(api, isRunningTerminalPanel));
  if (panel) return { panel, sessionId: sessionIdFromPanel(panel)! };
  const sessionId = await createUserTerminal();
  return sessionId ? { panel: null, sessionId } : null;
}

/**
 * 在终端所在组里露出它,不激活该组、不动焦点(已是该组正显示的面板 → 不动)。终端与触发命令的活动面板(编辑器)同组时不切:
 * 切过去会盖住正在用的编辑器,且活动组里换面板会把焦点交给终端(同 revealPanelOfTypeWithoutFocus 的 keepFocusedVisible)。
 */
function revealWithoutFocus(panel: IDockviewPanel | null): void {
  if (!panel || panel.group.activePanel === panel) return;
  const api = getDockApi();
  const active = api ? activePanelInDocument(api, getCommandDocument()) : undefined;
  if (active?.group === panel.group) return;
  panel.group.model.openPanel(panel, { skipSetGroupActive: true });
}

async function writeToTerminal(target: RunTarget, data: string): Promise<void> {
  const chunks = chunkTerminalWrite(data);
  if (chunks.length > TERMINAL_WRITE_MAX_CHUNKS) {
    notify.error(t('errors.terminal.run_text_too_large'));
    return;
  }
  try {
    // 多块 → 一次 IPC 带块数组(不逐块 await:块之间的空档里用户按键的写入会插进来)
    if ((await coApi.terminal.write(target.sessionId, chunks.length === 1 ? chunks[0]! : chunks)).ok) {
      revealWithoutFocus(target.panel);
      return;
    }
  } catch {
    // IPC reject 同 {ok:false}
  }
  notify.error(t('errors.terminal.run_write_failed'));
}

/** CodeMirror 主选区文本;空选区 → 光标所在行去首尾空白。 */
function codeMirrorSelectedText(view: EditorView): string {
  const { state } = view;
  const sel = state.selection.main;
  return sel.empty ? state.doc.lineAt(sel.head).text.trim() : state.sliceDoc(sel.from, sel.to);
}

/**
 * 触发窗口编辑器组里活动 tab 的文本编辑器:CodeMirror 视图,或 Markdown 编辑模式(Milkdown)视图;读出所选文本与文件路径。
 * 没有 → null(Markdown 预览 / 图片等非文本编辑器同 VSCode no-op)。
 */
function activeTextEditor(): { readonly filePath: string; readonly selectedText: () => string | null } | null {
  // 冲突比较差异 tab 是活动面板 → 其「你的版本」一侧(VSCode getActiveCodeEditor 对差异编辑器取修改侧)
  const api = getDockApi();
  const active = api ? activePanelInDocument(api, getCommandDocument()) : undefined;
  const diff = active ? conflictDiffParamsOf(active) : null;
  if (active && diff) {
    const mine = conflictDiffMineViewOf(active);
    return mine ? { filePath: diff.tabId, selectedText: () => codeMirrorSelectedText(mine) } : null;
  }
  // 被设置页 / 欢迎页等编辑器区面板挡住 → 不是活动编辑器,不执行;被终端 / 输出挡住 → 照常(视图 DOM 摘下也从状态取)
  const groupId = commandEditorGroupId();
  if (groupId === undefined || isEditorGroupCoveredByEditorArea(groupId)) return null;
  const tabId = groupActiveTabIdOf(useEditorStore.getState(), groupId);
  if (tabId === null) return null;
  const view = liveEditorViewOf(tabId, groupId);
  if (view) return { filePath: tabId, selectedText: () => codeMirrorSelectedText(view) };
  const markdown = markdownSelectionTextOf(tabId, groupId);
  return markdown ? { filePath: tabId, selectedText: markdown } : null;
}

/** 所选文本(无选区 → 光标所在行,去首尾空白);没有活动文本编辑器 → null。 */
export function selectedTextForTerminal(): string | null {
  return activeTextEditor()?.selectedText() ?? null;
}

export async function runSelectedTextInTerminal(): Promise<void> {
  const text = selectedTextForTerminal();
  if (text === null) return;
  // 先按最坏情况(包粘贴标记)判块数上限,再取 / 建终端:不为一次必然失败的运行起终端(同 runActiveFileInTerminal)
  if (chunkTerminalWrite(prepareTerminalSendText(text, true, true)).length > TERMINAL_WRITE_MAX_CHUNKS) {
    notify.error(t('errors.terminal.run_text_too_large'));
    return;
  }
  const target = await activeOrCreateTerminal();
  if (!target) return;
  const bracketed = target.panel !== null && readTerminalPanelBracketedPasteMode(target.panel.api.id);
  await writeToTerminal(target, prepareTerminalSendText(text, true, bracketed));
}

export async function runActiveFileInTerminal(): Promise<void> {
  const editor = activeTextEditor();
  if (!editor) return;
  // VSCode 先取 / 建终端再判 scheme(无标题文件也会新建终端);这里先判,不为一次必然失败的运行起终端
  if (isUntitledPath(editor.filePath)) {
    notify.warn(t('errors.terminal.run_active_file_no_file'));
    return;
  }
  const target = await activeOrCreateTerminal();
  if (!target) return;
  const family = getShellFamily(target.sessionId);
  const path = quoteDropPaths([editor.filePath], family).quoted[0];
  if (path === undefined) {
    notify.warn(t('errors.terminal.run_path_unrepresentable'));
    return;
  }
  // PowerShell 里引号括起的路径是字符串表达式,须经调用运算符 `&` 才执行(VSCode preparePathForShell 同)
  await writeToTerminal(target, prepareTerminalSendText(family === 'powershell' ? `& ${path}` : path, true, false));
}
