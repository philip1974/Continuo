// Window IPC 注册(多窗口支持,issue #23)。
// renderer 通过 coApi.window.create 在已有 main process 内开新主窗口。
// Phase 2B:从 explorer.json 异步算 newWindowSeq,query string 注入,renderer 据此
// 持久化到自己段(windows[seq]),实现多窗状态隔离。

import { z } from 'zod';
import * as path from 'node:path';
import { app, BrowserWindow } from 'electron';
import { safeHandle, safeHandleWithCtx } from '../safe-handle';
import { statDirGated } from '../lib/dir-stat-gate';
import { windowOpenGate } from '../lib/quit-window-open-gate';
import {
  MENU_CHECKBOX_IDS,
  MENU_COMMAND_IDS,
  MENU_HOTKEY_MAX,
  WINDOW_CHANNELS,
  POPOUT_NAME_MAX,
  WINDOW_VIEW_ACTIONS,
  WINDOW_FOCUS_MODES,
  HELP_ACTIONS,
  type HelpAction,
  type IpcWindowCreateInput,
  type WindowSwitchEntry,
  type WindowViewAction,
} from '../../shared/window-channels';
import { listSwitchWindows } from '../services/window-switch.service';
import { ERROR_CODES } from '../../shared/error-codes';
import {
  allocateWindowSeq,
  setRestoreAllWindowsOnLaunch,
} from '../persistence';
import { EXPLORER_FILE_NAME } from '../../shared/explorer-persistence-schema';
import { EXPLORER_CHANNELS } from '../../shared/persistence-channels';
import { broadcastToWindows, sendToWindow } from '../lib/broadcast';
import { seedWindowFromWorkspaceSnapshot } from '../services/workspace-snapshot.service';
import {
  clearWindow as clearWindowRoot,
  getWorkspaceRoot,
  setWorkspaceRoot,
  workspaceRootEntries,
} from '../services/window-workspace-roots.service';
import {
  findWindowWithWorkspace,
  type WorkspaceWindowCandidate,
} from '../services/workspace-window-lookup.service';
import { clearWindow as clearEditorDocuments } from '../services/window-editor-documents.service';
import { codedError, errorMessage, thrownFields } from '../../shared/error-message';
import { mapNodeErrnoCode } from './fs/path-utils';
import { windowSeqCount } from '../services/window-seq.service';
import { RESOLVED_THEME_VALUES, THEME_MODE_VALUES, WINDOW_BACKGROUND_COLORS } from '../../shared/window-background';
import { setMenuKeybindings } from '../menu-keybindings';
import { setMenuChecked } from '../menu-checked';
import { getWindowTheme, setWindowTheme } from '../services/window-theme.service';
import { setWindowZoomLevel } from '../services/window-zoom.service';
import { menuCommandTargetWindow } from '../lib/menu-command';
import { ownedPopoutWindow } from '../lib/popout-window';
import { getWorkspaceTrust } from './workspace-trust.ipc';
import { syncSystemRecentDocuments } from '../services/mac-recent-documents';
import { dropWindowCommand, takeWindowCommand } from '../lib/pending-window-commands';
import { popupTitlePathMenu } from '../lib/title-path-menu';
import { popupEditContextMenuAt } from '../edit-context-menu';
import { getMainT } from '../i18n';
import { EDITOR_CONTEXT_MENU_KINDS } from '../../shared/editor-context-menu';
import { PATH_STR_MAX } from '../../shared/explorer-persistence-schema';

function summarizePath(p: string): string {
  return p.length > 60 ? p.slice(0, 50) + '...' : p;
}

import { ROOT_MAX, WindowCreateInputSchema as CreateInput } from '../../shared/window-create-schema';

export { ROOT_MAX };

/**
 * 开窗函数由组合根(main/index.ts)注入,不从 '../index' 导入 —— 否则形成
 * index → ipc → ipc/window.ipc → index 的循环导入(index 是带大量启动副作用的入口模块)。
 */
