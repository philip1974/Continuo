import { app, BrowserWindow, clipboard, ClipboardItem, ipcMain, Menu, screen, session } from 'electron';
import { installNavigationGuard, isAllowedPageReload, isOwnRendererWindowUrl } from './window-open-policy';
import { setPageReloadPredicate, setReloadUrlPredicate } from './lib/wc-gone-hook';
import { installPermissionHandlers } from './lib/permission-policy';
import { installFileRequestGuard } from './lib/file-request-policy';
import { showOpenDialogAt } from './lib/open-dialog';
import { menuCommandTargetWindow } from './lib/menu-command';
import { showMessageBox } from './lib/message-box';
import { appMenuTemplate, type AppMenuActions } from './app-menu';
import { installAppMenuE2eHook } from './app-menu-e2e';
import { installE2eClipboardGuard } from './e2e-clipboard-guard';
import { createMacClipboardStore } from './e2e-clipboard-mac';
import { HELP_LINKS, openHelpLink, showAboutDialog } from './help-links';
import { LAYOUT_CHANNELS, WINDOW_ID_CHANNEL, type FlushRequestPayload } from '../shared/persistence-channels';
import type {
  HandlerDetails,
  IpcMainEvent,
  WindowOpenHandlerResponse,
} from 'electron';
import nodeFs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clearRecentRootsFromMain, registerIpc, removeRecentRootFromMain } from './ipc';
import { syncSystemRecentDocuments } from './services/mac-recent-documents';
import { handleDockActivate } from './lib/dock-activate';
import { windowOpenGate } from './lib/quit-window-open-gate';
import { queueWindowCommand } from './lib/pending-window-commands';
import { confirmTerminalsOnExit, type ExitTerminal } from './lib/terminal-exit-confirm';
import { parseTerminalConfirmOnExit, TERMINAL_CONFIRM_ON_EXIT_ID } from '../shared/terminal-confirm-on-exit';
import { ownValue } from '../shared/own-value';
import type { MenuCommandId } from '../shared/window-channels';
import type { MainTerminalSession } from './services/terminal-sessions.service';
import { commitSetLocaleGen, getCurrentLocale, getSystemDefaultLocale, loadSettings, setCurrentLocale } from './services/settings.service';
import { isLocale } from '../shared/i18n-types';
import { adoptNewerLocale, getUserSettingsSnapshot, loadUserSettings } from './services/user-settings.service';
import { registerUserSettingsSnapshotIpc } from './ipc/user-settings.ipc';
import { loadWindowTheme } from './services/window-theme.service';
import { loadWindowZoom, trackWindowZoom } from './services/window-zoom.service';
import { getMainT, type MainT } from './i18n';
import { installEditContextMenu } from './edit-context-menu';
import { setMenuRebuilder } from './ipc/i18n.ipc';
import {
  defaultExplorerV3,
  ensureWindowEntry,
  loadExplorer,
  MAX_PERSISTED_WINDOW_SEGMENTS,
  prepareExplorerFileForBoot,
  pruneLRUClosed,
  stampMissingClosedAt,
  closedAtNow,
  writeExplorerFile,
} from './persistence';
import { EXPLORER_FILE_NAME, type PersistedWindowState } from '../shared/explorer-persistence-schema';
import {
  canCaptureWindowState,
  fullScreenSeqsToDemote,
  newWindowBounds,
  popoutWindowBounds,
  reapplyWindowBounds,
  restoredWindowPlacement,
  type Rect,
} from './lib/window-state';
import { consumeRelaunchMarker, writeRelaunchMarker } from './lib/relaunch-marker';
import { takePopoutRestoreSlot } from './services/popout-restore-focus.service';
import {
  isStartupRestoreInFlight,
  lastActiveWindowSeq,
  orderByRecentFocus,
  pickPrimaryWindowSeq,
  restoreStartupWindows,
  updateOpenWindowSeqsOnOpen,
  updateOpenWindowSeqsOnUserClose,
} from './services/window-restore.service';
import { pickStartupMode } from './services/startup-mode.service';
import { pickMainWindowPreferNonPopout } from './services/main-window-picker.service';
import {
  pickArgvFolders,
  pickArgvPathCandidates,
  isWithinStartupPathLimit,
  MAX_STARTUP_DIRS,
} from './services/cli-args.service';
import { extractProtocolUrl, registerDefaultProtocolClient } from './protocol-argv';
import {
  routeProtocolUrl,
  drainOnProtocolReady,
} from './protocol-dispatch';
import {
  clearWindow,
  getActiveSeqs,
  getWindowSeq,
  setWindowSeq,
  windowSeqCount,
} from './services/window-seq.service';
import { withExplorerFileMutex } from './lib/file-mutex';
import { createKeyedCounter } from './lib/keyed-counter';
import { statDirGated } from './lib/dir-stat-gate';
import { probeOpenPath, reportMissingOpenPath, type OpenPathKind } from './lib/open-missing-path';
import { makeWindowResourceCleanup } from './window-resource-cleanup';
import { forwardPopoutMoves } from './popout-move-forward';
import {
  applyPopoutWindowMode,
  claimPopoutWindowMode,
  forwardPopoutWindowState,
  takeClaimedPopoutWindowMode,
} from './popout-window-state';
import { makeQuitCleanupGuard } from './quit-cleanup-guard';
import { resolveUserDataPath } from './user-data-path';
import { PLUGINS_CHANNELS, PROTOCOL_SCHEME } from '../shared/plugins-channels';
import { AGENT_AUTH_CHANNELS } from '../shared/agent-auth-channels';
import {
  createMcpHost,
  setMcpRevokers,
  type McpHost,
} from './services/mcp-host.service';
import {
  createStdioSocketServer,
  createWindowsStdioPipeName,
  STDIO_PIPE_DISCOVERY_FILE,
  type StdioSocketServer,
} from './services/mcp-stdio-server.service';
import { makeTerminalMcpTools } from './services/mcp-terminal-host';
import type { EnsureAuthorized } from './services/mcp-tool-gates';
import {
  cancelAgentTerminalCreates,
  hasAgentTerminalCreates,
} from './services/agent-terminal-inflight';
import * as terminalSessions from './services/terminal-sessions.service';
import * as termService from './services/terminal.service';
import {
  makeAgentCreateSession,
  resolveTerminalCwd,
  setMcpEnvProvider,
  setStopHookCanceller,
} from './ipc/terminal.ipc';
import {
  cancelAgentAuthByWindow,
  markAgentAuthRendererReady,
  watchAgentAuthRenderer,
  cancelAllAgentAuth,
  requestAgentAuth,
  setAgentAuthAttention,
  setAgentAuthControllerTeardown,
  setMcpHostRef,
} from './services/agent-auth.service';
import { agentAuthAttention } from './services/agent-auth-attention';
import { DebugService } from './services/debug.service';
import { createMcpRevokerWiring, type McpRevokerWiring } from './services/mcp-revoker-wiring';
import * as debugSessions from './services/debug-sessions.service';
import { makeDebugMcpTools } from './services/mcp-debug-host';
import { createContinuoMcpEnv } from './services/continuo-terminal-host-adapter';
import { buildClaudeAddCommand, setStdioConfig } from './services/mcp-stdio-config.service';
import {
  STDIO_CLI_FILE_NAME,
  isUnstableResourcesPath,
  resolveStdioCliPathForConfig,
} from './services/mcp-stdio-cli-install';
import { warnIfLegacyUnstableClaudeConfig } from './services/mcp-stdio-legacy-config';
import {
  cancelStopHookWaitersOnSessionEnd,
  createAwaitStopHookTool,
  createHookFileBroker,
  ensureHookEventsDir,
  inferRunner,
  hookEventsDirFor,
  installStopHookInWorkspace,
} from './services/mcp-tools-hook-bridge';
import {
  getWorkspaceRoot as getWindowWorkspaceRoot,
  setWorkspaceRoot,
  setWorkspaceRootChangeListener,
} from './services/window-workspace-roots.service';
import { getWorkspaceTrust } from './ipc/workspace-trust.ipc';
import { releaseGitDirWatch } from './ipc/git.ipc';
import { startPluginMcpIpc } from './ipc/plugin-mcp.ipc';
import { primePluginsWatcherBaseline } from './ipc/plugins.ipc';
import {
  isTrustedRendererFileUrl,
  setTrustedDevOrigin,
  setTrustedRendererFile,
  trustedSenderWindow,
} from './safe-handle';
import { buildRendererQuery, parseDevRendererUrl } from './renderer-url';
import { buildCommonWebPreferences } from './continuo-meta-args';
import { isPopoutOnlyUrl, isPopoutUrl } from './popout-url';
import {
  askDirtyClose,
  isDocumentEdited,
  needsDirtyConfirm,
  parseDirtyState,
  parseFlushAck,
  type DirtyCloseChoice,
  type DirtyState,
} from './dirty-close-confirm';
import { checkWindowRootPresence, configureSaveRecovery, onDirChanged, releaseFsWatchersForWindow } from './ipc/fs.ipc';
import { cleanupAllShellExecs, openExternalIfAllowed } from './services/shell.service';
import { cleanupAllShellStreams } from './services/plugin-shell-stream.service';
import { MAX_EXTERNAL_URL_LEN } from './../shared/url-limits';
import { cancelScopeRequestsForWebContents } from './ipc/plugin-fs.ipc';
import { registerDebugViewIpc } from './ipc/debug-view.ipc';
import { DEBUG_VIEW_CHANNELS } from '../shared/debug-view-channels';
import { sendToWindow } from './lib/broadcast';
import {
  currentWindowBackgroundColor,
  openWorkspaceWindowWith,
  wireFullScreenNotify,
  workspaceWindowOpts,
} from './ipc/window.ipc';
import { saveWindowEntryAsSnapshot } from './services/workspace-snapshot.service';
import { findWindowEntryBySeq } from '../shared/window-entry-lookup';
import { runWindowOpen, type WindowOpenFailureUi } from './lib/run-window-open';
import { onRendererDocumentGone } from './lib/renderer-document-gone';
import { popoutsOpenedBy, wireWindowErrorDialogs } from './window-error-dialogs';