export interface WindowIpcDeps {
  /** 建主窗(index.ts createRuntimeMainWindow:在途意图建窗时已开始退出则不立即建,见 lib/quit-window-open-gate)。 */
  readonly createMainWindow: (opts: {
    windowSeq: number;
    workspace?: string;
    fresh?: boolean;
  }) => void;
  /** 重启应用:走正常退出流程(脏文件确认等),退出确定发生后再 relaunch(见 index.ts relaunchApp)。 */
  readonly relaunchApp: () => void;
  /** 重新加载窗口:与应用菜单 View → Reload(⌘R)同一的脏确认 + flush(见 index.ts reloadMainWindow)。 */
  readonly reloadWindow: (win: BrowserWindow) => void;
  /** 重建应用菜单(菜单命令的生效键位变化后;见 index.ts rebuildAppMenu)。 */
  readonly rebuildAppMenu: () => void;
  /** 帮助菜单同款动作(固定链接 / 关于对话框,见 index.ts appMenuActions);win = 对话框模态于的窗口。 */
  readonly runHelpAction: (action: HelpAction, win: BrowserWindow) => void;
}

// 边界(数量上限):renderer 发起的新建窗口(「新建窗口」命令 / 在新窗口打开文件夹)此前无上限。第三方插件经
// app.commands.execute('window.new') 循环即可开窗,而每个新窗口都会重新加载该插件 → 指数扩张。全局主窗口数
// (含正在创建的)达到上限即拒绝(TOO_MANY_WINDOWS)。取用户实际不会碰到的值;启动恢复 / 系统「打开文件夹」等
// 非 renderer 入口不经此 handler。
export const MAX_APP_WINDOWS = 32;
let windowsBeingCreated = 0;

async function createWindowHandler(
  input: IpcWindowCreateInput,
  createMainWindow: WindowIpcDeps['createMainWindow'],
): Promise<void> {
  if (windowSeqCount() + windowsBeingCreated >= MAX_APP_WINDOWS) {
    throw codedError(ERROR_CODES.TOO_MANY_WINDOWS, `too many windows open (max ${MAX_APP_WINDOWS})`);
  }
  windowsBeingCreated += 1;
  try {
    await createWindowNow(input, createMainWindow);
  } finally {
    windowsBeingCreated -= 1;
  }
}

async function createWindowNow(
  input: IpcWindowCreateInput,
  createMainWindow: WindowIpcDeps['createMainWindow'],
): Promise<void> {
  if (input.workspace !== undefined) {
    // 安全 + 健壮性校验:必须 absolute,实际存在的目录。
    // 防 renderer 注入相对路径 / 不存在的路径让新窗口启不来。
    if (!path.isAbsolute(input.workspace)) {
      throw codedError(ERROR_CODES.WORKSPACE_NOT_ABSOLUTE, `workspace must be absolute path: ${input.workspace}`);
    }
    // 性能:异步 stat —— 网络盘 / 休眠外置盘 / 失联挂载点上同步 stat 可卡数秒,冻结所有窗口的 IPC 与 PTY 输出。
    // 经全局目录判定闸:并发打开多个失联路径时不占满 libuv 线程池(其余 fs.promises 不排队)。
    let stat;
    try {
      stat = await statDirGated(input.workspace);
    } catch {
      throw codedError(ERROR_CODES.WORKSPACE_NOT_FOUND, `workspace not found: ${input.workspace}`);
    }
    if (!stat.isDirectory()) {
      throw codedError(ERROR_CODES.WORKSPACE_NOT_DIRECTORY, `workspace not a directory: ${input.workspace}`);
    }
  }

  await openWorkspaceWindowWith(createMainWindow, input.workspace);
}