// 窗口级资源清理器(scope 授权 / fs watcher / agent 授权)。挂在覆盖全窗口的
// browser-window-created(见下),主窗与 dockview popout 子窗一视同仁 —— popout 不走
// createMainWindow,旧实现把三项清理只挂在 createMainWindow 漏了 popout 兄弟入口。
const releaseWindowResources = makeWindowResourceCleanup({
  cancelScopeRequests: cancelScopeRequestsForWebContents,
  releaseFsWatchers: releaseFsWatchersForWindow,
  cancelAgentAuth: cancelAgentAuthByWindow,
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = !app.isPackaged;
const PRELOAD = path.join(__dirname, '../preload/index.cjs');
const RENDERER_FILE = path.join(__dirname, '../renderer/index.html');

// dev 与 packaged Continuo.app 必须用不同 userData,否则:
// (a) requestSingleInstanceLock 互踩 → 后启动的 quit;
// (b) <userData>/mcp.sock 会被后者 unlink,冲掉前者正在监听的 socket;
// (c) explorer.json / LevelDB / Cookies 并发写报错。
// 必须在 requestSingleInstanceLock 与任何 getPath('userData') 之前调用。
const resolvedUserDataPath = resolveUserDataPath({
  appDataPath: app.getPath('appData'),
  userDataDirSwitch: app.commandLine.getSwitchValue('user-data-dir'),
  isDev,
});
if (resolvedUserDataPath !== null) {
  app.setPath('userData', resolvedUserDataPath);
}

const LRU_MAX_CLOSED = MAX_PERSISTED_WINDOW_SEGMENTS;
/**
 * 主窗口最近活动顺序(windowSeq,末尾 = 最近聚焦;popout 子窗聚焦算它的主窗)。退出时据此给 openWindowSeqs 排序,
 * 重启后焦点回到最后活动的窗口(VSCode windowsStateHandler 的 lastActiveWindow)。
 */
const mainWindowFocusOrder: number[] = [];
function touchMainWindowFocus(seq: number): void {
  const i = mainWindowFocusOrder.indexOf(seq);
  if (i !== -1) mainWindowFocusOrder.splice(i, 1);
  mainWindowFocusOrder.push(seq);
}
/**
 * 退出已确定(脏确认 / flush 全部通过)。此后各窗口的 closed 是「退出关窗」而非用户关掉单个窗口:不把它移出
 * openWindowSeqs(VSCode:退出时开着的窗口全部恢复,运行期关掉的不恢复)。
 */
let quitCommitted = false;
/**
 * 正在关闭(已 clearWindow 退出活跃集、但自身 lastClosedAt 尚未落盘)的 seq → 引用计数。
 * 多窗近同时关闭时,先拿到 explorer mutex 的那个执行 LRU,不能把另一个仍在关闭中的窗口段当最旧摘掉
 * (其 lastClosedAt 还是旧值),否则后者落盘时只能 ensureWindowEntry 重建空段,原 workspace/layout 丢失。
 */
const closingSeqRefs = createKeyedCounter<number>();
/**
 * LRU 不可摘的段:活跃窗 + 关闭中窗 + 主窗段 seq 0。冷启动主窗固定复用 seq 0 的段恢复 workspace,
 * 即使它很早就被关掉,也不能当成过期历史摘掉。
 */
function lruProtectedSeqs(): ReadonlySet<number> {
  const seqs = new Set(getActiveSeqs());
  for (const seq of closingSeqRefs.keys()) seqs.add(seq);
  seqs.add(0);
  return seqs;
}
// flush 结果:'ok' 已 ack / 'save-failed' renderer 报保存失败 / 'still-dirty' flush 后最终脏检查仍有未保存改动 /
// 'timeout' 超时兜底 / 'skipped' 无法 flush 直接放行。
type FlushOutcome = 'ok' | 'save-failed' | 'still-dirty' | 'timeout' | 'skipped';
// 本轮关闭的用户选择:'save' 确认框选「保存」/ 'discard' 选「不保存」/ 'none' 无脏计数未弹框。
type FlushMode = 'save' | 'discard' | 'none';
// 在途 flush 请求,按 requestId 记账(复审:此前按 windowId,单窗关闭与 Cmd+Q 交叉时两次请求互相覆盖,
// 旧请求的 ack 结算新请求 →「不保存」的 ack 被当「保存」成功,保存未完成就退出)。
const pendingFlushAcks = new Map<
  number,
  { readonly windowId: number; readonly done: (outcome: FlushOutcome) => void }
>();
let nextFlushRequestId = 1;
const flushedOnQuit = new Set<number>();
// 关窗 flush 的 ack 等待上限。数据安全(复查 P1):renderer 的 flush-ack 在 DockShell
// 依次 await layout/explorer/autosave 落盘后才发;此超时是**防挂死兜底**(renderer 崩溃/死循环
// 永不 ack 时仍能关窗),但旧值 1s 太短 —— 大 markdown autosave / 慢盘的合法 flush 可能 >1s,
// 超时先 fire → 在 renderer 写完前关窗 → 丢最后编辑。放宽到 10s:远超正常 flush(通常 <100ms),
// 给慢盘充足余量;真正挂死的 renderer 也只多等 9s 才关(罕见、可接受)。ack 一到立即 resolve,
// 不等满超时。webContents 已销毁则立即放行(见 requestWindowFlush)。
export const FLUSH_ACK_TIMEOUT_MS = 10_000;
// 退出清理(flush + PTY 强杀)只跑一次。原实现用 `wins.every(flushedOnQuit)` 兼当
// 守卫,但关掉最后一个窗口触发的 window-all-closed→quit 路径里 wins 已空,
// `[].every()` 恒 true → 提前 return 跳过 cleanupAll(),Linux/Windows 上长任务 PTY
// 孤儿化(window 'closed' 清理走 3s grace timer,进程退出不触发 SIGKILL)。改用独立
// 守卫:无论哪条 quit 路径,cleanupAll() 都在 app.quit() 前 await 一次。见第十三轮 P1-AI。
// 守卫区分 started/finished:清理在途时用户再次 quit 必须继续拦截,不能放行绕过 cleanupAll
// (复审 F1,见 quit-cleanup-guard.ts)。
const quitGuard = makeQuitCleanupGuard();

/** 重启应用(插件安装后「立即重启」):记重启请求后走正常退出流程(脏文件确认 / flush / 清理);用户取消 → 请求作废。 */
function relaunchApp(): void {
  quitGuard.requestRelaunch();
  app.quit();
}
const debugService = new DebugService();

debugService.setEventSink({
  emit(ownerWindowId, event) {
    sendToWindow(BrowserWindow.fromId(ownerWindowId), DEBUG_VIEW_CHANNELS.EVENT, event, '[debug-view] event');
  },
  emitWindowEvent(ownerWindowId, event) {
    sendToWindow(BrowserWindow.fromId(ownerWindowId), DEBUG_VIEW_CHANNELS.EVENT, event, '[debug-view] event');
  },
});

registerDebugViewIpc(debugService);
// 文件删除 / 改名 / 保存 → 用户断点删除、改了行的断点在保存后下发(VSCode debugService.onFileChanges)。
onDirChanged((dir, files) => {
  void debugService.onFilesChanged(dir, files).catch((err: unknown) => console.warn('[debug] file change handling failed', err));
});
// 换 / 关文件夹 → 用户断点换成新工作区根那一组(VSCode 断点按工作区存储)。
setWorkspaceRootChangeListener((windowId) => debugService.onWorkspaceRootChanged(windowId));

ipcMain.on(WINDOW_ID_CHANNEL, (event: IpcMainEvent) => {
  // 与 layout:flush-ack / plugin-mcp INVOKE_REPLY 对齐:不受信 frame
  // (被注入的子 frame)拿不到窗口 id。合法 renderer 与 popout 子窗都走
  // file:// / 同源 dev URL → 受信。
  event.returnValue = trustedSenderWindow(event)?.id ?? 0;
});

// 用户设置值 / 快捷键覆盖的同步快照(renderer 首帧前读;见 ipc/user-settings.ipc)。
registerUserSettingsSnapshotIpc();

ipcMain.on(
  LAYOUT_CHANNELS.FLUSH_ACK,
  (event: IpcMainEvent, windowId: unknown, result?: unknown) => {
    if (typeof windowId !== 'number') return;
    const senderWin = trustedSenderWindow(event);
    if (!senderWin || senderWin.id !== windowId) return;
    const ack = parseFlushAck(result);
    // 只接受与在途请求匹配的回执(renderer 原样带回 requestId;关窗与 Cmd+Q 交叉时不串号)。
    const entry = ack.requestId === null ? undefined : pendingFlushAcks.get(ack.requestId);
    if (!entry || entry.windowId !== windowId) return;
    // 按回执携带的最终脏态记账(始终携带,含空集合;旧回执只有 remaining)。remaining:flush 后仍有未保存改动
    // (防抖内 autosave 失败 / flush 期间继续输入 / 确认期间别窗变脏),中止本次关闭后再次关闭会看到确认框;
    // 空集合:「保存」后已干净,退出前全局最终检查不再拿旧脏集合误中止(复审)。
    const finalState = ack.state ?? ack.remaining;
    if (finalState) recordDirtyState(senderWin, finalState);
    entry.done(ack.saveFailed ? 'save-failed' : ack.remaining ? 'still-dirty' : 'ok');
  },
);

// 各主窗关窗会丢的脏 tab 计数(renderer 在脏态变化时上报,见 dirty-close-confirm.ts)。
// 受信校验与 FLUSH_ACK 同款:不受信 frame / 解析失败的上报忽略;按 sender 所在窗口记账(不信任 payload 里的 id)。
const dirtyStates = new Map<number, DirtyState>();

ipcMain.on(LAYOUT_CHANNELS.DIRTY_STATE, (event: IpcMainEvent, raw: unknown) => {
  const win = trustedSenderWindow(event);
  const state = parseDirtyState(raw);
  if (!win || !state) return;
  recordDirtyState(win, state);
});

function recordDirtyState(win: BrowserWindow, state: DirtyState): void {
  // 只有 pendingAutoSave(依赖关窗 flush 落盘的 .md)也要记:flush 超时时据此中止关闭(终审 P1)。
  if (state.dirty > 0 || state.pendingAutoSave) dirtyStates.set(win.id, state);
  else dirtyStates.delete(win.id);
  // macOS:关闭按钮显示「有未保存改动」圆点(其它平台无此 API);待自动保存的也算,短延迟 afterDelay 除外(VSCode)。
  if (process.platform === 'darwin') win.setDocumentEdited(isDocumentEdited(state));
}

/**
 * 有脏 tab 的窗口弹确认框(挂在该窗口上);无脏 tab → null(不弹框)。state:确认框告知用户的脏 tab
 * (退出前全局最终检查据此判断是否超出用户已接受的范围)。
 */
function confirmDirtyClose(
  win: BrowserWindow,
): { readonly state: DirtyState; readonly choice: Promise<DirtyCloseChoice> } | null {
  const state = dirtyStates.get(win.id);
  if (!needsDirtyConfirm(state)) return null;
  return {
    state,
    choice: askDirtyClose(state, getMainT(), (opts) => showMessageBox(win, opts)),
  };
}

/**
 * 退出时逐窗确认的顺序:获焦的主窗口(popout 子窗获焦算它的主窗口,见 touchMainWindowFocus)先问,其余按原顺序。
 * 应用不在前台(无获焦窗口)时保持原顺序。
 */
function focusedWindowFirst(targets: readonly BrowserWindow[]): BrowserWindow[] {
  const focused = BrowserWindow.getFocusedWindow();
  if (!focused) return [...targets];
  const seq = getWindowSeq(focused.id) ?? mainWindowFocusOrder.at(-1);
  const lead = targets.find((w) => getWindowSeq(w.id) === seq);
  return lead ? [lead, ...targets.filter((w) => w !== lead)] : [...targets];
}

/** 退出确认框挂到该窗口前先把它显示到最前并获焦(用户主动退出,属用户来源的激活)。 */
function revealForPrompt(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

/**
 * 退出前全局最终检查(复审):多窗 Cmd+Q 时 A 已 flush+ACK、等待别窗保存 / 确认期间,用户仍可在 A 里继续编辑,
 * A 不会再被 renderer 最终检查覆盖。用 main 持续接收的脏态上报判断是否超出本轮用户已接受的范围(按 id 身份,
 * 当前脏 id 须是已接受集合的子集;复审:只比数量会被同数量替换绕过):
 * 未弹框 / 「保存」→ 不接受任何脏;「不保存」→ 接受确认时的脏 tab。
 * pendingAutoSave(未计入 dirty 的活动 .md)同样按身份检查(见函数内)。
 */
function exceedsAccepted(
  current: DirtyState | undefined,
  mode: FlushMode,
  accepted?: DirtyState,
  flushedPending?: readonly string[],
): boolean {
  if (current === undefined) return false;
  const ok = new Set(mode === 'discard' ? accepted?.ids : undefined);
  if (current.ids.some((id) => !ok.has(id))) return true;
  // 终审 P1:ACK 之后在活动 .md 输入,防抖触发前该 tab 只进 pendingAutoSave(dirty 仍 0),本轮 flush 已结束、
  // 不会再落盘 → 同样超出接受范围。放过:已接受集合内的 id(「不保存」确认的脏 .md 改归 pendingAutoSave)与
  // flush 请求前已上报的 id(已随本轮 flush 落盘;仅不带 state 的旧回执会让其残留在记账里)。
  const flushed = new Set(flushedPending);
  return (current.pendingAutoSave ?? []).some((id) => !ok.has(id) && !flushed.has(id));
}

/**
 * 本轮 flush 后是否必须中止关闭 / 退出(否则丢改动):
 * - 「保存」:未确认成功(renderer 报失败 / 仍有未保存改动 / 超时无回执 / 请求被跳过)。skipped(renderer
 *   未就绪 / send 抛错)意味着保存根本没执行(复审:此前当成功关闭)。
 * - 未弹框:renderer 最终脏检查报告仍有未保存改动(统一规则,见 DockShell onFlushRequest);或超时无回执且该窗口
 *   最近上报的 pendingAutoSave 非空(终审 P1:未计入确认的活动 .md 靠 flush 落盘,读盘挂起的网络卷上 flush 超时
 *   放行会丢编辑)。pendingAutoSave 为空时超时照常放行 —— renderer 卡死 / 崩溃永不回执时窗口仍能关。
 * - 「不保存」:用户已明确放弃框里列出的文件;只有未列入框的待 autosave .md 仍脏(remaining)/ flush 超时才中止。
 */
function shouldAbortClose(mode: FlushMode, outcome: FlushOutcome, windowId: number): boolean {
  if (mode === 'save') return outcome !== 'ok';
  // 「不保存」只针对确认框列出的文件;待 autosave 的 .md 不在列表里(用户未被告知会丢),其 flush 超时同样
  // 中止。代价:renderer 卡死且恰有待落盘 .md 时窗口关不掉(可强制退出),数据安全优先。
  const pendingAutoSaveTimedOut =
    outcome === 'timeout' && dirtyStates.get(windowId)?.pendingAutoSave !== undefined;
  // 待 autosave 的 .md flush 后仍脏(首次保存失败)→ renderer 回执 remaining(终审 P1),同样中止。
  if (mode === 'discard') return outcome === 'still-dirty' || pendingAutoSaveTimedOut;
  if (outcome === 'still-dirty') return true;
  return pendingAutoSaveTimedOut;
}

// 复审(d):每窗关闭流程代际。单窗关闭流程启动时取号;before-quit 接管窗口时再递增 → 旧流程(如在途的
// 「不保存」关闭)完成时发现已被取代,不再标记已 flush 并 `win.close()`(否则在退出的「保存」完成前销毁窗口)。
const closeFlowGen = new Map<number, number>();
// 在途单窗关闭流程的复位函数(显示窗口 + 释放关窗守卫)。before-quit 接管时取走,退出中止时立即调用 ——
// 否则被接管窗口仍隐藏、守卫仍在途,要等旧 ACK / 10s 超时才恢复(复审)。
const closeFlowReleases = new Map<number, () => void>();

function bumpCloseFlowGen(windowId: number): number {
  const gen = (closeFlowGen.get(windowId) ?? 0) + 1;
  closeFlowGen.set(windowId, gen);
  return gen;
}

// renderer 已订阅 flush 请求的窗口(DockShell 挂载后经 preload 上报)。没上报过 = 启动中 / 加载失败:
// 此时 renderer 没有任何可落盘的状态,也没人会回 ack,requestWindowFlush 直接放行,不发请求、不等超时。
const flushReadyWindowIds = new Set<number>();

ipcMain.on(LAYOUT_CHANNELS.FLUSH_READY, (event: IpcMainEvent) => {
  const win = trustedSenderWindow(event);
  if (!win) return;
  flushReadyWindowIds.add(win.id);
});

/**
 * mode='save':renderer 先保存所有有路径的脏 tab 再 flush(用户在脏文件确认框选了「保存」)。
 * mode='discard':请求带 discard:true(用户已选「不保存」),renderer 只检查确认时未列入框的待 autosave .md
 * (随请求带 pendingAutoSave)是否仍脏;框里列出的(discarded)不自动保存。
 */
function requestWindowFlush(
  win: BrowserWindow,
  mode: FlushMode,
  accepted?: DirtyState,
): Promise<FlushOutcome> {
  return new Promise((resolve) => {
    const requestId = nextFlushRequestId++;
    let doneCalled = false;
    let timer: NodeJS.Timeout | null = null;
    const done = (outcome: FlushOutcome) => {
      if (doneCalled) return;
      doneCalled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      pendingFlushAcks.delete(requestId);
      resolve(outcome);
    };
    pendingFlushAcks.set(requestId, { windowId: win.id, done });
    // webContents 已销毁 / renderer 还没就绪 → 无法 flush/ack,立即放行(不空等满超时)。
    if (win.webContents.isDestroyed() || !flushReadyWindowIds.has(win.id)) {
      done('skipped');
      return;
    }
    timer = setTimeout(() => done('timeout'), FLUSH_ACK_TIMEOUT_MS);
    try {
      // requestId:renderer 回执原样带回,只结算对应请求。
      const flag =
        mode === 'save'
          ? { save: true }
          : mode === 'discard'
            ? {
                discard: true,
                // 确认时未列入框的待 autosave .md:renderer flush 后仍脏(保存失败)→ 回执 remaining,中止关闭。
                ...(accepted?.pendingAutoSave ? { pendingAutoSave: [...accepted.pendingAutoSave] } : {}),
                // 框里列出、用户选了「不保存」的:renderer 关窗 flush 不再自动保存它们。
                ...(accepted && accepted.ids.length > 0 ? { discarded: [...accepted.ids] } : {}),
              }
            : {};
      const payload: FlushRequestPayload = { windowId: win.id, ...flag, requestId };
      win.webContents.send(LAYOUT_CHANNELS.FLUSH_REQUEST, payload);
    } catch {
      done('skipped');
    }
  });
}

// 在途的菜单 Reload 流程(确认框打开 / flush 等回执期间),重复触发不叠框、不重复 flush。
const reloadingWindowIds = new Set<number>();

/**
 * View → Reload / Force Reload(Cmd+R / Shift+Cmd+R)。reload 换掉 renderer 文档,未落盘的编辑与关窗一样会丢 →
 * 走与关窗同一的「脏确认 + flush」(取消 / 保存未确认 / flush 后仍脏 → 不刷新),之后才 reload。
 * 子窗获焦时菜单 / 命令面板两个入口都先解析到所属主窗再调这里(重载主窗,子窗随主窗卸载关闭、随 dock 布局恢复);popout 子窗本身
 * 维持屏蔽刷新(兜底跳过,见 browser-window-created);reload 发生后的状态回收仍由 onRendererDocumentGone 负责。
 */
async function reloadMainWindow(win: BrowserWindow, ignoreCache: boolean): Promise<void> {
  if (win.isDestroyed() || win.webContents.isDestroyed()) return;
  // 先取 id:窗口销毁后 win.id 与 webContents 一样是会抛 "Object has been destroyed" 的原生 getter(关窗路径同样提前取)。
  const windowId = win.id;
  if (isPopoutUrl(win.webContents.getURL()) || reloadingWindowIds.has(windowId)) return;
  reloadingWindowIds.add(windowId);
  try {
    // 要弹确认框时先把主窗提到前面并获焦(同退出流程):子窗获焦时重载的是主窗,框挂在被遮住 / 另一 Space 的主窗上看不见;
    // 无需确认时不动窗口焦点。
    if (needsDirtyConfirm(dirtyStates.get(windowId))) revealForPrompt(win);
    const confirm = confirmDirtyClose(win);
    let mode: FlushMode = 'none';
    if (confirm) {
      const choice = await confirm.choice;
      // 确认框打开期间窗口可能已被关掉(关窗路径同位置有此检查):再 flush 会访问已销毁的 webContents 而抛出。
      if (choice === 'cancel' || win.isDestroyed()) return;
      mode = choice === 'save' ? 'save' : 'discard';
    }
    const outcome = await requestWindowFlush(win, mode, confirm?.state);
    if (win.isDestroyed() || shouldAbortClose(mode, outcome, windowId)) return;
    if (ignoreCache) win.webContents.reloadIgnoringCache();
    else win.webContents.reload();
  } finally {
    reloadingWindowIds.delete(windowId);
  }
}

// e2e 诊断:退出链路(app.quit 之后的窗口 close / closed、will-quit、quit)逐事件打点,定位偶发的退出不结束;
// 仅 CONTINUO_E2E 下输出。
function e2eQuitTrace(message: string): void {
  if (process.env['CONTINUO_E2E'] === '1') console.log(`[quit-trace] ${message} @${Date.now()}`);
}

/** 终端显示名:用户命名 > 本地化默认名(「终端 N」)> 存储的 title。 */
function terminalDisplayTitle(session: MainTerminalSession, t: MainT): string {
  const user = session.userTitle?.trim();
  if (user) return user;
  if (session.defaultTitleIndex !== undefined) return t('panels.terminal.default_title', { n: session.defaultTitleIndex });
  return session.title;
}

/** 这些主窗口里仍在运行的终端会话(未退出的)。 */
function liveSessionsOf(windows: readonly BrowserWindow[]): MainTerminalSession[] {
  const out: MainTerminalSession[] = [];
  for (const w of windows) {
    if (w.isDestroyed()) continue;
    for (const session of terminalSessions.getAll({ ownerWindowId: w.id })) {
      if (session.exitCode === null) out.push(session);
    }
  }
  return out;
}

/**
 * 关闭这些主窗口(关窗 / 退出)前的终端确认(VSCode terminal.integrated.confirmOnExit,见 lib/terminal-exit-confirm):
 * 不需要确认(never / 没有运行中的终端)→ null(调用方同步继续);否则查各终端正在运行的子程序(前台程序或 shell 的
 * 子进程,异步)→ 需要确认则弹框(挂在 parent 上;没有 → 应用级),resolve 是否继续。
 */
function confirmTerminalsBeforeClose(
  windows: readonly BrowserWindow[],
  parent: BrowserWindow | null,
): Promise<boolean> | null {
  const mode = parseTerminalConfirmOnExit(ownValue(getUserSettingsSnapshot().settings.record, TERMINAL_CONFIRM_ON_EXIT_ID));
  if (mode === 'never') return null;
  const sessions = liveSessionsOf(windows);
  if (sessions.length === 0) return null;
  const t = getMainT();
  return Promise.all(
    sessions.map(
      async (session): Promise<ExitTerminal> => ({
        title: terminalDisplayTitle(session, t),
        process: await termService.runningChildProcess(session.id),
      }),
    ),
  ).then(
    (terminals) =>
      confirmTerminalsOnExit(mode, terminals, t, (opts) => showMessageBox(parent, opts)) ?? true,
  );
}

function wireWindowCloseFlush(win: BrowserWindow): void {
  const windowId = win.id; // closed 之后窗口已销毁,提前取 id
  // 文档换掉(Cmd+R reload / 渲染进程崩溃 / 主框架加载失败):flush 就绪与脏态都只属于旧文档 —— 不作废则
  // 崩溃后关窗空等满 FLUSH_ACK_TIMEOUT_MS(「保存」时还会中止关闭),reload 后关窗弹出列着已不存在文件的
  // 确认框、macOS 关闭按钮的未保存圆点常驻;flush 在途时崩溃同样空等。新文档挂载后重新上报就绪,有脏 tab 时重新上报脏态。
  onRendererDocumentGone(win.webContents, () => {
    flushReadyWindowIds.delete(windowId);
    // 在途 flush:旧文档不会再回执、新文档没收到该请求 → 立即按 skipped 结算(「保存」模式据此中止关闭 ——
    // 保存确实没执行;其余放行),不空等满超时。
    for (const entry of [...pendingFlushAcks.values()]) {
      if (entry.windowId === windowId) entry.done('skipped');
    }
    if (dirtyStates.delete(windowId) && process.platform === 'darwin' && !win.isDestroyed()) {
      win.setDocumentEdited(false);
    }
  });
  win.on('closed', () => {
    e2eQuitTrace(`win ${windowId} closed`);
    flushReadyWindowIds.delete(windowId);
    dirtyStates.delete(windowId);
    closeFlowGen.delete(windowId);
    closeFlowReleases.delete(windowId);
    flushedOnQuit.delete(windowId); // BrowserWindow.id 不复用:不清理会随关窗次数单调增长
  });
  // race(R45):flush 在途守卫。requestWindowFlush 是异步(等 renderer ack / 10s 超时),其间
  // 窗口尚未记入 flushedOnQuit;若不挡住,快速重复关窗 / 系统关窗 / app.quit 触发的第二个 close 会再次
  // requestWindowFlush(renderer 重复 flush / 重复弹确认框),且 flush 完成后可能重复 win.close()。
  let flushing = false;
  win.on('close', (event) => {
    e2eQuitTrace(`win ${windowId} close flushed=${flushedOnQuit.has(windowId)} flushing=${flushing}`);
    // 已 flush 过(本窗的 close 流程,或 `before-quit` 路径)→ 放行,不重复 flush
    //(多一次 IPC 往返 + preventDefault 二次阻塞退出)。
    if (flushedOnQuit.has(win.id)) return;
    event.preventDefault();
    // race(R45):已有 flush 在途 → 只阻止本次关闭,不再发第二个 flush。
    // 脏文件确认框打开期间同样置 flushing,重复关闭不叠第二个确认框。
    if (flushing) return;
    flushing = true;
    const gen = bumpCloseFlowGen(windowId);
    const release = (): void => {
      flushing = false;
      if (!win.isDestroyed()) win.show();
    };
    closeFlowReleases.set(windowId, release);
    const finish = (): void => {
      if (closeFlowReleases.get(windowId) === release) closeFlowReleases.delete(windowId);
    };
    // 复审(d):本流程已被 before-quit 接管 → 无副作用返回,不标记已 flush、不 close(退出继续则由退出关窗;
    // 退出中止则退出流程已调用 release 显示窗口并释放守卫 —— 此处再复位会破坏用户之后发起的新关闭流程)。
    const superseded = (): boolean => closeFlowGen.get(windowId) !== gen;
    const flushAndClose = async (mode: FlushMode, accepted?: DirtyState) => {
      // UX:数据安全 flush 仍在后台完成,但关闭按钮点击后先隐藏窗口,
      // 避免用户看到 10s 兜底窗口内的"无反应"状态。
      try {
        if (!win.isDestroyed()) win.hide();
      } catch {
        // close 竞态下 hide 失败不影响 flush / close 兜底。
      }
      const outcome = await requestWindowFlush(win, mode, accepted);
      if (superseded()) return;
      finish();
      if (shouldAbortClose(mode, outcome, windowId)) {
        // 保存失败 / 未确认 / 仍有未保存改动 → 中止关闭,窗口重新显示(保存失败 renderer 已 toast)。
        release();
        return;
      }
      flushedOnQuit.add(windowId); // 提前取下的 id:flush 等回执期间窗口若已被别的途径销毁,win.id 会抛
      try {
        win.close();
      } catch {
        // 已销毁
      }
    };
    const continueClose = (): void => {
      const confirm = confirmDirtyClose(win);
      // 无脏 tab:与之前完全一致(同步 hide + 发 flush,不弹框)。
      if (!confirm) {
        void flushAndClose('none');
        return;
      }
      void (async () => {
        const choice = await confirm.choice;
        if (win.isDestroyed() || superseded()) return;
        if (choice === 'cancel') {
          finish();
          flushing = false;
          return;
        }
        await flushAndClose(choice === 'save' ? 'save' : 'discard', confirm.state);
      })();
    };
    // 终端确认(terminal.integrated.confirmOnExit,默认 never → null,与之前完全一致):先于脏文件确认;取消 → 窗口保持打开。
    const terminalAsk = confirmTerminalsBeforeClose([win], win);
    if (!terminalAsk) {
      continueClose();
      return;
    }
    void terminalAsk.then((ok) => {
      if (win.isDestroyed() || superseded()) return;
      if (!ok) {
        finish();
        flushing = false;
        return;
      }
      continueClose();
    });
  });
}

/**
 * 主窗加载的 dev server URL(仅 dev 且 ELECTRON_RENDERER_URL 可解析;否则 null → loadFile)。主窗加载方式、
 * 自有入口判定(isOwnRendererUrl)与受信 dev origin 三处共用 —— 三者分叉即重现「popout 全拒」或误信 dev origin。
 */
function devRendererUrl(): URL | null {
  return isDev ? parseDevRendererUrl(process.env['ELECTRON_RENDERER_URL']) : null;
}

// dockview popout 走 window.open(url),url 默认是当前 renderer URL。
// 同源 → allow + 注入我们的 preload + 安全 webPreferences。
// 外站 → 转交系统浏览器,deny 弹窗。
// 判定与主窗加载方式一致,见 window-open-policy。dev URL 经 parseDevRendererUrl(限长 + total,E304)。
function isOwnRendererUrl(url: string): boolean {
  return isOwnRendererWindowUrl(
    url,
    devRendererUrl(),
    isTrustedRendererFileUrl,
  );
}

// wc-gone 资源回收只把目标为本应用入口的导航视为 reload(被导航守卫拦下的外链不算,见 wc-gone-hook)。
setReloadUrlPredicate(isOwnRendererUrl);

// dev 下放行页面刷新到当前同一 URL(Vite 整页刷新);打包版不放行。导航守卫与 wc-gone 回收共用(放行 ⇔ 回收)。
function isPageReloadAllowed(url: string, currentUrl: string): boolean {
  return isAllowedPageReload(url, currentUrl, devRendererUrl() !== null, isOwnRendererUrl);
}
setPageReloadPredicate(isPageReloadAllowed);

/** 各显示器工作区(去掉菜单栏 / Dock / 任务栏),窗口几何校验用。 */
function displayWorkAreas(): Rect[] {
  return screen.getAllDisplays().map((d) => d.workArea);
}

/** reapplyWindowBounds 的环境(平台 + 当前显示器数)。 */
function displayEnv(): { platform: string; displayCount: number } {
  return { platform: process.platform, displayCount: screen.getAllDisplays().length };
}

/**
 * @param openerId 发起 window.open 的 webContents id:重启恢复中的 popout(layout:read 登记的名额)以不抢焦点方式显示。
 */
function windowOpenHandler({ url, features, frameName }: HandlerDetails, openerId?: number): WindowOpenHandlerResponse {
  // 边界(E190,E179/E152 同族外链长度):window.open url 的类型/长度前置闸,先于 new URL 解析与
  // shell.openExternal。否则超长 url 让主进程先做大字符串 URL 解析,并可能把巨大 URL 交给系统协议
  // 处理器(绕过 shell.openExternal IPC 的 2048 上限与 Markdown 外链上限)。对齐共享 MAX_EXTERNAL_URL_LEN。
  if (
    typeof url !== 'string' ||
    url.length === 0 ||
    url.length > MAX_EXTERNAL_URL_LEN
  ) {
    return { action: 'deny' };
  }
  // 安全 S1:只允许指向本应用自己的 renderer 入口(dev server 同源 / 受信的 renderer 文件,精确 pathname)。
  // 安全 L1:且只为 dockview popout 放行 —— query 恰好只有 popout=1。否则页面内容(Markdown 预览中键点
  // 链接、target=_blank)可用 `index.html?workspace=%2F&fresh=1&windowSeq=0` 开出带完整 preload、以攻击者
  // 指定目录为根的应用窗口。
  const allow = isOwnRendererUrl(url) && isPopoutOnlyUrl(url);

  if (allow) {
    // 位置 / 尺寸取 dockview 经 features 传来的屏幕坐标与内容尺寸(此前固定 800×600 覆盖掉,重启后子窗尺寸不恢复),
    // 按显示器校验(同主窗);位置通不过 → 默认尺寸在主显示器居中,显式给出 x/y(覆盖 features 里不可用的位置)。
    // 同 VSCode auxiliaryWindowsMainService(validateWindowState ?? defaultAuxWindowState)。
    const bounds = popoutWindowBounds(features, displayWorkAreas(), screen.getPrimaryDisplay().workArea);
    // 重启恢复出来的子窗先不显示,did-create-window 里 showInactive(主窗保持焦点);用户主动弹出的照常获焦。
    const restoring = openerId !== undefined && takePopoutRestoreSlot(openerId);
    // 恢复中的子窗按 features 位置认领上次的最大化 / 全屏(建窗后套用,见 did-create-window)。
    if (restoring) claimPopoutWindowMode(openerId, frameName, features);
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        // dockview 存 / 传的是 innerWidth / innerHeight(内容尺寸);按外框尺寸建窗每次重启会缩掉一个标题栏高。
        useContentSize: true,
        show: !restoring,
        // 与主窗同一最小尺寸(同 VSCode 窗口最小尺寸):拖小子窗时 tab 条 / 内容不被压到不可用。
        minWidth: 400,
        minHeight: 270,
        // 同主窗:macOS 点击非活动子窗在激活的同时穿透到被点元素。
        acceptFirstMouse: process.platform === 'darwin',
        // 窗口首帧(renderer 尚未绘制)底色 = 当前主题的画布色(renderer 经 window:notify-theme 上报),无闪色。
        backgroundColor: currentWindowBackgroundColor(),
        // 子窗口用系统默认标题栏:
        //   - 给用户一个明确的可拖区域(主窗口 hiddenInset 把 Continuo 文字
        //     做成可拖,popout 子窗里没有这条,需要原生 titlebar)
        //   - 避免 dockview tab bar 撞 macOS 红绿灯按钮
        webPreferences: buildCommonWebPreferences({ preload: PRELOAD }),
      },
    };
  }
  // deny 分支会把任意 URL 交给系统打开 —— `target="_blank"` 锚点点击都走这里
  // (含 marketplace 不受信的 authorUrl / 评论 url)。必须复用 shell.service 的
  // scheme 白名单,否则 `smb://`、自定义协议等非 http(s) URL 会绕过白名单经 OS
  // 协议处理器打开,成为投放面。非白名单 scheme 直接静默 deny。
  openExternalFromPage(url);
  return { action: 'deny' };
}

// 页面内容触发的「离开应用」(window.open 被拒 / 主框架导航被拦)统一出口:与外链 IPC 同一规则
//(shell.service 的 openExternalIfAllowed:长度上限 + scheme 白名单 + sanitize + 受信域名确认),不放行的静默丢弃。
// 确认框挂在获焦窗口上(链接刚在那里被点击)。
function openExternalFromPage(url: string): void {
  void openExternalIfAllowed(url, BrowserWindow.getFocusedWindow()).catch((err: unknown) => console.warn('[nav] openExternal failed', err));
}

interface CreateMainWindowOpts {
  /** issue #23 Phase 1:新窗口直接打开此 workspace,通过 query string 注入. */
  readonly workspace?: string;
  /**
   * issue #23 Phase 2B:windowSeq 标识此窗口在 explorer.json windows[] 中的段。
   * 主窗(冷启动时第一个)硬编码 0;新窗由 IPC handler 从磁盘 nextWindowSeq 算。
   */
  readonly windowSeq: number;
  /**
   * Issue #45:`true` ⇒ this window opens the user-supplied workspace fresh
   * (dock open-file, CLI argv, open-folder-in-new-window IPC). Renderer
   * discards persisted per-window UI / editor for this windowSeq and uses
   * `opts.workspace` as the root. `false` / omitted ⇒ restore from
   * explorer.json segment (workspace query, if any, is fallback only).
   * Forgetting to set this for a true "open new folder" callsite means
   * the user gets the old workspace restored instead — verify against the
   * BDD scenarios at src/__tests__/cold-start-drag-folder/.
   */
  readonly fresh?: boolean;
}

// race(R40/R41):co:// 深链 FIFO 缓冲队列。无就绪窗口期间到达的深链全部入队;每个窗口
// 上报协议监听就绪(PROTOCOL_READY)后都尝试排空,确保「应用无窗口时收到的深链」由下一个创建的
// 窗口消费,而非只挂在 bootstrap 窗口上(声明在 createMainWindow 之前,供其闭包引用)。
const pendingProtocolUrls: string[] = [];
// 已上报协议监听就绪(PROTOCOL_READY)的窗口 webContents。did-finish-load 不算就绪:renderer 要等
// 动态 import main-app + locale IPC 之后才挂 onProtocolUrl 监听。主 frame 重新导航(reload)后作废。
const protocolReadyContents = new WeakSet<object>();

ipcMain.on(PLUGINS_CHANNELS.PROTOCOL_READY, (event: IpcMainEvent) => {
  const win = trustedSenderWindow(event);
  if (!win) return;
  protocolReadyContents.add(win.webContents);
  drainOnProtocolReady(win, PLUGINS_CHANNELS.PROTOCOL_URL, pendingProtocolUrls);
});

// agent 授权:renderer 已订阅授权请求(reload 后新文档重新上报)→ 该窗口恢复接收授权弹窗(同 PROTOCOL_READY 的
// 握手)。窗口由 sender 推断,不信 renderer 自报。
ipcMain.on(AGENT_AUTH_CHANNELS.READY, (event: IpcMainEvent) => {
  const win = trustedSenderWindow(event);
  if (!win) return;
  markAgentAuthRendererReady(win.id);
});

// windowSeq → 最近一次已知窗口几何:启动时从 explorer.json 读入,关窗 / 退出时更新并落盘(windowState 段)。
const knownWindowStates = new Map<number, PersistedWindowState>();
// windowSeq → 记几何时窗口所在显示器 id(不落盘;退出保存时按显示器限制全屏窗口数,见 persistWindowStates)。
const knownWindowDisplays = new Map<number, number>();
// 非退出流程中关掉的最后一个主窗口的几何(进程内;VSCode lastClosedState):之后没有开着的主窗口时新建的窗口沿用;
// 建出任一主窗口即清掉。
let lastClosedWindowState: PersistedWindowState | undefined;
// 本进程是否经主动重启(插件安装后「立即重启」)启动(VSCode wasRestarted):是才恢复上次会话的全屏。启动时读重启标记。
let wasRestarted = false;

/**
 * 记下窗口当前几何(普通矩形 + 最大化 / 全屏)。关窗 / 退出流程里已隐藏的窗口状态不可信 → 跳过(最小化的照记);
 * 应用整体隐藏(macOS ⌘H,`isVisible()` 为 false)时照记,否则隐藏中退出会把旧几何写盘。
 */
function captureWindowState(seq: number, win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  const capturable = canCaptureWindowState({
    visible: win.isVisible(),
    minimized: win.isMinimized(),
    appHidden: process.platform === 'darwin' && app.isHidden(),
    hiddenByCloseFlow: closeFlowReleases.has(win.id) || flushedOnQuit.has(win.id),
  });
  if (!capturable) return;
  knownWindowDisplays.set(seq, screen.getDisplayMatching(win.getBounds()).id);
  const b = win.getNormalBounds();
  knownWindowStates.set(seq, {
    bounds: { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) },
    isMaximized: win.isMaximized(),
    isFullScreen: win.isFullScreen(),
  });
}

/**
 * 建窗位置(VSCode windowsStateHandler):该窗口段的保存值,或(没有开着的主窗口时)刚关掉的最后一个窗口,通过显示器校验
 *(validateWindowState)→ 采用并恢复最大化 / 全屏(全屏仅主动重启后,见 restoredWindowPlacement);
 * 否则按新窗口(getNewWindowState):macOS 取鼠标所在显示器(每窗口共用一套菜单栏),其它平台取当前聚焦窗口所在显示器,
 * 再退到主显示器;默认尺寸居中,与已开窗口错开(ensureNoOverlap)。
 */
function initialWindowPlacement(seq: number): { bounds: Rect; isMaximized: boolean; isFullScreen: boolean } {
  const restored = restoredWindowPlacement({
    saved: knownWindowStates.get(seq),
    lastClosed: lastClosedWindowState,
    hasOpenWindows: windowSeqCount() > 0,
    wasRestarted,
    workAreas: displayWorkAreas(),
  });
  if (restored) return restored;
  const focused = BrowserWindow.getFocusedWindow();
  const display =
    process.platform === 'darwin'
      ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      : focused
        ? screen.getDisplayMatching(focused.getBounds())
        : screen.getPrimaryDisplay();
  const existing = BrowserWindow.getAllWindows()
    .filter((w) => !w.isDestroyed())
    .map((w) => w.getBounds());
  return { bounds: newWindowBounds(display.workArea, existing), isMaximized: false, isFullScreen: false };
}