/**
 * 开一个新主窗的单一规则:分配新 windowSeq;给了 workspace 则以它为 root 且 fresh(用户显式打开,不沿用该
 * seq 的历史持久化段 —— 漏写 fresh 即恢复成旧 workspace,见 index.ts MainWindowOpts.fresh),该文件夹有会话快照时
 * 改为按快照建段后非 fresh 打开(见 workspaceWindowOpts),不给则空白新窗。
 * renderer window.new IPC 与 main 的菜单 / Dock 菜单 / argv / open-file / 冷启动多目录(index.ts
 * openWorkspaceWindow)共用。调用方负责校验 workspace。
 * 经退出开窗闸(lib/quit-window-open-gate):退出确认期间整条意图排队(同一文件夹合并),取消退出后才去重 / 分配 seq /
 * 写快照段 —— 排队期间同一文件夹的请求、已回答而隐藏的窗口恢复后都能认出来;退出确定后丢弃,不留孤儿段。
 */
export function openWorkspaceWindowWith(
  createMainWindow: WindowIpcDeps['createMainWindow'],
  workspace?: string,
): Promise<void> {
  return windowOpenGate.run(
    () => (workspace === undefined ? openWorkspaceWindowNow(createMainWindow) : serializedWorkspaceOpen(createMainWindow, workspace)),
    workspace === undefined ? undefined : path.resolve(workspace),
  );
}

// 带文件夹的开窗逐个执行:「已在某窗口打开?」(realpath)到建窗登记 root 之间有多次 await,并发的两次(Dock 一次拖入同一文件夹与
// 指向它的软链、连敲两次 `open -a Continuo ~/proj`)都查不到对方、各开一个窗口。排队后第二次能认出第一次开的窗口并聚焦它
//(VSCode windowsMainService.open 一批路径去重 + findWindowOnWorkspaceOrFolder)
let workspaceOpenTail: Promise<unknown> = Promise.resolve();
function serializedWorkspaceOpen(createMainWindow: WindowIpcDeps['createMainWindow'], workspace: string): Promise<void> {
  const run = workspaceOpenTail.then(() => openWorkspaceWindowNow(createMainWindow, workspace));
  workspaceOpenTail = run.catch(() => undefined);
  return run;
}

async function openWorkspaceWindowNow(
  createMainWindow: WindowIpcDeps['createMainWindow'],
  workspace?: string,
): Promise<void> {
  // 该文件夹已在某个主窗口打开 → 聚焦那个窗口,不再开第二个(VSCode 同)。
  if (workspace !== undefined && (await focusWindowWithWorkspace(workspace))) return;
  const explorerFile = path.join(app.getPath('userData'), EXPLORER_FILE_NAME);
  let windowSeq: number;
  try {
    windowSeq = await allocateWindowSeq(explorerFile);
  } catch (err) {
    // 读写 explorer.json 的 node errno(ENOSPC / EACCES …)归到 FS_* 业务码:renderer window.create 的 notify 与
    // main 菜单路径(runWindowOpen)按同一 code 本地化,否则命令面板「新建窗口」失败只显示英文 errno 原文。
    const { code } = thrownFields(err);
    if (code !== undefined && Object.hasOwn(ERROR_CODES, code)) throw err;
    throw codedError(mapNodeErrnoCode(err), errorMessage(err));
  }
  createMainWindow(await workspaceWindowOpts(windowSeq, workspace));
}

/**
 * 新主窗的打开参数(seq 已分配):给了 workspace 且快照表有这个文件夹 → main 先把快照写成该 seq 的窗口段,以非 fresh 打开
 *(renderer 按段恢复编辑器 / 展开 / 侧栏 / 搜索 / dock 布局,VSCode workspace storage 同),并广播置顶后的「最近打开」;
 * 没有快照 / explorer.json 缺失、损坏或读写失败 → 照旧 fresh。冷启动 dock 模式的 seq 0 同样经这里。
 * BDD: src/__tests__/workspace-snapshot/
 */
export async function workspaceWindowOpts(
  windowSeq: number,
  workspace?: string,
): Promise<{ windowSeq: number; workspace?: string; fresh?: boolean }> {
  if (workspace === undefined) return { windowSeq };
  const explorerFile = path.join(app.getPath('userData'), EXPLORER_FILE_NAME);
  let recentRoots: string[] | null = null;
  try {
    recentRoots = await seedWindowFromWorkspaceSnapshot(explorerFile, windowSeq, workspace);
  } catch (err) {
    console.warn('[window-ipc] workspace snapshot seed failed, opening fresh', err);
  }
  if (recentRoots === null) return { windowSeq, workspace, fresh: true };
  const payload = { recentRoots };
  broadcastToWindows(EXPLORER_CHANNELS.RECENT_CHANGED, () => payload, '[explorer] RECENT_CHANGED');
  syncSystemRecentDocuments(recentRoots);
  return { windowSeq, workspace };
}

/**
 * 「文件夹已打开就聚焦那个窗口」(VSCode findWindowOnWorkspaceOrFolder → focus):在各主窗口当前 root 里找与 `root`
 * 同一目录(realpath + 平台语义比较)的窗口,找到则还原最小化并聚焦,返回 true。`excludeWindowId`:不把发起方自己算进去。
 * 关窗 / 退出流程中已隐藏的窗口不算(它马上消失,聚焦它等于没反应)。主窗打开文件夹的所有入口都经这里:
 * renderer 本窗口切换(window:focus-workspace-window)与新开窗口(openWorkspaceWindowWith)。
 */
export async function focusWindowWithWorkspace(root: string, excludeWindowId?: number): Promise<boolean> {
  const candidates: WorkspaceWindowCandidate[] = [];
  for (const [windowId, windowRoot] of workspaceRootEntries()) {
    if (windowId === excludeWindowId) continue;
    const win = BrowserWindow.fromId(windowId);
    if (!win || win.isDestroyed() || (!win.isVisible() && !win.isMinimized())) continue;
    candidates.push({ windowId, root: windowRoot });
  }
  const id = await findWindowWithWorkspace(root, candidates);
  if (id === null) return false;
  const win = BrowserWindow.fromId(id);
  if (!win || win.isDestroyed()) return false;
  if (win.isMinimized()) win.restore();
  win.focus();
  return true;
}

const FocusWorkspaceWindowInput = z
  .object({
    root: z.string().min(1).max(ROOT_MAX),
  })
  .strict();

const SetRestoreWindowsInput = z.object({ enabled: z.boolean() }).strict();
// 越界值由 setWindowZoomLevel 夹取(设置页数字框 / 篡改的 localStorage 不至于整条被拒、各窗不一致)。
const SetZoomLevelInput = z.object({ level: z.number().finite() }).strict();

const NotifyRootInput = z
  .object({
    root: z.string().nullable(),
  })
  .strict();

const ListWindowsInput = z.object({ popoutName: z.string().min(1).max(POPOUT_NAME_MAX).optional() }).strict();
const FocusWindowInput = z.object({ id: z.number().int().positive() }).strict();

/** 切换窗口可列出 / 聚焦的窗口(主窗 + 其 popout 子窗,见 window-switch.service)。 */
function switchWindows(current: BrowserWindow | null): { entries: WindowSwitchEntry[]; byId: Map<number, BrowserWindow> } {
  const all = BrowserWindow.getAllWindows();
  const live = all.filter((w) => !w.isDestroyed() && !w.webContents.isDestroyed());
  return {
    entries: listSwitchWindows(live, (w) => menuCommandTargetWindow(w), current),
    byId: new Map(live.map((w) => [w.id, w])),
  };
}

const CloseInput = z.object({}).strict();
const TakePendingMenuCommandInput = z.object({}).strict();
const ShowTitlePathMenuInput = z.object({}).strict();
// 键盘打开编辑菜单的位置(CSS 像素,夹在合理范围:负数 / 超大值 / NaN 拒收)。
const MENU_COORD_MAX = 100_000;
const ShowEditContextMenuInput = z
  .object({
    x: z.number().min(0).max(MENU_COORD_MAX),
    y: z.number().min(0).max(MENU_COORD_MAX),
    editable: z.boolean(),
    hasSelection: z.boolean(),
    kind: z.enum(EDITOR_CONTEXT_MENU_KINDS).nullable(),
    textField: z.boolean(),
    popoutName: z.string().min(1).max(POPOUT_NAME_MAX).optional(),
  })
  .strict();