/**
 * 退出时把各主窗几何与「退出时开着的主窗口」(openWindowSeqs,按最近活动排序)等待落盘(关窗 closed 里的写是 void 异步,
 * 退出不等它)。没有开着的主窗口(macOS 关光窗口后退出)时保留运行期维护的列表。失败只告警,不阻断退出。
 */
export async function persistWindowStates(seqs: readonly number[], openSeqs: readonly number[]): Promise<void> {
  const explorerFile = path.join(app.getPath('userData'), EXPLORER_FILE_NAME);
  // macOS 同一显示器一次只能恢复一个原生全屏窗口(VSCode saveWindowsState):最后活动的窗口(openSeqs 末尾)优先,
  // 每块显示器其余的全屏窗口记为普通。
  if (process.platform === 'darwin') {
    const candidates = seqs.map((seq) => ({
      seq,
      display: knownWindowDisplays.get(seq),
      isFullScreen: knownWindowStates.get(seq)?.isFullScreen === true,
    }));
    for (const seq of fullScreenSeqsToDemote(candidates, openSeqs.at(-1) ?? null)) {
      const state = knownWindowStates.get(seq);
      if (state) knownWindowStates.set(seq, { ...state, isFullScreen: false });
    }
  }
  try {
    await withExplorerFileMutex(async () => {
      const payload = (await loadExplorer(explorerFile)) ?? defaultExplorerV3();
      let changed = false;
      if (openSeqs.length > 0 && JSON.stringify(payload.openWindowSeqs) !== JSON.stringify(openSeqs)) {
        payload.openWindowSeqs = [...openSeqs];
        changed = true;
      }
      for (const seq of seqs) {
        // 开着的窗口各自存为文件夹快照(退出 flush 之后;下次只恢复一个窗口时,其余文件夹再打开也能找回)。
        const segment = findWindowEntryBySeq(payload.windows, seq);
        if (segment && (await saveWindowEntryAsSnapshot(payload, segment))) changed = true;
        const state = knownWindowStates.get(seq);
        if (!state) continue;
        const entry = ensureWindowEntry(payload, seq);
        if (JSON.stringify(entry.windowState) === JSON.stringify(state)) continue;
        entry.windowState = state;
        changed = true;
      }
      if (changed) await writeExplorerFile(explorerFile, payload);
    });
  } catch (err: unknown) {
    console.warn('[explorer] persist window state on quit failed:', err);
  }
}

/** 启动恢复结束后才开始记「开着的主窗口」:恢复途中只开了一部分,此时落盘会把还没恢复的窗口从列表里抹掉。 */
let trackOpenWindowSeqs = false;
/** 上次记进 openWindowSeqs 的顺序(关窗 / 退出另行改写时可能过期:过期只会多读一次盘)。 */
let lastPersistedOpenSeqs: string | null = null;

/**
 * 把当前开着的主窗口记进 openWindowSeqs(见 updateOpenWindowSeqsOnOpen):新开主窗口后、启动恢复结束时各记一次,
 * 非正常退出(崩溃 / 强杀)后重启恢复的才是当时开着的窗口。退出流程里不记(退出时统一落盘)。失败只告警。
 */
function persistOpenWindowSeqs(): void {
  if (!trackOpenWindowSeqs || quitCommitted) return;
  // 聚焦很频繁:顺序与上次记下的相同就不读盘
  const key = orderByRecentFocus([...getActiveSeqs()], mainWindowFocusOrder).join(',');
  if (key === '' || key === lastPersistedOpenSeqs) return;
  const explorerFile = path.join(app.getPath('userData'), EXPLORER_FILE_NAME);
  void withExplorerFileMutex(async () => {
    if (quitCommitted) return;
    const openSeqs = orderByRecentFocus([...getActiveSeqs()], mainWindowFocusOrder);
    const payload = (await loadExplorer(explorerFile)) ?? defaultExplorerV3();
    if (updateOpenWindowSeqsOnOpen(payload, openSeqs)) await writeExplorerFile(explorerFile, payload);
    lastPersistedOpenSeqs = openSeqs.join(',');
  }).catch((err: unknown) => {
    console.warn('[explorer] persist open windows failed:', err);
  });
}

export function createMainWindow(opts: CreateMainWindowOpts) {
  const placement = initialWindowPlacement(opts.windowSeq);
  lastClosedWindowState = undefined;
  const win = new BrowserWindow({
    ...placement.bounds,
    // 同 VSCode 主窗最小尺寸(400×270):再小时工作台(侧栏 + dock + 状态栏)与对话框已无可用空间。
    minWidth: 400,
    minHeight: 270,
    // 同 VSCode defaultBrowserWindowOptions(window.clickThroughInactive 默认 true,Continuo 无此设置项):macOS 点击非活动
    // 窗口在激活的同时穿透到被点元素(不必先点一下激活再点一次)。
    acceptFirstMouse: process.platform === 'darwin',
    // `hiddenInset` 是 macOS 专属语义(隐藏标题栏但保留内嵌红绿灯按钮);Windows/Linux
    // 上它是未定义行为,可能导致 chrome 显示异常 → 非 darwin 用 'default' 原生标题栏。
    // (Windows/Linux 的自定义 chrome + 窗口控件 overlay 精修留作 follow-up。跨平台审计 P2)
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: currentWindowBackgroundColor(),
    webPreferences: buildCommonWebPreferences({ preload: PRELOAD }),
  });
  // 同 VSCode CodeWindow.applyState:多显示器(macOS / Windows)时先再设一次 bounds(目标屏分辨率大于主屏时构造参数
  // 不一定按目标屏生效,VSCode #74872 / #146499),再恢复最大化 / 全屏(普通矩形已按保存值设好,还原后回到它)。
  reapplyWindowBounds(win, placement.bounds, displayEnv());
  // 最大化 / 全屏二选一(VSCode WindowMode)。全屏:重启时多个窗口相继建出,macOS 在别的窗口进出全屏空间的过渡期间会
  // 忽略 setFullScreen → 同 popout 子窗,没进入就隔 1s 重试,最多 3 次。
  applyPopoutWindowMode(win, placement.isFullScreen ? 'fullscreen' : placement.isMaximized ? 'maximized' : undefined);

  const seq = opts.windowSeq;
  setWindowSeq(win.id, seq);
  // 带工作区建的窗口(打开文件夹 / 启动恢复)在 renderer 恢复并上报 root 之前就登记:紧接着再打开同一文件夹
  //(连点 / 连续 open-file)也能认出它已在这个窗口打开,聚焦而不是再开一个(见 focusWindowWithWorkspace)。
  if (opts.workspace !== undefined) setWorkspaceRoot(win.id, opts.workspace);
  touchMainWindowFocus(seq); // 新窗口建出即获焦
  persistOpenWindowSeqs();
  win.on('focus', () => {
    touchMainWindowFocus(seq);
    // 最近活动顺序也随聚焦落盘(末尾 = 崩溃后的首窗 / 焦点):只在开窗时记的话,开了新窗口又切回旧窗口工作,崩溃后焦点给的是新窗口
    persistOpenWindowSeqs();
  });
  wireFullScreenNotify(win); // macOS 标题栏:全屏时不给红绿灯留位
  // 须先于 wireWindowCloseFlush 挂:关窗流程的 close 监听会同步隐藏窗口,之后取到的状态不可信。
  win.on('close', () => captureWindowState(seq, win));
  // 崩溃 / 无响应提示(VSCode onWindowError)。须先于 wireWindowCloseFlush 挂:崩溃时先取脏 tab 快照列进提示框,
  // 之后 wireWindowCloseFlush 的文档作废监听才清掉脏态记账。
  const windowId = win.id;
  const webContentsId = win.webContents.id;
  wireWindowErrorDialogs(win, {
    t: getMainT,
    showMessageBox: (options) => showMessageBox(win, options),
    dirtySnapshot: () => dirtyStates.get(windowId),
    destroyPopouts: () => destroyPopoutsOf(webContentsId),
    close: () => {
      // 未保存改动已随 renderer 丢失(提示框已说明):不再弹「是否保存」。
      dirtyStates.delete(windowId);
      win.close();
    },
    isClosing: () => quitCommitted || closeFlowReleases.has(windowId) || flushedOnQuit.has(windowId),
  });
  wireWindowCloseFlush(win);

  win.on('closed', () => {
    // 先同步登记为关闭中,再退出活跃集:两者之间不能留出让其他窗口 LRU 摘掉本段的窗口期。
    closingSeqRefs.inc(seq);
    clearWindow(win.id);
    getWorkspaceTrust()?.clearWindow(win.id);
    releaseGitDirWatch(win.id);
    // 关窗当刻(同步)取:是否退出关窗、还剩哪些主窗口 —— 写盘在 mutex 里异步执行,届时状态可能已变。
    const userClosedDuringQuit = quitCommitted;
    const remainingSeqs = [...getActiveSeqs()];
    // 关掉的是最后一个主窗口(退出流程除外,同 VSCode quitRequested 时不记):记下它的几何,供之后新开的窗口沿用。
    if (!quitCommitted && windowSeqCount() === 0) lastClosedWindowState = knownWindowStates.get(seq);
    const focusIdx = mainWindowFocusOrder.indexOf(seq);
    if (!quitCommitted && focusIdx !== -1 && !remainingSeqs.includes(seq)) mainWindowFocusOrder.splice(focusIdx, 1);
    // 窗口级资源清理(scope / fs watcher / agent 授权)已移到覆盖全窗口的
    // browser-window-created → releaseWindowResources,主窗与 popout 统一处理。
    // 此处只保留主窗专属的 explorer.json 段落持久化(popout 无 windowSeq 段)。
    const explorerFile = path.join(app.getPath('userData'), EXPLORER_FILE_NAME);
    void withExplorerFileMutex(async () => {
      try {
        const payload = (await loadExplorer(explorerFile)) ?? defaultExplorerV3();
        const entry = ensureWindowEntry(payload, seq);
        // 按文件夹的会话快照(段已随关窗 flush 落盘):先存快照,再移出 openWindowSeqs(同一次写盘)。之后再打开这个文件夹
        // 按快照恢复。BDD: src/__tests__/workspace-snapshot/
        await saveWindowEntryAsSnapshot(payload, entry);
        entry.lastClosedAt = closedAtNow();
        const windowState = knownWindowStates.get(seq);
        if (windowState) entry.windowState = windowState;
        if (!userClosedDuringQuit) updateOpenWindowSeqsOnUserClose(payload, seq, remainingSeqs);
        const protectedSeqs = lruProtectedSeqs();
        // 启动恢复未结束时不补写:即将被恢复的段还不在保护集(恢复后开着,补写的启动时刻会让它下次偏旧)。
        if (!isStartupRestoreInFlight()) stampMissingClosedAt(payload, protectedSeqs);
        pruneLRUClosed(payload, LRU_MAX_CLOSED, protectedSeqs);
        await writeExplorerFile(explorerFile, payload);
      } finally {
        // 自身段已落盘(或写失败)→ 解除保护;放在 mutex 体内,不另起派生 promise 制造未处理拒绝。
        closingSeqRefs.dec(seq);
      }
    }).catch((err: unknown) => {
      // 读失败(当前态未知)/ 超总量拒写(PAYLOAD_TOO_LARGE)时不覆盖文件;只记日志,不留未处理 rejection。
      console.warn('[explorer] persist closed window segment failed:', err);
    });
  });

  win.webContents.setWindowOpenHandler((details) => windowOpenHandler(details, win.webContents.id));

  // 多窗口:opts.workspace + opts.windowSeq 走 query string,renderer
  // parseInitialWorkspace / parseInitialWindowSeq 接收。dev loadURL 与 prod
  // loadFile 都加 query;loadFile 第二参支持 query 字段。
  // query 由 main 自己构造,只含这三项。
  const queryParts = buildRendererQuery({
    windowSeq: String(seq),
    workspace: opts.workspace,
    fresh: opts.fresh,
  });

  // 边界(E299):dev env URL 解析失败(缺失/畸形,开发误配)→ parseDevRendererUrl 返 null,回退 loadFile,
  // 不让 new URL 同步抛崩溃 createMainWindow(应用启动无窗口)。
  const devUrl = devRendererUrl();
  if (devUrl) {
    for (const key in queryParts) {
      if (!Object.prototype.hasOwnProperty.call(queryParts, key)) continue;
      devUrl.searchParams.set(key, queryParts[key]!);
    }
    win.loadURL(devUrl.toString());
  } else {
    win.loadFile(RENDERER_FILE, { query: queryParts });
  }

  // race(R41):每个新窗口上报协议监听就绪(PROTOCOL_READY)后都排空协议队列 —— 无就绪窗口期入队的
  // co:// 由「下一个就绪的任意窗口」消费。文档换掉(reload / 崩溃 / 主框架加载失败)后旧文档的监听随之失效 →
  // 就绪作废,等新文档重新上报(判定与 agent 授权共用 lib/renderer-document-gone)。
  onRendererDocumentGone(win.webContents, () => protocolReadyContents.delete(win.webContents));

  return win;
}