// 代理文件:绝对路径或 ''(清除);popoutName 同 VIEW_ACTION。
const SetRepresentedFilenameInput = z
  .object({ path: z.string().max(PATH_STR_MAX), popoutName: z.string().min(1).max(POPOUT_NAME_MAX).optional() })
  .strict();
// popoutName 同 VIEW_ACTION:激活发起方打开的那个 popout 子窗。
const FocusInput = z
  .object({ popoutName: z.string().min(1).max(POPOUT_NAME_MAX).optional(), mode: z.enum(WINDOW_FOCUS_MODES).optional() })
  .strict();
const IsFullScreenInput = z.object({}).strict();
const RelaunchInput = z.object({}).strict();
// popoutName:命令在 dockview popout 子窗里触发(renderer 的命令窗口是子窗)→ 作用于发起方打开的、以此为 window.open 名的子窗。
export const HelpActionInput = z.object({ action: z.enum(HELP_ACTIONS) }).strict();
const ViewActionInput = z
  .object({ action: z.enum(WINDOW_VIEW_ACTIONS), popoutName: z.string().min(1).max(POPOUT_NAME_MAX).optional() })
  .strict();
// 菜单命令的生效键位:键只限菜单命令 id(条数因此有界),值为归一后的 hotkey 或 null(未绑定 / 冲突落败)。
const SetMenuKeybindingsInput = z
  .object({ keybindings: z.partialRecord(z.enum(MENU_COMMAND_IDS), z.string().max(MENU_HOTKEY_MAX).nullable()) })
  .strict();
// 勾选项的勾选状态:键只限勾选项 id。
const SetMenuCheckedInput = z.object({ checked: z.partialRecord(z.enum(MENU_CHECKBOX_IDS), z.boolean()) }).strict();

function applyWindowViewAction(win: BrowserWindow, action: WindowViewAction, reload: (win: BrowserWindow) => void): void {
  switch (action) {
    case 'reload':
      reload(win);
      return;
    case 'toggleFullScreen':
      win.setFullScreen(!win.isFullScreen());
      return;
    case 'undo':
      win.webContents.undo();
      return;
    case 'redo':
      win.webContents.redo();
      return;
    case 'selectAll':
      win.webContents.selectAll();
      return;
  }
}

const NotifyThemeInput = z
  .object({
    theme: z.enum(RESOLVED_THEME_VALUES),
    // 主题模式(可缺省):system 时 main 冷启动按 OS 当前外观(含高对比度)决定首窗底色
    mode: z.enum(THEME_MODE_VALUES).optional(),
  })
  .strict();

/**
 * 新建主窗 / popout 用的底色:最近上报(冷启动时 = 上次持久化)主题的画布色
 * (VSCode ThemeMainService.getBackgroundColor 同思路,见 window-theme.service)。
 */
export function currentWindowBackgroundColor(): string {
  return WINDOW_BACKGROUND_COLORS[getWindowTheme()];
}