// popout 子窗 → 打开它的 webContents id(主窗崩溃后一并销毁它的子窗,见 window-error-dialogs)。
const popoutOpenerIds = new WeakMap<BrowserWindow, number>();

/** 销毁某主窗(webContents id)打开的全部 popout 子窗(含子窗再弹出的)。 */
function destroyPopoutsOf(rootWebContentsId: number): void {
  const windows = BrowserWindow.getAllWindows()
    .filter((w) => !w.isDestroyed())
    .map((w) => ({ win: w, webContentsId: w.webContents.isDestroyed() ? null : w.webContents.id }));
  for (const { win } of popoutsOpenedBy(rootWebContentsId, windows, (e) => popoutOpenerIds.get(e.win))) {
    if (!win.isDestroyed()) win.destroy();
  }
}

/** popout 建窗参数里的位置尺寸(windowOpenHandler 总给出 x / y;宽高是内容尺寸)多显示器时再设一次。 */
function reapplyPopoutBounds(child: BrowserWindow, options: Electron.BrowserWindowConstructorOptions): void {
  const { x, y, width, height } = options;
  if (child.isDestroyed() || x === undefined || y === undefined || width === undefined || height === undefined) return;
  reapplyWindowBounds(child, { x, y, width, height }, displayEnv(), options.useContentSize === true);
}

// 给所有新创建的 webContents(包括 dockview popout 的子窗口)装上 windowOpenHandler 与导航守卫。
// 这样从 popout 再 popout 也走我们的同一套安全策略;导航规则 dev 与打包版一致(见 window-open-policy)。
app.on('web-contents-created', (_evt, contents) => {
  contents.setWindowOpenHandler((details) => windowOpenHandler(details, contents.id));
  // 重启恢复的 popout 以 show:false 建出(见 windowOpenHandler)→ 不抢焦点地显示,主窗保持键盘焦点。
  contents.on('did-create-window', (child, { frameName, options }) => {
    popoutOpenerIds.set(child, contents.id);
    // 同主窗(VSCode auxiliaryWindow.applyState):多显示器时按建窗参数再设一次 bounds;须在量窗框 / 推状态与套用最大化 / 全屏之前。
    reapplyPopoutBounds(child, options);
    forwardPopoutMoves(child, contents);
    // 先订阅(建窗时是普通状态,量窗框、推一次普通矩形),再套用恢复的最大化 / 全屏。
    forwardPopoutWindowState(child, contents);
    const mode = takeClaimedPopoutWindowMode(contents.id, frameName);
    if (!child.isDestroyed() && !child.isVisible()) child.showInactive();
    if (!child.isDestroyed()) applyPopoutWindowMode(child, mode);
    // popout 子窗聚焦 = 它的主窗口在活动(重启后焦点回到这个主窗口)。
    child.on('focus', () => {
      const owner = contents.isDestroyed() ? null : BrowserWindow.fromWebContents(contents);
      const seq = owner ? getWindowSeq(owner.id) : null;
      if (seq === null) return;
      touchMainWindowFocus(seq);
      persistOpenWindowSeqs();
    });
  });
  installNavigationGuard(contents, isOwnRendererUrl, openExternalFromPage, isPageReloadAllowed);
});

// ─────────────────────────────────────────────────────
// Application menu(issue #23 衍生 UX:可见入口)
// macOS 标准 template + File 项加 New Window / Open Folder in New Window…
// 跨平台:Linux/Windows menu 同款 File 项。
// ─────────────────────────────────────────────────────

/** 聚焦 windowSeq 对应的主窗口(启动恢复完把焦点交给上次最后活动的窗口);不存在 / 已在关闭 → 不动。 */
function focusMainWindowBySeq(seq: number): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed() || getWindowSeq(w.id) !== seq) continue;
    if (!w.isVisible() && !w.isMinimized()) return;
    if (!w.isFocused()) w.focus();
    return;
  }
}

/** 路径是已存在的目录(不存在 / 无权限 / 非目录 → false)。argv / open-file / 冷启动目录判定共用。 */
function isDirectorySync(p: string): boolean {
  try {
    return nodeFs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * isDirectorySync 的异步版:启动窗口恢复 / 运行期 open-file 用,慢挂载 / 断开网络盘不阻塞 main(性能
 * 审计 #7);经全局目录判定闸,失联挂载点上的在途 stat 不占满 libuv 线程池。
 */
async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await statDirGated(p)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * 开一个新主窗:分配新的 windowSeq;给了 workspace 则以它为 root 且 fresh(用户显式打开,不沿用该
 * seq 的历史持久化段),不给则是空白新窗。菜单 / Dock 菜单 / argv / open-file / 冷启动多目录共用。
 */
function openWorkspaceWindow(workspace?: string): Promise<void> {
  return openWorkspaceWindowWith(createRuntimeMainWindow, workspace);
}

/**
 * 运行期开新主窗口的唯一出口(菜单 / Dock 菜单 / Dock 点击 / open-file / second-instance / renderer 新建窗口 / 冷启动多目录):
 * 退出流程进行中不建窗 —— 新窗口不在 before-quit 取的窗口快照里,最后 app.quit() 关它时 close 被关窗 flush 拦下,
 * Electron 取消退出而 MCP host / PTY 已清理,应用停在没有窗口的半退出状态。确认阶段排到「取消退出」后再建,
 * 退出确定后丢弃。退出期间新发起的开窗意图已在 openWorkspaceWindowWith 整条排队(出队时重新去重);这里只兜
 * 启动首窗与退出开始前已在途的意图。onCreated:建出后对新窗口做的事(排队菜单命令)。
 */
function createRuntimeMainWindow(opts: CreateMainWindowOpts, onCreated?: (win: BrowserWindow) => void): void {
  windowOpenGate
    .run(() => {
      const win = createMainWindow(opts);
      onCreated?.(win);
    })
    .catch(() => undefined); // 排队后执行失败已由闸记录;立即执行的同步抛错照常抛给调用方
}

/**
 * 主进程开窗入口(菜单 / Dock 菜单 / open-file / second-instance / 冷启动多目录)失败时的提示:无 main→renderer
 * 推送通道,弹原生错误框(有聚焦窗口则挂其上)。经 runWindowOpen 调用,见 lib/run-window-open。
 */
const windowOpenFailureUi: WindowOpenFailureUi = {
  t: getMainT,
  showError: (message, detail) => {
    const opts = { type: 'error' as const, message, detail };
    showMessageBox(BrowserWindow.getFocusedWindow(), opts).catch((err: unknown) => {
      console.warn('[window-open] showMessageBox failed', err);
    });
  },
};

async function openFolderInNewWindow(): Promise<void> {
  // 挂在获焦窗口上(菜单 / 快捷键作用于它;同 VSCode dialogMainService 的 getFocusedWindow 兜底);没有窗口 → 独立对话框。
  // 默认位置(VSCode defaultFolderPath,按窗口):获焦窗口(popout 子窗算它的主窗)工作区根的上级目录;没有 → 主目录。
  const focused = BrowserWindow.getFocusedWindow();
  const owner = menuCommandTargetWindow(focused ?? undefined);
  const root = owner ? getWindowWorkspaceRoot(owner.id) : null;
  const r = await showOpenDialogAt(
    { properties: ['openDirectory'], defaultPath: root ? path.dirname(root) : undefined },
    focused,
  );
  if (r.canceled || r.filePaths.length === 0) return;
  await openWorkspaceWindow(r.filePaths[0]!);
}

/** 还有打开的主窗口(popout 子窗不算;已销毁的关窗中间态不算)。 */
function hasOpenMainWindow(): boolean {
  return BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && getWindowSeq(w.id) !== null);
}

/** 开一个空白新窗口,布局就绪后在其中执行菜单命令(macOS 关光窗口后的 新建文本文件 / 打开最近,见 pending-window-commands)。 */
function openWindowThenRun(id: MenuCommandId): Promise<void> {
  return openWorkspaceWindowWith((opts) => createRuntimeMainWindow(opts, (win) => queueWindowCommand(win.id, id)));
}

/**
 * 没有窗口时的 文件 → 清除最近打开…(VSCode menubar fallback → workspacesHistoryMainService.clearRecentlyOpened({ confirm: true })):
 * main 直接弹确认(无父窗口 → 应用级对话框),确认后清空「最近打开」文件夹列表与系统最近列表。Quick Open 的最近文件在各窗口
 * renderer 存储里,无窗口时清不到(VSCode 的 main 兜底同样只清 workspacesHistory)。
 */
async function clearRecentlyOpenedFromMenu(): Promise<void> {
  const t = getMainT();
  const opts: Electron.MessageBoxOptions = {
    type: 'warning',
    buttons: [t('clear_history.clear'), t('common.cancel')],
    cancelId: 1,
    noLink: true,
    message: t('clear_history.confirm_recently_opened'),
    detail: t('clear_history.irreversible'),
  };
  const { response } = await showMessageBox(BrowserWindow.getFocusedWindow(), opts);
  if (response !== 0) return;
  await clearRecentRootsFromMain();
}

/** 应用菜单里依赖本组合根的动作(开窗 / 重新加载);模板见 app-menu.ts。 */
const appMenuActions: AppMenuActions = {
  hasOpenWindow: hasOpenMainWindow,
  lastActiveWindow: () => {
    const seq = mainWindowFocusOrder.at(-1);
    return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && getWindowSeq(w.id) === seq);
  },
  runInNewWindow: (id) => {
    void runWindowOpen(() => openWindowThenRun(id), windowOpenFailureUi);
  },
  clearRecentlyOpened: () => {
    clearRecentlyOpenedFromMenu().catch((err: unknown) => {
      console.warn('[recent] clear recently opened failed', err);
    });
  },
  newWindow: () => {
    void runWindowOpen(() => openWorkspaceWindow(), windowOpenFailureUi);
  },
  openFolderInNewWindow: () => {
    void runWindowOpen(openFolderInNewWindow, windowOpenFailureUi);
  },
  reloadWindow: (win, ignoreCache) => {
    void reloadMainWindow(win, ignoreCache);
  },
  openHelpLink: (url) => {
    openHelpLink(url);
  },
  showAbout: (win) => {
    showAboutDialog(getMainT(), win).catch((err: unknown) => {
      console.warn('[about] showMessageBox failed', err);
    });
  },
};

// macOS:菜单按「有无主窗口」构建(无窗口时命令项置灰 / 走兜底);窗口数在 0 与非 0 之间变化时重建(VSCode menubar
// onDidChangeWindowsCount)。null = 尚未构建。
let menuBuiltWithWindow: boolean | null = null;

export function buildAppMenu(t: MainT): Menu {
  menuBuiltWithWindow = hasOpenMainWindow();
  return Menu.buildFromTemplate(appMenuTemplate(t, appMenuActions));
}

function refreshMenuForWindowCount(): void {
  if (process.platform !== 'darwin' || menuBuiltWithWindow === hasOpenMainWindow()) return;
  rebuildAppMenu();
}


/** macOS dock 右键菜单(locale 依赖)。启动 + setLocale 后都要(重)建,否则切语言
 * 后 dock 菜单标签永久停留旧语言。Linux/Windows 无 dock 跳过。 */
function setDockMenu(): void {
  if (process.platform !== 'darwin' || !app.dock) return;
  const t = getMainT();
  app.dock.setMenu(
    Menu.buildFromTemplate([
      {
        label: t('menu.file.new_window'),
        click: () => {
          void runWindowOpen(() => openWorkspaceWindow(), windowOpenFailureUi);
        },
      },
      {
        label: t('menu.file.open_folder_in_new_window'),
        click: () => {
          void runWindowOpen(openFolderInNewWindow, windowOpenFailureUi);
        },
      },
    ]),
  );
}

/** 由 i18n.ipc setMenuRebuilder 注册；setLocale 后被调，整体重建 application menu + dock menu。 */
function rebuildAppMenu(): void {
  if (process.env['CONTINUO_E2E'] === '1') return;
  Menu.setApplicationMenu(buildAppMenu(getMainT()));
  setDockMenu();
}

// popout 子窗口禁止刷新。
// 原因:dockview 用 portal 把 panel 注到子窗 body,reload 清空 portal 目标
// 但 main 端 dockview state 还在 → 子窗黑屏。
// 刷新入口都在别处拦下:菜单「重新加载窗口」/ 命令在子窗获焦时改为重载所属主窗(app-menu reloadOwnerWindow / 命令面板 IPC 的
// 发起方即主窗;VSCode 辅助窗口的 Reload Window 同样重载整个工作台),reloadMainWindow 对 popout 仍直接返回兜底;页面自行刷新由
// installNavigationGuard 拦;这里只去掉 popout 的窗口菜单(Windows / Linux)。不在键盘层吞 ⌘R / ⌃R / F5:Electron 没有
// 内建的刷新快捷键,吞掉只会让子窗终端的 ⌃R(反向搜索)/ F5、mac ⌃R「打开最近」、⇧F5「停止调试」失效(VSCode 辅助窗口不拦按键)。
// 窗口获焦:比对该窗口工作区根的 dev / ino(固定目录上的卷卸载 / 挂回没有 fs 事件,见 checkWindowRootPresence)。
app.on('browser-window-focus', (_evt, win) => checkWindowRootPresence(win.id));

app.on('browser-window-created', (_evt, win) => {
  // 窗口级资源清理:主窗 / 新窗 / dockview popout 子窗一视同仁(popout 不走
  // createMainWindow,镜像 terminal.ipc 的 windowClosedCleanup 覆盖全窗口挂法)。
  // webContents id ≠ BrowserWindow id 且 'closed' 后 webContents 已销毁不可读 →
  // 在创建期(此刻 webContents 存活)先捕获 wcId。
  const wcId = win.webContents.id;
  // agent 授权:从此刻(首次加载之前)起跟踪该窗口的 renderer 是否已能显示授权弹窗。
  watchAgentAuthRenderer(win);
  // 可编辑元素原生右键菜单(剪切 / 复制 / 粘贴 / 全选);渲染层 preventDefault 的区域不触发(见模块注释)。
  installEditContextMenu(win, getMainT);
  // 统一缩放级别(设置项 window.zoomLevel):主窗与 popout 子窗每次加载都套用,不用 Chromium 按 URL 记的级别。
  trackWindowZoom(win.webContents);
  // macOS 菜单按「有无主窗口」构建:窗口创建 / 关闭后(下一轮:建窗时 windowSeq 随后才登记,关窗时 closed 监听里才退出活跃集)
  // 按窗口数重建(见 refreshMenuForWindowCount)。
  setImmediate(refreshMenuForWindowCount);
  win.once('closed', () => {
    setImmediate(refreshMenuForWindowCount);
    void debugService.killByOwner(win.id, 'window-closed').catch((err) => {
      console.warn('[debug] killByOwner failed during window close', err);
    });
    releaseWindowResources(win.id, wcId);
  });

  win.webContents.once('did-finish-load', () => {
    if (!isPopoutUrl(win.webContents.getURL())) return;
    win.setMenu(null);
  });
});

// M-Plugin v4.4:co:// 协议处理(原 co://,v0.2 改名 Continuo)
// macOS:open-url(用户点 co://...);Windows / Linux:single-instance argv

const PROTOCOL = PROTOCOL_SCHEME;

function dispatchProtocolUrl(url: string): void {
  // race(R39):只投给已就绪(renderer 经 preload 上报 PROTOCOL_READY、onProtocolUrl 已挂)的窗口;
  // 无就绪窗口时入队,由之后第一个上报就绪的窗口排空。见 routeProtocolUrl。
  routeProtocolUrl(url, {
    windows: BrowserWindow.getAllWindows(),
    channel: PLUGINS_CHANNELS.PROTOCOL_URL,
    pending: pendingProtocolUrls,
    isReady: (w) => protocolReadyContents.has(w.webContents),
  });
}

registerDefaultProtocolClient(app, PROTOCOL, { defaultApp: process.defaultApp === true });

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv, workingDirectory) => {
    // co:// 深链(大小写无关,见 extractProtocolUrl)
    const url = extractProtocolUrl(argv, PROTOCOL);
    if (url) dispatchProtocolUrl(url);
    // Windows/Linux:运行中通过 OS/CLI 传入的目录 argv(如 "用 Continuo 打开文件夹")
    // 此前被忽略 → 在已有实例里按目录打开新窗口(跨平台审计 P2)。只按形态取候选、不同步 stat
    //(运行期同步 stat 遇失联网络盘会冻结 main);是否目录由 openPathInNewWindow 的异步闸判定。
    // 逐个判定(不并发占满 openInFlight),实际打开数封顶 MAX_STARTUP_DIRS(与冷启动同):无效候选不挤掉后面的目录。
    // 相对路径(`continuo .`)按第二个实例的当前目录解析(VSCode 同)
    const candidates = pickArgvPathCandidates(argv, { skipFirstArg: !!process.defaultApp, cwd: workingDirectory });
    // 开窗失败(explorer.json 读写失败)在首个失败处停止,只提示一次。
    void runWindowOpen(async () => {
      let opened = 0;
      for (const candidate of candidates) {
        if (opened >= MAX_STARTUP_DIRS) break;
        if (await openPathInNewWindow(candidate)) opened += 1;
      }
    }, windowOpenFailureUi);
    // 聚焦主窗(优先非 popout、跳过关窗中间态),与其它「选一个主窗」入口同一规则。
    const target = pickMainWindowPreferNonPopout();
    if (target) {
      if (target.isMinimized()) target.restore();
      target.focus();
    }
  });
}

app.on('open-url', (event, url) => {
  event.preventDefault();
  dispatchProtocolUrl(url);
});

// ─────────────────────────────────────────────────────
// macOS open-file:用户拖文件夹到 Dock 图标 / 用 "Open With Continuo"。
// 拿到目录路径 → 在新窗口打开;文件路径暂忽略(后续 Phase 接 editor)。
// 冷启时事件可能在 whenReady 之前触发,缓冲到 ready 后处理。
// ─────────────────────────────────────────────────────
const pendingOpenPaths: string[] = [];
// Issue #45:CLI / dock 拖入(Windows/Linux 走 argv) 路径与 macOS open-file 共用同一
// 缓冲池;skipFirstArg 在 dev (electron .) 跳掉 argv[1] 的 cwd,skipAll 在 E2E 模式
// 完全禁用,避免 Playwright launcher 的 argv 误触发 dock mode。
pendingOpenPaths.push(
  ...pickArgvFolders(
    process.argv,
    isDirectorySync,
    {
      skipFirstArg: !!process.defaultApp,
      skipAll: process.env['CONTINUO_E2E'] === '1',
      cwd: process.cwd(),
    },
  ),
);

// 边界(E59,E58 运行期 sibling):macOS open-file 在 app ready 后直接走本入口,绕过冷启动
// pendingOpenPaths/pickStartupMode 的数量/长度上限。畸形/自动化 open-file 事件可在运行中连续送入
// 大量目录或超长路径 → 对每个先同步 statSync + 批量 allocateWindowSeq/createMainWindow,主进程
// 同步 I/O 卡顿 + 批量开窗。复用启动路径长度守卫(超长不 stat)+ 运行期并发开窗上限;目录判定已改异步。
let openInFlight = 0;
/**
 * 按目录开新窗口;返回是否打开了(非目录 / 非法 / 并发超限 → false)。onMissing:路径不存在(ENOENT / ENOTDIR)时调用
 * (open-file 传;argv 候选只按形态取,不存在照旧静默跳过)。
 */
async function openPathInNewWindow(absPath: string, onMissing?: (p: string) => Promise<void>): Promise<boolean> {
  // 超长/非法路径先跳过,绝不对其 stat。
  if (!isWithinStartupPathLimit(absPath)) {
    console.warn('[open-file] dropping invalid/oversize path');
    return false;
  }
  // 运行期并发开窗上限:挡 open-file 事件洪水批量开窗(冷启动有 pickStartupMode 上限,运行期靠此)。
  if (openInFlight >= MAX_STARTUP_DIRS) {
    console.warn(
      `[open-file] too many concurrent opens (>= ${MAX_STARTUP_DIRS}), dropping`,
    );
    return false;
  }
  openInFlight += 1;
  let kind: OpenPathKind;
  try {
    // 运行期异步判定:同步 stat 遇慢挂载 / 失联网络盘会冻结整个 main(在途判定也计入 openInFlight)。
    kind = await probeOpenPath(statDirGated, absPath);
    if (kind === 'directory') {
      await openWorkspaceWindow(absPath);
      return true;
    }
  } finally {
    openInFlight -= 1;
  }
  // 不存在 → onMissing(提示不占开窗并发名额);无权限 / 非目录 → 跳过
  if (kind === 'missing') await onMissing?.(absPath);
  return false;
}

/** open-file 指向不存在的路径:从最近打开移除并提示(见 lib/open-missing-path)。 */
function reportMissingOpenFilePath(p: string): Promise<void> {
  return reportMissingOpenPath(p, {
    t: getMainT(),
    removeRecent: removeRecentRootFromMain,
    showMessageBox: (options) => showMessageBox(BrowserWindow.getFocusedWindow(), options),
  }).catch((err: unknown) => {
    console.warn('[open-file] missing-path prompt failed', err);
  });
}

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (!app.isReady()) {
    pendingOpenPaths.push(filePath);
    return;
  }
  void runWindowOpen(() => openPathInNewWindow(filePath, reportMissingOpenFilePath), windowOpenFailureUi);
});

// Agent Terminal MCP host(P1):启动 HTTP server,把 token / url 通过 env
// 注入到所有 PTY → 用户在 terminal 跑 claude / codex 时反连本机 host。
// P4+ C 方案:同时启 stdio server(unix socket),Claude Code 走 stdio 配置一次永久使用。
let mcpHost: McpHost | null = null;
let mcpStdio: StdioSocketServer | null = null;
let mcpRevokerWiring: McpRevokerWiring | null = null;
// stdio server 在首窗创建后 void 启动;退出清理先等它结束再 close(否则 listen 晚于 close → socket 残留)。
let mcpStdioStarting: Promise<void> = Promise.resolve();
// Stop hook broker 的停止函数(MCP host 启动成功后赋值),由 before-quit 不可逆清理阶段调用。
let stopHookBroker: (() => Promise<void>) | null = null;

// MCP create_session 的 PTY 创建入口(窗口查找 + 归属到调用方 + autorun),实现见 ipc/terminal.ipc。
const createSessionForAgent = makeAgentCreateSession();
const getSessionOwner = (id: string): number | null =>
  terminalSessions.get(id)?.ownerWindowId ?? null;

/** MCP 工具(终端 / debug / 插件三个域)共用的授权入口:交 agent-auth.service 判定,已授权域直接放行,未授权才转 renderer 弹窗。 */
// 弹窗说明(调用方 token → 发起终端、请求参数)只作显示,见 requestAgentAuth。
const ensureAgentAuthorized: EnsureAuthorized = (ownerWindowId, method, external, request) =>
  requestAgentAuth({
    method,
    ownerWindowId,
    external,
    ...(request?.callerToken ? { callerToken: request.callerToken } : {}),
    ...(request?.params ? { details: request.params } : {}),
  });

async function startMcpHost(): Promise<void> {
  let brokerStarted = false;
  const hookEventsDir = hookEventsDirFor(app.getPath('userData'));
  const broker = createHookFileBroker(hookEventsDir);
  try {
    await ensureHookEventsDir(hookEventsDir); // 0700(多用户 Linux:事件含会话内容)
    try {
      await broker.start();
      brokerStarted = true;
      // 窗口关闭时取消该窗口仍在 block 的 await_stop_hook 等待者(审计 #3)。
      setStopHookCanceller((windowId) => {
        try {
          broker.cancelByWindow(windowId);
        } catch {
          // ignore — 关闭路径尽力而为
        }
      });
      // 会话退出 / 关 tab / kill 时立即结束其 await_stop_hook 等待者(否则挂到 timeout_sec)。
      cancelStopHookWaitersOnSessionEnd(broker, terminalSessions);
    } catch (err) {
      console.warn(
        '[hook-bridge] broker.start failed, await_stop_hook will be unavailable:',
        err,
      );
    }
    // 安全(F3):cwd 与会话同一解析(resolveTerminalCwd,缺省回退窗口 workspace 根),且须在调用方窗口
    // workspace 根之内、不得是 home 或其祖先 —— 否则不装(会话照建,stop_hook_installed:false)。
    const installStopHook = async (
      cwd: string | undefined,
      agentLabel: string,
      ownerWindowId: number,
    ) =>
      installStopHookInWorkspace({
        cwd,
        workspaceRoot: getWindowWorkspaceRoot(ownerWindowId),
        homeDir: os.homedir(),
        runner: inferRunner(agentLabel),
        hookEventsDir,
        resolveCwd: resolveTerminalCwd,
      });
    const initialTools = [
      ...makeTerminalMcpTools({
        sessionStore: terminalSessions,
        service: termService,
        getSessionOwner,
        getSessionController: (id) => terminalSessions.getController(id),
        ensureAuthorized: ensureAgentAuthorized,
        createSession: createSessionForAgent,
        installStopHook,
        getWorkspaceRoot: getWindowWorkspaceRoot,
        // 安全:await_stop_hook 与 read_output 同走 auth + per-session capability 门控
        //(会返回 transcript_path / last_assistant_message,不得被同窗口他方消费)。
        awaitStopHookTool: brokerStarted
          ? createAwaitStopHookTool({
              broker,
              getSessionMeta: (sessionId, ctx) => {
                const session = terminalSessions.get(sessionId);
                if (!session || session.ownerWindowId !== ctx.ownerWindowId) {
                  return null;
                }
                return session;
              },
            })
          : undefined,
      }),
      ...makeDebugMcpTools({
        service: debugService,
        getSessionOwner: (id) => debugSessions.get(id)?.ownerWindowId ?? null,
        getSessionController: (id) =>
          debugSessions.get(id)?.controllerToken ?? null,
        ensureAuthorized: ensureAgentAuthorized,
      }),
    ];
    // 安全(F1):HTTP session 释放 / token 吊销回收其在途创建与 debug 会话;空闲驱逐跳过名下仍有活跃资源的 session。
    const revokerWiring = createMcpRevokerWiring({
      debugService,
      cancelAgentTerminalCreates,
      hasAgentTerminalCreates,
      hasLiveSessionForController: terminalSessions.hasLiveSessionForController,
    });
    mcpRevokerWiring = revokerWiring;
    const host = await createMcpHost({ initialTools, ...revokerWiring.hostOptions });
    mcpHost = host;
    setMcpEnvProvider((windowId: number) =>
      createContinuoMcpEnv({
        windowId,
        url: host.url,
        issueToken: (id) => host.issueWindowToken(id),
        // 注入本实例的 stdio 端点(Windows 为本次启动的随机管道名,POSIX 为 <userData>/mcp.sock),终端里的
        // proxy 直连本实例(见 resolveStdioSocketPath)。POSIX 上若不注入,dev 实例终端里的 proxy 会按候选顺序
        // 优先连 packaged 的 socket,用 dev token 发 hello 必败。用户在 MCP 配置 env 里显式设置的
        // CONTINUO_MCP_SOCKET 会覆盖 PTY env(行为不变)。
        stdioSocketPath: resolveStdioSocketPath(),
      }),
    );
    // 给 agent-auth service 注入 host 引用,撤销时 rotate token。
    setMcpHostRef(mcpHost);
    // 授权弹窗开始显示时让用户看得到(主窗被自己的 popout 子窗盖住 → moveTop、未获焦 → flashFrame)。
    setAgentAuthAttention(agentAuthAttention);
    setMcpRevokers(revokerWiring.revokers(mcpHost));
    setAgentAuthControllerTeardown({
      // 含在途 launch 的调用方:会话尚未登记,只列已登记会话的话撤销时漏掉它们(见 DebugService.listControllerTokens)。
      listControllerTokens: () => debugService.listControllerTokens(),
      killByController: (controllerToken, reason) => {
        void debugService.killByController(controllerToken, reason).catch((err) => {
          console.warn('[debug] killByController failed during revoke', err);
        });
      },
    });
    // 只在主 before-quit 的不可逆清理阶段停止(见 stopHookBroker):此前另挂一次性的退出监听,
    // 在退出一开始就停,用户取消退出后 broker 不会重启,await_stop_hook 直到重启应用都不可用。
    if (brokerStarted) {
      stopHookBroker = async () => {
        try {
          await broker.stop();
        } catch {
          // ignore shutdown races
        }
      };
    }
	 
    console.log(`[mcp-host] listening on ${mcpHost.url}`);
  } catch (err) {
    if (brokerStarted) {
      try {
        await broker.stop();
      } catch {
        // ignore cleanup races
      }
    }
	 
    console.warn(
      '[mcp-host] failed to start, agent terminal MCP unavailable',
      err,
    );
  }
}