export function registerWindowIpc(deps: WindowIpcDeps): void {
  safeHandle(
    WINDOW_CHANNELS.CREATE,
    CreateInput,
    (input) => createWindowHandler(input, deps.createMainWindow),
  );
  // workspace.root 变化时 renderer 推送 → main 维护 map,供 MCP agent terminal 路径 cwd 回退使用。
  // 这个 cwd hint 会成为 MCP/terminal create 未显式传 cwd 时 agent session 的回退工作目录,被污染会让
  // agent 的读写/安装/git 落到错误目录 —— 与兄弟入口一样走通用外壳(trusted-frame → bounded → zod),
  // 归属窗口由 main 从 sender 推断。
  safeHandleWithCtx(WINDOW_CHANNELS.NOTIFY_ROOT, NotifyRootInput, (input, { event }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const root = input.root;
    // 边界(E34):root 非空时须 absolute 且 ≤ROOT_MAX(防超长串驻留 map + 带进 cwd 回退路径)。
    if (root !== null && (root === '' || root.length > ROOT_MAX || !path.isAbsolute(root))) {
      console.warn('[window-ipc] notifyRoot BAD_ROOT win=%s root=%s', win?.id, summarizePath(root));
      throw codedError(ERROR_CODES.BAD_ROOT, 'root must be absolute non-empty path');
    }
    if (!win) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    setWorkspaceRoot(win.id, root);
    // 工作区信任:求新根的信任状态并推给本窗口,未信任且没问过 → 弹信任对话框(BDD: src/__tests__/workspace-trust/)
    getWorkspaceTrust()?.setWindowRoot(win.id, root);
  });
  // 本窗口要打开文件夹前问一句:已在别的主窗口打开 → 聚焦它、返回 true(发起方不再改自己的 root)。发起方当前打开的
  // 就是这个文件夹时返回 false(保持原行为),即使别的窗口也开着同一目录。
  safeHandleWithCtx(WINDOW_CHANNELS.FOCUS_WORKSPACE_WINDOW, FocusWorkspaceWindowInput, async (input, { event }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    if (!path.isAbsolute(input.root)) return false;
    const own = getWorkspaceRoot(win.id);
    if (own !== null && (await findWindowWithWorkspace(input.root, [{ windowId: win.id, root: own }])) !== null) {
      return false;
    }
    return focusWindowWithWorkspace(input.root, win.id);
  });
  // 设置项「启动时恢复所有窗口」→ explorer.json 顶层启动偏好(main 启动恢复在任何 renderer 之前读)。
  safeHandle(WINDOW_CHANNELS.SET_RESTORE_WINDOWS, SetRestoreWindowsInput, async (input) => {
    await setRestoreAllWindowsOnLaunch(path.join(app.getPath('userData'), EXPLORER_FILE_NAME), input.enabled);
  });
  // 设置项「缩放级别」→ 所有窗口(主窗 + popout)统一套用并缓存(冷启动首窗 / 新窗口 / 子窗沿用)。
  safeHandle(WINDOW_CHANNELS.SET_ZOOM_LEVEL, SetZoomLevelInput, (input) => {
    setWindowZoomLevel(input.level);
  });
  // 主题变化:记住(并持久化到 userData,供下次冷启动首窗)并把所有已开窗口(主窗 + popout)的底色改为对应画布色。
  safeHandle(WINDOW_CHANNELS.NOTIFY_THEME, NotifyThemeInput, (input) => {
    setWindowTheme(input);
    const color = WINDOW_BACKGROUND_COLORS[input.theme];
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.setBackgroundColor(color);
    }
  });
  // ⌘W 无可关面板 → 关闭发起方所在窗口。win.close()(非 destroy)触发 'close',走关窗脏确认 + flush。
  safeHandleWithCtx(WINDOW_CHANNELS.CLOSE, CloseInput, (_input, { event }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    win.close();
  });
  // 命令面板的「重新加载窗口 / 全屏」(应用菜单 View 同款动作):作用于发起方所在窗口;带 popoutName → 作用于发起方的那个
  // popout 子窗(在子窗里触发的切换全屏只让子窗全屏;VSCode toggleFullScreen 作用于活动窗口)。
  safeHandleWithCtx(WINDOW_CHANNELS.VIEW_ACTION, ViewActionInput, (input, { event }) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owner) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    const win = input.popoutName === undefined ? owner : ownedPopoutWindow(owner, input.popoutName);
    if (!win) throw codedError(ERROR_CODES.NO_WINDOW, 'no popout window');
    applyWindowViewAction(win, input.action, deps.reloadWindow);
  });
  // 命令面板的帮助命令(应用菜单「帮助」同款):链接是 main 的常量,renderer 只选动作。
  safeHandleWithCtx(WINDOW_CHANNELS.HELP_ACTION, HelpActionInput, (input, { event }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    deps.runHelpAction(input.action, win);
  });
  // 菜单命令的生效键位(renderer 改键 / 解绑 / 命令注册变化后推送):有变化才重建菜单(accelerator 只作显示)。
  safeHandle(WINDOW_CHANNELS.SET_MENU_KEYBINDINGS, SetMenuKeybindingsInput, (input) => {
    if (setMenuKeybindings(input.keybindings)) deps.rebuildAppMenu();
  });
  // 勾选项的勾选状态(如 文件 → 自动保存;设置变化后 renderer 推送):有变化才重建菜单。
  safeHandle(WINDOW_CHANNELS.SET_MENU_CHECKED, SetMenuCheckedInput, (input) => {
    if (setMenuChecked(input.checked)) deps.rebuildAppMenu();
  });
  // 发起方所在窗口是否全屏(macOS 标题栏据此决定是否给红绿灯留位;之后的变化由 wireFullScreenNotify 推送)。
  safeHandleWithCtx(WINDOW_CHANNELS.IS_FULL_SCREEN, IsFullScreenInput, (_input, { event }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    return win.isFullScreen();
  });
  // 激活发起方所在窗口(主窗 renderer 把面板 / 选择器打开在主窗、而系统焦点在 popout 子窗时 → 焦点随之进主窗);带 popoutName →
  // 发起方打开的那个子窗(把焦点交给子窗里的编辑器 / 面板;VSCode editorPart.activateGroup → hostService.moveTop 同经主进程)。
  // 子窗正在关闭 / 已关 → 不操作。mode 见 WindowFocusMode。
  safeHandleWithCtx(WINDOW_CHANNELS.FOCUS, FocusInput, (input, { event }) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owner) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    const win = input.popoutName === undefined ? owner : ownedPopoutWindow(owner, input.popoutName);
    if (!win) return;
    // VSCode nativeHostMainService.moveWindowTop:只调整层叠顺序,不改系统焦点窗口
    if (input.mode === 'moveTop') {
      win.moveTop();
      return;
    }
    // Ported from VSCode `CodeWindow.focus({ mode: FocusMode.Force | FocusMode.Transfer })` + `doFocusWindow`
    //(microsoft/vscode src/vs/platform/windows/electron-main/windowImpl.ts,MIT)
    if (input.mode === 'force' && process.platform === 'darwin') {
      if (app.isHidden()) win.show(); // 隐藏的应用不理会窗口 focus,取消隐藏时会去聚焦上次的活动窗口
      app.focus({ steal: true });
    }
    // 缺省(Transfer)与 force 都先还原最小化:macOS 上对最小化窗口 focus() 不起作用(NativeWindowMac::Focus 对不可见窗口直接返回)。
    // 缺省方式只由用户入口触发(程序来源经 withoutWindowActivation 不激活,见 src/shell/dock/main-window-focus.ts)。
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  // 切换窗口(workbench.action.switchWindow):列出各主窗及其 popout 子窗;当前窗口 = 发起方(带 popoutName → 发起方的那个子窗,
  // 子窗界面跑在主窗 renderer,IPC 发起方总是主窗)。
  safeHandleWithCtx(WINDOW_CHANNELS.LIST_WINDOWS, ListWindowsInput, (input, { event }) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owner) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    const current = input.popoutName === undefined ? owner : (ownedPopoutWindow(owner, input.popoutName) ?? owner);
    return switchWindows(current).entries;
  });
  // 切换窗口选中 → 聚焦它(最小化的先还原)。只限列表会列出的窗口(不聚焦正在关闭 / 不属于任何主窗的窗口)。
  safeHandle(WINDOW_CHANNELS.FOCUS_WINDOW, FocusWindowInput, (input) => {
    const { entries, byId } = switchWindows(null);
    const win = entries.some((e) => e.id === input.id) ? byId.get(input.id) : undefined;
    if (!win) throw codedError(ERROR_CODES.NO_WINDOW, 'no such window');
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  // 「立即重启」(插件安装后):交给组合根走退出流程,不在这里直接 app.relaunch()/exit()(会绕过脏文件确认丢未保存内容)。
  safeHandle(WINDOW_CHANNELS.RELAUNCH_APP, RelaunchInput, () => {
    deps.relaunchApp();
  });
  // 本窗口排队的「开窗后执行」菜单命令(macOS 关光窗口后的 新建文本文件 / 打开最近,见 pending-window-commands):取一次即清。
  safeHandleWithCtx(WINDOW_CHANNELS.TAKE_PENDING_MENU_COMMAND, TakePendingMenuCommandInput, (_input, { event }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    return takeWindowCommand(win.id);
  });
  // macOS 标题栏代理图标(VSCode setRepresentedFilename):发起方窗口或它打开的 popout 子窗;其它平台 no-op。
  safeHandleWithCtx(WINDOW_CHANNELS.SET_REPRESENTED_FILENAME, SetRepresentedFilenameInput, (input, { event }) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owner) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    if (input.path !== '' && !path.isAbsolute(input.path)) {
      throw codedError(ERROR_CODES.BAD_INPUT, 'represented filename must be an absolute path');
    }
    if (process.platform !== 'darwin') return;
    const win = input.popoutName === undefined ? owner : ownedPopoutWindow(owner, input.popoutName);
    // 子窗正在关闭 / 已关:没有可设的窗口,不算错误
    if (!win || win.isDestroyed()) return;
    if (win.getRepresentedFilename() !== input.path) win.setRepresentedFilename(input.path);
  });
  // ⇧F10 / 菜单键(mac):在发起方窗口(带 popoutName → 它打开的那个子窗)的光标处弹可编辑元素的原生编辑菜单。
  safeHandleWithCtx(WINDOW_CHANNELS.SHOW_EDIT_CONTEXT_MENU, ShowEditContextMenuInput, (input, { event }) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owner) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    const { popoutName, ...request } = input;
    const win = popoutName === undefined ? owner : ownedPopoutWindow(owner, popoutName);
    // 子窗正在关闭 / 已关:不弹,不算错误
    if (!win || win.isDestroyed()) return false;
    return popupEditContextMenuAt(win, request, getMainT());
  });
  // ⌘ 点击 / 右键 macOS 自定义标题栏的标题:弹出发起方窗口代理文件的逐级路径菜单(VSCode provideCustomTitleContextMenu)。
  safeHandleWithCtx(WINDOW_CHANNELS.SHOW_TITLE_PATH_MENU, ShowTitlePathMenuInput, (_input, { event }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) throw codedError(ERROR_CODES.NO_WINDOW, 'no browser window');
    if (process.platform !== 'darwin') return false;
    const file = win.getRepresentedFilename();
    return file !== '' && popupTitlePathMenu(win, file);
  });
  // 窗口关闭清 map(防泄漏):工作区根、打开过的 Markdown 文档登记、未取走的开窗后命令。
  app.on('browser-window-created', (_event, win) => {
    win.on('closed', () => {
      clearWindowRoot(win.id);
      clearEditorDocuments(win.id);
      dropWindowCommand(win.id);
    });
  });
}

/**
 * 主窗口进入 / 退出全屏 → 推送 FULL_SCREEN_CHANGED(payload = 现在是否全屏)。macOS 标题栏全屏时不再给红绿灯留位。
 * BDD: src/__tests__/title-bar/
 */
export function wireFullScreenNotify(win: BrowserWindow): void {
  const send = () => sendToWindow(win, WINDOW_CHANNELS.FULL_SCREEN_CHANGED, win.isFullScreen(), '[full-screen]');
  win.on('enter-full-screen', send);
  win.on('leave-full-screen', send);
}