/**
 * stdio CLI proxy 路径:
 *  - packaged app:`<resourcesPath>/continuo-mcp-stdio.mjs`(electron-builder
 *    extraResources 拷过去);Linux AppImage 等临时挂载位置 → `<userData>/bin/` 稳定副本
 *  - dev:`scripts/continuo-mcp-stdio.mjs`(项目根)
 */
function resolveStdioCliPath(): Promise<string | undefined> {
  if (app.isPackaged) {
    // 安全:Linux AppImage 的 resourcesPath 是运行期临时挂载点(退出即消失、名字他人可见可抢注),
    // 不可持久写进 ~/.claude.json → 复制到 <userData>/bin 稳定副本;复制失败返回 undefined(不提供命令)。
    return resolveStdioCliPathForConfig({
      sourcePath: path.join(process.resourcesPath, STDIO_CLI_FILE_NAME),
      userDataDir: app.getPath('userData'),
      unstable: isUnstableResourcesPath(process.resourcesPath),
    });
  }
  // dev:从 main 的 __dirname(out/main/)往上找项目根
  return Promise.resolve(path.resolve(__dirname, '..', '..', 'scripts', STDIO_CLI_FILE_NAME));
}

/**
 * stdio socket / named pipe 路径(跨平台):
 *  - macOS / Linux:`<userData>/mcp.sock`(unix socket,文件系统)
 *  - Windows:`\\.\pipe\continuo-mcp-<用户哈希>-<128 bit 随机>`,本进程首次调用时生成、此后不变
 *   (命名空间全机共享,可预测名会被其它用户抢注骗走 hello token,见 createWindowsStdioPipeName)。
 *    proxy 经 PTY env CONTINUO_MCP_SOCKET 或 `<userData>/mcp-pipe` 发现文件拿到名字;
 *    单实例 lock 保证每个 userData 只有一个实例写发现文件。
 */
let windowsStdioPipePath: string | null = null;
function resolveStdioSocketPath(): string {
  if (process.platform === 'win32') {
    windowsStdioPipePath ??= createWindowsStdioPipeName(os.userInfo());
    return windowsStdioPipePath;
  }
  return path.join(app.getPath('userData'), 'mcp.sock');
}

async function startMcpStdioServer(): Promise<void> {
  if (!mcpHost) {
     
    console.warn('[mcp-stdio] http host not started, skipping stdio');
    return;
  }
  const socketPath = resolveStdioSocketPath();
  try {
    mcpStdio = await createStdioSocketServer({
      socketPath,
      discoveryFile: process.platform === 'win32'
        ? path.join(app.getPath('userData'), STDIO_PIPE_DISCOVERY_FILE)
        : undefined,
      tools: mcpHost.tools,
      serverInfo: mcpHost.serverInfo,
      resolveWindowId: (token) => mcpHost!.resolveWindowId(token),
      // 安全:token 吊销 / 轮换 → 已绑定的 stdio 连接立即失效、在途调用取消、其身份名下的在途创建与 debug 会话回收。
      // 连接断开 → 回收其 debug 会话(见 mcp-revoker-wiring)。HTTP subject 随 session 释放 / token 吊销 /
      // 窗口关闭 / 撤销回收,同在该模块。
      ...mcpRevokerWiring?.stdioOptions,
    });
    console.log(`[mcp-stdio] listening on ${mcpStdio.socketPath}`);
    const cliPath = await resolveStdioCliPath();
    // 安全(AppImage 老用户迁移):~/.claude.json 里存量的临时挂载路径条目只读检查并提示(仅 Linux,不阻塞启动)
    void warnIfLegacyUnstableClaudeConfig({
      homeDir: os.homedir(),
      claudeAddCommand: cliPath ? buildClaudeAddCommand(cliPath) : undefined,
      t: getMainT(),
      // 有获焦窗口则挂其上(同 VSCode dialogMainService.showMessageBox 的 getFocusedWindow 兜底);启动早期没有 → 独立对话框
      show: (opts) => showMessageBox(BrowserWindow.getFocusedWindow(), opts),
      writeClipboard: (text) => clipboard.writeText(text),
    });
    if (!cliPath) {
      // fail-closed:没有稳定 CLI 路径就不提供命令(配置保持为空,状态栏显示不可用),绝不给临时挂载路径
      return;
    }
    const claudeAddCommand = buildClaudeAddCommand(cliPath);
    // 打印推荐的 claude mcp add 命令,用户复制即可一次配置永久使用
     
    console.log(
      '[mcp-stdio] one-shot config (Claude Code):\n' +
        `  ${claudeAddCommand}`,
    );
    // 缓存配置给状态栏"复制 MCP 配置"按钮用
    setStdioConfig({ claudeAddCommand });
  } catch (err) {
     
    console.warn(
      '[mcp-stdio] failed to start, stdio MCP transport unavailable',
      err,
    );
  }
}

// 启动窗口恢复取消标志:目录判定 async 后,慢 stat 期间用户可关掉最后一个窗口 / 触发退出;此后
// 恢复不得再建窗(否则 macOS 窗口「复活」,或新窗落在 before-quit 已取快照之外绕过 flush / 清理)。
// 单向置位:退出被中止(用户取消确认)也不恢复 —— 余下的恢复窗用户可手动再开,不值得冒险。
let startupRestoreCancelled = false;

// 仅 CONTINUO_E2E:退出清理时把系统剪贴板还原成启动快照(非 E2E 为 null)。
let restoreE2eClipboard: (() => Promise<void>) | null = null;

app.whenReady().then(async () => {
  // 仅 CONTINUO_E2E:建窗前快照系统剪贴板,退出时被测试改过就写回(非 E2E 不读不写)。macOS 按 NSPasteboard 原样存取。
  restoreE2eClipboard = installE2eClipboardGuard(
    process.env,
    clipboard,
    (entry) => new ClipboardItem(entry as never),
    process.platform === 'darwin' ? () => createMacClipboardStore(app.getPath('userData')) : undefined,
  );
  // 安全 S1:在建任何窗口 / IPC 之前注册真实 renderer 入口,让 defaultIsTrustedFrame
  // 与 windowOpenHandler 只信这个 file URL,拒绝任意 file:// 弹窗/frame 受信。放在
  // whenReady(而非模块顶层)以免被仅 import index 的单测污染全局注册态。
  setTrustedRendererFile(RENDERER_FILE);
  // dev server origin 同样在此注入,且以 isDev 为闸:打包版即使环境里带着 ELECTRON_RENDERER_URL
  // 也不信该 origin(与 isOwnRendererUrl / createMainWindow 的 dev 判定一致)。
  setTrustedDevOrigin(
    devRendererUrl()?.origin ?? null,
  );
  // 安全:Chromium 权限默认拒绝,仅受信 renderer 入口的剪贴板读写放行(见 permission-policy)。
  // 须在建任何窗口之前注册,否则首窗加载期的权限请求走 Electron 默认放行。
  installPermissionHandlers(session.defaultSession);
  // 安全:拒绝带主机名的 file: 请求(Windows UNC/SMB 外连泄露 NTLM,见 file-request-policy)。
  installFileRequestGuard(session.defaultSession, RENDERER_FILE);
  // 隐私:会话级也关掉拼写检查(各窗口 webPreferences.spellcheck 已为 false),保证不初始化拼写服务、不下载词典
  //(Windows / Linux 从 Google CDN 下载)。BDD: src/__tests__/spellcheck-disabled/
  session.defaultSession.setSpellCheckerEnabled(false);

  const userData = app.getPath('userData');
  const explorerFile = path.join(userData, EXPLORER_FILE_NAME);
  const legacyLayoutFile = path.join(userData, 'layout.json');
  // explorer.json v3 迁移 + 既有超长文件(LRU 上限曾为 Infinity)段数收敛:同一次锁内共用一次加载;
  // 收敛失败只告警,不阻断启动。
  // topic 16 i18n: 必须先 hydrate settings.json，buildAppMenu 才能拿到正确 locale 的 label。
  // 性能:两者读写不同文件、互无依赖 → 并行(loadSettings 永不抛)。
  // 窗口底色主题(上次持久化)须在首个窗口创建前读入,亮色用户冷启动不闪深色。
  await Promise.all([
    prepareExplorerFileForBoot(explorerFile, legacyLayoutFile, lruProtectedSeqs()),
    loadSettings(),
    loadWindowTheme(),
    // 窗口缩放级别(设置项 window.zoomLevel 的上次值)同理:首窗加载即按它缩放。
    loadWindowZoom(),
    // 用户设置值 / 快捷键覆盖:renderer 首帧前经同步快照读取(永不抛)。
    loadUserSettings(),
  ]);
  // 语言两处存储(settings.json 的 locale / user-settings.json 的 general.language)只改了一边时较新者胜(降级期间旧版本改语言)。
  const adoptLocale = await adoptNewerLocale(getCurrentLocale(), getSystemDefaultLocale(), path.join(userData, 'settings.json'));
  // user-settings.json 较新且没有语言覆盖 → main 改用系统语言(建窗前,不广播;见 adoptNewerLocale)
  if (adoptLocale !== null && isLocale(adoptLocale)) {
    try {
      commitSetLocaleGen(await setCurrentLocale(adoptLocale));
    } catch (err) {
      console.warn('[i18n] adopt locale from user settings failed', err);
    }
  }
  // 启动时的 explorer.json(迁移 / 收敛之后):首窗几何在建窗前取用,启动多窗恢复复用同一份读取。读与下方菜单 / MCP host
  // 启动并行。
  const explorerAtStartup = loadExplorer(explorerFile);
  // 取用前就失败时不算未处理拒绝(两个取用方各自处理:首窗几何按新窗口、启动恢复告警)。
  explorerAtStartup.catch(() => undefined);

  // E2E 跑 Playwright 时,Electron 默认菜单的 CmdOrCtrl+P 绑定 Print 会先吞
  // ⌘P,导致 Quick Open 收不到 keydown。e2e 显式禁用菜单(只影响测试模式)。
  if (process.env['CONTINUO_E2E'] === '1') {
    Menu.setApplicationMenu(null);
    // 菜单不挂上,e2e 经钩子读同一模板、按路径调用菜单项 click
    installAppMenuE2eHook(() => appMenuTemplate(getMainT(), appMenuActions));
  } else {
    Menu.setApplicationMenu(buildAppMenu(getMainT()));
    // macOS dock 右键菜单(快捷入口)。抽成 setDockMenu 复用,locale 切换时一并重建。
    setDockMenu();
  }

  // 编辑器原地保存失败且无法还原原文件时的恢复副本目录(<userData>/save-recovery)。
  configureSaveRecovery(app.getPath('userData'));
  registerIpc({
    createMainWindow: createRuntimeMainWindow,
    relaunchApp,
    reloadWindow: (win) => void reloadMainWindow(win, false),
    rebuildAppMenu,
    runHelpAction: (action, win) => {
      if (action === 'about') appMenuActions.showAbout(win);
      else appMenuActions.openHelpLink(HELP_LINKS[action]);
    },
  });
  // topic 16: 把 rebuildAppMenu 注入 i18n.ipc，setLocale 时菜单整体重建
  setMenuRebuilder(rebuildAppMenu);
  // 在 createMainWindow 之前启 host,确保 renderer autoSpawn 的第一个 PTY
  // env 已含 MCP url / token。stdio server 不挡建窗(见下方首窗创建后的启动)。
  await startMcpHost();
  // Plugin → MCP bridge 接线(host 已就绪,renderer 通过 IPC 注册的 tool 走它)。
  // tools/list_changed 通知同时推 HTTP SSE + stdio 客户端,Codex/Claude Code 收到自动重拉;
  // stdio 用取值函数:就绪前只推 HTTP,就绪后同时推 stdio。
  if (mcpHost) {
    startPluginMcpIpc(mcpHost, () => mcpStdio, ensureAgentAuthorized);
  }
  // 冷启动开窗模式决策(issue #30):有 dock 缓冲目录 → dock 模式,
  // 第一个目录作主窗 workspace,其余各开新窗,**不**恢复历史;
  // 否则 → restore 模式,主窗用持久化 workspace,异步恢复历史 windows[]。
  const startup = pickStartupMode(pendingOpenPaths.splice(0), isDirectorySync);
  // 各窗口上次的几何(windowState 段;读失败 → 全按新窗口)。
  const startupData = await explorerAtStartup.catch(() => null);
  // 系统「最近使用」与上次的「最近打开」对齐(VSCode 开窗即 addRecentlyOpened;之后每次变更再同步,见 mac-recent-documents)。
  if (startupData) syncSystemRecentDocuments(startupData.workspace.recentRoots);
  for (const w of startupData?.windows ?? []) {
    if (w.windowState) knownWindowStates.set(w.windowSeq, w.windowState);
  }
  wasRestarted = consumeRelaunchMarker(app.getPath('userData'));

  // 主窗由 createMainWindow 创建(有副作用:开窗 + 挂就绪作废监听);冷启动协议 URL 经
  // dispatchProtocolUrl 走统一队列消费(R69),不再需要持有主窗引用直发。
  if (startup.mode === 'dock') {
    // 第一个 dir 作主窗 workspace,覆盖持久化的 windows[0].workspace.root(该文件夹有会话快照 → 按快照建段、非 fresh,
    // 原 seq 0 段先存为它自己文件夹的快照;同 openWorkspaceWindowWith)
    // 建窗前 await:期间可能已开始退出 → 同运行期开窗经退出闸。
    trackOpenWindowSeqs = true; // 带文件夹启动不恢复上次的窗口:从首窗起就跟踪
    createRuntimeMainWindow(await workspaceWindowOpts(0, startup.dirs[0]!));
    if (startup.dirs.length > 1) {
      void runWindowOpen(async () => {
        for (let i = 1; i < startup.dirs.length; i += 1) {
          await openWorkspaceWindow(startup.dirs[i]!);
        }
      }, windowOpenFailureUi);
    }
  } else {
    // 正常启动:先同步开首窗(无记录 = 主窗 seq 0;workspace 由 renderer 从 explorer.json 段恢复),
    // 再异步恢复上次退出时开着的其余主窗口(设置项「启动时恢复所有窗口」,默认开),最后焦点给上次最后活动的窗口。
    // 恢复期间可被退出 / 全部关窗取消(见 startupRestoreCancelled),取消后不再建恢复窗。首窗同样经退出闸(启动的 await 期间可能已开始退出)。
    createRuntimeMainWindow({ windowSeq: startupData ? pickPrimaryWindowSeq(startupData) : 0 });
    let restoredCount = 0;
    restoreStartupWindows(
      () => explorerAtStartup,
      isDirectory,
      (entry) => {
        restoredCount += 1;
        createMainWindow({ windowSeq: entry.windowSeq, workspace: entry.workspace });
      },
      () => startupRestoreCancelled,
    )
      .then(() => {
        // 只开了首窗时它本就有焦点,不再额外抢焦点。
        const lastActive = startupData ? lastActiveWindowSeq(startupData) : null;
        if (restoredCount > 0 && lastActive !== null && !startupRestoreCancelled) {
          // 聚焦事件可能晚到 / 不到(应用启动时不在前台):先把它记为最近活动,下面落盘的顺序才不是建窗顺序
          if ([...getActiveSeqs()].includes(lastActive)) touchMainWindowFocus(lastActive);
          focusMainWindowBySeq(lastActive);
        }
      })
      .catch((err: unknown) => {
        console.warn('[window-restore] 启动恢复失败,只开主窗', err);
      })
      .finally(() => {
        // 恢复结束(完成 / 失败 / 取消):此后开着的主窗口集合才可信,记一次并开始跟踪新开的窗口
        trackOpenWindowSeqs = true;
        persistOpenWindowSeqs();
      });
  }

  // 冷启动性能:stdio socket server(mkdir/stat/lstat/unlink/listen/chmod 串行)不挡建首窗 ——
  // 首窗与 PTY env 只依赖 HTTP host;stdio 配置仅「复制 MCP 配置」点击时读,未就绪时读到默认的空配置
  //(无 claudeAddCommand)→ 按钮显示 unavailable。启动失败在 startMcpStdioServer 内照旧告警。
  mcpStdioStarting = startMcpStdioServer();
  // 首窗已建:提前建立插件 watcher 基线,renderer 首次 LIST_DIRS 时通常已就绪(见 primePluginsWatcherBaseline)。
  primePluginsWatcherBaseline();

  // 冷启 + open-url 顺序处理:可能在 mainwindow 未就绪前已收 url。race(R41):协议队列 drain 统一
  // 由 PROTOCOL_READY 处理器负责(任一窗口上报就绪即排空),此处不单独挂 drain。

  if (!process.defaultApp) {
    const url = extractProtocolUrl(process.argv, PROTOCOL);
    // race(R69):此前在 did-finish-load 回调里直发 win.webContents.send,绕过统一 routeProtocolUrl
    // 的 FIFO 队列 + R63 的「send 成功才出队 / 失败保留队首」韧性逻辑。两个漏洞:(1)主窗在 load
    // 前关闭 → did-finish-load 永不触发 → 冷启动深链永久丢失;(2)load 后、send 前窗口销毁 → send
    // 抛 "Object has been destroyed" → 深链丢失 + 在事件回调里成未捕获异常。改为交统一协议路由:
    // dispatchProtocolUrl 入 pendingProtocolUrls 后,由窗口上报 PROTOCOL_READY 时的 drain 韧性消费
    // (send 失败保留队首,留给下个窗口)。
    if (url) dispatchProtocolUrl(url);
  }

  // macOS 点 Dock 图标且没有可见窗口 → 开一个空白新窗口(同 Dock 菜单「新建窗口」,见 lib/dock-activate)。
  app.on('activate', (_event, hasVisibleWindows) => {
    handleDockActivate(hasVisibleWindows, {
      isQuitting: () => quitCommitted,
      openNewWindow: () => {
        void runWindowOpen(() => openWorkspaceWindow(), windowOpenFailureUi);
      },
    });
  });
});

app.on('window-all-closed', () => {
  startupRestoreCancelled = true;
  e2eQuitTrace('window-all-closed');
  if (process.platform !== 'darwin') app.quit();
});
app.on('will-quit', (event) => {
  startupRestoreCancelled = true;
  // 放在其它 will-quit 监听之后检查是否被阻止(仅诊断,不改变行为)。
  setImmediate(() => e2eQuitTrace(`will-quit prevented=${event.defaultPrevented}`));
});
app.on('quit', () => e2eQuitTrace('quit'));

app.on('before-quit', async (event) => {
  startupRestoreCancelled = true; // 须在任何 await / 快照窗口列表之前置位
  const action = quitGuard.onBeforeQuit();
  // 清理已完成 → 内部 app.quit() 的重入,放行退出。
  if (action === 'allow') return;
  // 清理在途、用户/外部再次 quit → 继续拦截,等在途 cleanupAll 跑完由内部 quit 放行。
  if (action === 'block') {
    event.preventDefault();
    return;
  }
  // action === 'run':首次 quit,跑清理。
  event.preventDefault();
  windowOpenGate.quitStarted();
  // e2e 诊断:逐阶段记录退出耗时(teardown 超时时定位卡在哪一步);仅 CONTINUO_E2E 下输出。
  const quitStart = Date.now();
  const quitTrace = (stage: string): void => {
    if (process.env['CONTINUO_E2E'] === '1') {
      console.log(`[quit-trace] ${stage} +${Date.now() - quitStart}ms`);
    }
  };
  const traced = <T,>(stage: string, p: Promise<T> | undefined): Promise<T | undefined> =>
    Promise.resolve(p).finally(() => quitTrace(`${stage} done`));
  quitTrace('start');
  const targets: BrowserWindow[] = [];
  // 按下退出时的窗口活动顺序(确认框前会把窗口逐个提到前面获焦,不能让它改变「最后活动的窗口」)。
  const focusOrderAtQuit = [...mainWindowFocusOrder];
  // 本轮接管的在途单窗关闭流程的复位函数;退出中止时立即调用(显示窗口 + 释放关窗守卫)。
  const takenOver: Array<() => void> = [];
  // 已回答确认框(保存 / 不保存)而被隐藏的窗口;退出中止时恢复显示。
  const answered: BrowserWindow[] = [];
  // show:需要用户处理的窗口(保存失败 / 仍有未保存改动),显示并获焦。cancelledIn:用户在其确认框里按了「取消」的窗口,
  // 焦点留给它(已回答的窗口用 showInactive 恢复;show 会把焦点抢到那些窗口上)。
  const abortQuit = (show: readonly BrowserWindow[], cancelledIn?: BrowserWindow): void => {
    for (const release of takenOver) release();
    for (const w of answered) if (!w.isDestroyed() && !show.includes(w)) w.showInactive();
    for (const w of show) if (!w.isDestroyed()) w.show();
    if (cancelledIn && !cancelledIn.isDestroyed()) cancelledIn.focus();
    quitGuard.cancel(); // 复位:下次 Cmd+Q 重新确认,不卡在「在途」
    windowOpenGate.quitCancelled(); // 确认期间排队的开窗请求照常打开
  };
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed() || flushedOnQuit.has(w.id)) continue;
    // popout 窗口跑的是 PopoutHost,不挂 DockShell,没有 flush 监听 → 永不 ack;对它发请求只会让退出
    // 干等满 FLUSH_ACK_TIMEOUT_MS。只 flush 主窗(wireWindowCloseFlush 也只挂在 createMainWindow)。
    // webContents 已销毁(关窗中间态)时 getURL() 会抛 —— 此处已 preventDefault,抛出会让 quitGuard
    // 永远停在「清理在途」、应用无法退出。已销毁的交给 requestWindowFlush 的立即放行分支。
    if (!w.webContents.isDestroyed() && isPopoutUrl(w.webContents.getURL())) continue;
    targets.push(w);
    // 窗口几何:在确认框 / 退出隐藏窗口之前取(隐藏后的状态不可信),退出确定后统一落盘。
    const seq = getWindowSeq(w.id);
    if (seq !== null) captureWindowState(seq, w);
    // 复审(d):退出接管该窗口 —— 其在途的单窗关闭流程完成时不再 close(由退出统一处理)。
    bumpCloseFlowGen(w.id);
    const release = closeFlowReleases.get(w.id);
    if (release) {
      closeFlowReleases.delete(w.id);
      takenOver.push(release);
    }
  }
  // 终端确认(terminal.integrated.confirmOnExit,默认 never → 不进 await):要关的主窗口的终端合并问一次;取消 → 中止退出。
  const terminalAsk = confirmTerminalsBeforeClose(targets, BrowserWindow.getFocusedWindow());
  if (terminalAsk && !(await terminalAsk)) {
    abortQuit([]);
    return;
  }
  // 确认框(只挂在一个窗口上)打开期间,快照里的其它窗口可能被用户关掉:已销毁窗口的 id / webContents 访问会抛,而此处已
  // preventDefault —— 抛出会让 quitGuard 永远停在「清理在途」(应用无法退出、已回答而隐藏的窗口不再显示)。每个 await 之后
  // 把已销毁的窗口从本轮目标里剔除,flush 之后只用提前取下的 id。
  const dropDestroyed = (): void => {
    for (let i = targets.length - 1; i >= 0; i -= 1) if (targets[i]!.isDestroyed()) targets.splice(i, 1);
  };
  dropDestroyed();
  // 脏文件确认:逐窗(一次一个框)问「保存 / 不保存 / 取消」,任一取消 → 中止整个退出。获焦窗口先问,弹框前把该窗口
  // 提到前面并获焦(macOS sheet 挂在被遮住的窗口上时看不见;VSCode 各窗口并行 unload,获焦窗口的框立刻可见)。
  // 无脏窗口时不进任何 await,flush 与之前一样同步发出。
  const modes = new Map<number, FlushMode>();
  const accepted = new Map<number, DirtyState>();
  for (const w of focusedWindowFirst(targets)) {
    if (w.isDestroyed()) continue;
    if (!needsDirtyConfirm(dirtyStates.get(w.id))) continue;
    revealForPrompt(w);
    const confirm = confirmDirtyClose(w);
    if (!confirm) continue;
    const choice = await confirm.choice;
    if (choice === 'cancel') {
      abortQuit([], w);
      return;
    }
    if (w.isDestroyed()) continue;
    modes.set(w.id, choice === 'save' ? 'save' : 'discard');
    accepted.set(w.id, confirm.state);
    // 终审 P1(冻结):回答后立即隐藏该窗口直到退出完成 —— 否则别窗确认框打开期间用户回到本窗继续编辑同一已脏
    // 文件,脏 id 身份不变,全局最终检查视为已接受 → 新增内容静默丢失。退出中止时 abortQuit 恢复显示。
    answered.push(w);
    try {
      if (!w.isDestroyed()) w.hide();
    } catch {
      // 关窗竞态下 hide 失败不阻断退出确认。
    }
  }
  // flush 请求前各窗已上报的 pendingAutoSave(随本轮 flush 落盘;全局最终检查不当作 ACK 之后的新输入)。
  dropDestroyed();
  const targetIds = new Map(targets.map((w) => [w, w.id]));
  const idOf = (w: BrowserWindow): number => targetIds.get(w)!;
  const flushedPending = new Map<number, readonly string[] | undefined>();
  for (const w of targets) flushedPending.set(w.id, dirtyStates.get(w.id)?.pendingAutoSave);
  quitTrace(`confirmed (${targets.length} windows)`);
  const outcomes = await Promise.all(
    targets.map((w) => requestWindowFlush(w, modes.get(w.id) ?? 'none', accepted.get(w.id))),
  );
  quitTrace(`flushed: ${outcomes.join(',')}`);
  // 任一窗口需中止(「保存」未确认成功 / 最终脏检查仍有未保存改动,如 B 确认期间 A 变脏)→ 中止退出并显示
  // 该窗口。此时不记 flushedOnQuit:退出没发生,之后关这些窗口仍要走确认 + flush。
  const failed = targets.filter((w, i) =>
    shouldAbortClose(modes.get(idOf(w)) ?? 'none', outcomes[i] ?? 'timeout', idOf(w)),
  );
  if (failed.length > 0) {
    abortQuit(failed);
    return;
  }
  // 全局最终检查:必须在破坏性清理(cleanupAll 杀 PTY)之前。超出本轮已接受范围的窗口 → 中止退出。
  const changed = targets.filter(
    (w) =>
      !w.isDestroyed() &&
      exceedsAccepted(
        dirtyStates.get(idOf(w)),
        modes.get(idOf(w)) ?? 'none',
        accepted.get(idOf(w)),
        flushedPending.get(idOf(w)),
      ),
  );
  if (changed.length > 0) {
    abortQuit(changed);
    return;
  }
  for (const w of targets) flushedOnQuit.add(idOf(w));
  quitCommitted = true;
  windowOpenGate.quitCommitted(); // 退出已确定:此后的开窗请求丢弃(不再有窗口快照外的新窗口拦住 app.quit)
  // 退出确定:各主窗几何随下方清理并行落盘,app.quit 前等齐(VSCode 退出时保存窗口状态)。
  const targetSeqs: number[] = [];
  for (const w of targets) {
    const seq = getWindowSeq(idOf(w));
    if (seq !== null) targetSeqs.push(seq);
  }
  // 退出屏障(复审):已入 flushedOnQuit,之后的编辑不会再被 flush / 确认;不可逆清理(debug teardown 可能数秒)
  // 期间窗口仍可编辑 → 改动丢失,用户关窗也绕过确认。进入清理前隐藏全部窗口(popout 一并)。
  for (const w of BrowserWindow.getAllWindows()) {
    try {
      if (!w.isDestroyed()) w.hide();
    } catch {
      // 关窗竞态下 hide 失败不阻断退出清理。
    }
  }
  // force-kill 所有 PTY,防 agent 长任务子进程被孤儿化/zombie。无论是否有窗口要 flush
  // 都必须跑(关最后一个窗口触发的 quit 路径 wins 已空,旧 every() 守卫会跳过它)。
  // 在 app.quit() 前 await:window 'closed' 清理走 3s grace timer,进程退出不触发 SIGKILL。
  // 窗口已隐藏、无人应答授权弹窗:同步拒绝所有未决 agent 授权,挂在授权上的 MCP 工具调用随即结算,
  // 不把下面的 mcpHost close 拖到 授权超时(agent 2min)(close 自身也会断开现存连接并设上限)。
  cancelAllAgentAuth();
  quitTrace('cleanup begin');
  // 插件 shell 子进程(一次性 exec / 流式)是 detached 进程组,不随 IDE 退出终止;立即强杀整树并等待。
  await Promise.allSettled([
    traced('window-state', persistWindowStates(targetSeqs, orderByRecentFocus(targetSeqs, focusOrderAtQuit))),
    traced('terminal', termService.cleanupAll()),
    traced('debug', debugService.cleanupAll('before-quit')),
    traced('shell-exec', cleanupAllShellExecs()),
    traced('shell-stream', cleanupAllShellStreams()),
    traced('e2e-clipboard', restoreE2eClipboard?.()),
  ]);
  // race(R83):此前 mcpHost/mcpStdio close 是 void fire-and-forget,随后立即 markFinished() +
  // app.quit() → 进程可能在 HTTP/SSE server 关闭、unix socket server close + mcp.sock unlink
  // 完成前退出:SSE/keepalive/socket 清理与退出竞态,mcp.sock 残留到下次启动兜底清理,退出/测试
  // 路径也无法可靠等待资源释放。纳入与 cleanupAll 同一段 awaited 清理,等齐再退出。allSettled:
  // 单个 close 失败/reject 不阻断另一个,也不阻断退出。
  await Promise.allSettled([
    traced('mcp-host', mcpHost?.close()),
    traced('mcp-stdio', mcpStdioStarting.then(() => mcpStdio?.close())),
    traced('hook-broker', stopHookBroker?.()),
  ]);
  quitTrace('quit');
  quitGuard.markFinished();
  // 「立即重启」:只在退出确定发生时才设 relaunch 标记(Electron 无法撤销),见 quit-cleanup-guard。
  // 同时写重启标记(VSCode lifecycle.quitAndRestart):重启后的进程据此恢复上次会话的全屏。
  if (quitGuard.relaunchRequested()) {
    writeRelaunchMarker(app.getPath('userData'));
    app.relaunch();
  }
  app.quit();
});
