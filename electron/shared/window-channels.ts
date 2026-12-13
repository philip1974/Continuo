// Window IPC 通道(多窗口支持,issue #23 Phase 1)。
// renderer 调 coApi.window.create 在已有 main process 内开新主窗口,可选携带
// workspace 路径(注入 query string,renderer 启动时优先用)。

import type { z } from 'zod';
import type { WindowCreateInputSchema } from './window-create-schema';
import type { EditorContextMenuKind } from './editor-context-menu';

export const WINDOW_CHANNELS = {
  CREATE: 'window:create',
  /**
   * renderer 在 workspace.root 变化时调 → main 维护 windowId→root 映射,
   * 供 MCP agent terminal_create_session 的默认 cwd 解析使用。
   */
  NOTIFY_ROOT: 'window:notify-root',
  /**
   * renderer 要在本窗口打开文件夹(最近打开 / 打开文件夹… / 拖入文件夹)前先问 main:该文件夹已在**别的**主窗口打开
   * → main 聚焦那个窗口并返回 true,调用方不再改本窗口的 root(VSCode 同);否则 false,照常切换。payload `{ root }`。
   */
  FOCUS_WORKSPACE_WINDOW: 'window:focus-workspace-window',
  /**
   * 设置项「启动时恢复所有窗口」(VSCode window.restoreWindows)变化时 renderer 推送 `{ enabled }` → main 写入 explorer.json
   * 顶层 restoreAllWindowsOnLaunch(启动恢复在任何 renderer 之前读它)。
   */
  SET_RESTORE_WINDOWS: 'window:set-restore-windows',
  /**
   * 设置项「缩放级别」(VSCode window.zoomLevel)→ main(payload `{ level }`):夹到 [-8, 8] 后立即套用到所有窗口(主窗 +
   * popout),并缓存到 userData,冷启动首窗即用。BDD: src/__tests__/window-zoom/
   */
  SET_ZOOM_LEVEL: 'window:set-zoom-level',
  /**
   * renderer 解析出的主题(light / dark)变化时调 → main 记住最近主题,把所有窗口的 backgroundColor 改为对应
   * 画布色,之后新建的窗口 / popout 也用它(否则亮色用户开窗 / 缩放时未绘制区闪深色)。
   */
  NOTIFY_THEME: 'window:notify-theme',
  /**
   * 关闭发起方所在窗口(⌘W「关闭编辑器」已无可关面板时,对齐 VSCode)。main 调 win.close() 走关窗脏确认;
   * 不用 renderer 的 window.close()(不经 BrowserWindow 'close' 事件,会绕过脏确认)。
   */
  CLOSE: 'window:close',
  /**
   * 激活发起方所在窗口(BrowserWindow.focus)。popout 子窗获焦时从它触发的命令在主窗打开面板 / 选择器(⇧⌘F 搜索、⌘, 设置、
   * 新终端…)→ 主窗 renderer 请求激活自己,系统焦点随之进主窗(VSCode 同:辅助窗口里 ⇧⌘F 打开主窗的搜索视图并聚焦主窗)。
   * renderer 的 window.focus() 无用户激活时不激活窗口,故经 main。BDD: src/__tests__/popout-picker/
   */
  FOCUS: 'window:focus',
  /**
   * 重启应用(插件安装后「立即重启」)。main 走与 ⌘Q 相同的退出流程(各窗口脏文件确认 / flush / 清理),全部通过后
   * app.relaunch() 再退出;用户取消 → 不退出也不重启。
   */
  RELAUNCH_APP: 'window:relaunch-app',
  /**
   * main → renderer:应用菜单里「即某条命令」的菜单项被点(或按其 accelerator)→ 请求目标主窗执行该命令(payload
   * MenuCommandPayload,仅限 MENU_COMMAND_IDS 登记的 id)。popout 子窗聚焦时发给打开它的主窗。
   */
  RUN_MENU_COMMAND: 'window:run-menu-command',
  /**
   * main → renderer:点了应用菜单「编辑 → 撤销 / 重做」(鼠标点击;按键触发的直接走原生撤销)。payload EditUndoRedoPayload。
   * renderer 按焦点分派(VSCode UndoCommand 多实现):资源管理器文件树聚焦 → 撤销 / 重做文件操作;否则请 main 对获焦窗口做原生
   * 撤销 / 重做(window:view-action 'undo' / 'redo',编辑器 / 输入框 / 终端照旧)。popout 子窗获焦时发给打开它的主窗。
   * 「全选」同走此通道(op 'selectAll',VSCode 菜单全选是渲染进程命令 editor.action.selectAll):代码编辑器正文聚焦 → CodeMirror
   * 全选整篇,否则原生全选。
   * BDD: src/__tests__/app-menu-bar/
   */
  EDIT_UNDO_REDO: 'window:edit-undo-redo',
  /**
   * renderer → main:菜单命令当前生效的主键(`{ keybindings: { [id]: 归一后的 hotkey | null } }`,跟随改键 / 解绑 / 冲突落败)。
   * main 换算成 accelerator 只作显示,菜单随之重建。BDD: src/__tests__/app-menu-bar/
   */
  SET_MENU_KEYBINDINGS: 'window:set-menu-keybindings',
  /**
   * renderer → main:勾选类菜单项的勾选状态(`{ checked: { [id]: boolean } }`,仅限 MENU_CHECKBOX_IDS;如 文件 → 自动保存 =
   * files.autoSave ≠ off)。有变化才重建菜单。BDD: src/__tests__/files-auto-save/
   */
  SET_MENU_CHECKED: 'window:set-menu-checked',
  /**
   * 命令面板里的「重新加载窗口 / 切换全屏」(应用菜单 View 同款动作,payload `{ action, popoutName? }`,
   * 仅限 WINDOW_VIEW_ACTIONS):main 作用于发起方所在窗口;reload 走与菜单 ⌘R 相同的脏确认 + flush。带 popoutName
   *(在 dockview popout 子窗里触发:子窗的 window.open 名)→ 作用于发起方打开的那个子窗。
   */
  VIEW_ACTION: 'window:view-action',
  /**
   * 命令面板里的帮助命令(应用菜单「帮助」同款动作,payload `{ action }`,仅限 HELP_ACTIONS):文档 / 发行说明 / 报告问题打开
   * main 里的固定 https 链接(renderer 不传 URL),关于 = 「关于」对话框(模态于发起方窗口)。BDD: src/__tests__/help-commands/
   */
  HELP_ACTION: 'window:help-action',
  /**
   * 切换窗口(workbench.action.switchWindow)的列表:各主窗口及其 popout 子窗(VSCode 同列辅助窗口,排在所属主窗之后),标题与
   * 「当前窗口」(发起方所在窗口;带 popoutName → 发起方的那个子窗)。payload `{ popoutName? }`,返回 WindowSwitchEntry[]。
   * BDD: src/__tests__/switch-window/
   */
  LIST_WINDOWS: 'window:list-windows',
  /** 切换窗口选中后聚焦该窗口(payload `{ id }`;只限 LIST_WINDOWS 会列出的窗口,最小化的先还原)。 */
  FOCUS_WINDOW: 'window:focus-window',
  /**
   * renderer → main(invoke,payload `{}`):发起方所在窗口当前是否全屏(返回 boolean)。macOS 标题栏非全屏时给红绿灯留位,
   * 全屏时红绿灯隐藏、不留(VSCode `.monaco-workbench.fullscreen` 隐藏 window-controls-container)。BDD: src/__tests__/title-bar/
   */
  IS_FULL_SCREEN: 'window:is-full-screen',
  /** main → renderer:主窗口进入 / 退出全屏(payload boolean = 现在是否全屏)。 */
  FULL_SCREEN_CHANGED: 'window:full-screen-changed',
  /**
   * main → renderer(打开该子窗的主窗):dockview popout 子窗被移动(BrowserWindow 'move',payload = 子窗的 window.open 名)。
   * 替代 dockview 每帧 rAF 轮询子窗 screenX / screenY(开着 popout 时主 renderer 一直 120Hz 跑、最小化也不停)。
   * BDD: src/__tests__/popout-window-move/
   */
  POPOUT_MOVED: 'window:popout-moved',
  /**
   * main → renderer(打开该子窗的主窗):dockview popout 子窗的窗口状态变了(最大化 / 还原 / 全屏 / 退出全屏 / 改尺寸 / 移动;
   * 建窗时也推一次),payload PopoutWindowStatePayload。renderer 写布局时最大化 / 全屏的子窗存普通矩形 + 状态,重启恢复对应状态。
   * BDD: src/__tests__/window-state-restore/popout-window-mode.spec.ts
   */
  POPOUT_STATE: 'window:popout-state',
  /**
   * renderer → main(invoke,payload `{}`):取走 main 为本窗口排队的「开窗后执行」的菜单命令(返回 MenuCommandId | null,取一次即清)。
   * macOS 关光窗口后点文件 → 新建文本文件 / 打开最近:main 开新窗口并为它排队该命令,窗口布局就绪后 renderer 取走执行。
   * BDD: src/__tests__/macos-native-integration/
   */
  TAKE_PENDING_MENU_COMMAND: 'window:take-pending-menu-command',
  /**
   * renderer → main(invoke,payload `{ path, popoutName? }`):macOS 标题栏代理图标(BrowserWindow.setRepresentedFilename)= 该窗口
   * 活动编辑器的磁盘文件;非磁盘文件 / 非编辑器 → `''`(清除)。带 popoutName → 发起方打开的那个 dockview popout 子窗(VSCode
   * window.ts updateRepresentedFilename 按主窗 / 辅助窗各自的活动编辑器)。其它平台 no-op。BDD: src/__tests__/macos-native-integration/
   */
  SET_REPRESENTED_FILENAME: 'window:set-represented-filename',
  /**
   * renderer → main(invoke,payload `{}`):⌘ 点击 / 右键 macOS 自定义标题栏的标题 → 在发起方窗口弹出代理文件的逐级路径菜单(原生菜单,
   * 点一级 = 在 Finder 中显示;VSCode window.ts provideCustomTitleContextMenu)。没有代理文件 → 不弹(返回 false)。
   */
  SHOW_TITLE_PATH_MENU: 'window:show-title-path-menu',
  /**
   * renderer → main(invoke,payload ShowEditContextMenuPayload):mac 上可编辑元素里按 ⇧F10 / 菜单键 → 在光标处弹可编辑元素右键的
   * 同一份原生编辑菜单(VSCode editor.action.showContextMenu;mac Chromium 不把这两个键变成 contextmenu)。带 popoutName → 弹在
   * 发起方打开的那个子窗。没有可弹的项 → false。BDD: src/__tests__/edit-context-menu/
   */
  SHOW_EDIT_CONTEXT_MENU: 'window:show-edit-context-menu',
} as const;

/** SHOW_EDIT_CONTEXT_MENU 的 payload:x / y = 发起文档里的 CSS 像素(光标左下角);kind = 代码编辑器菜单种类(其它可编辑元素 null)。 */
export interface ShowEditContextMenuPayload extends WindowViewActionTarget {
  readonly x: number;
  readonly y: number;
  readonly editable: boolean;
  readonly hasSelection: boolean;
  readonly kind: EditorContextMenuKind | null;
  /** 焦点是原生 <input> / <textarea>(才有撤销 / 重做项;contenteditable / CodeMirror 自有撤销栈)。 */
  readonly textField: boolean;
}

/** popout 子窗的窗口状态(同 VSCode AuxiliaryWindowMode;普通以外的两种才持久化)。 */
export type PopoutWindowMode = 'maximized' | 'fullscreen';

/** popout 子窗当前状态:mode + 普通矩形(dockview position 的口径:窗口左上角屏幕坐标 + 内容尺寸)。 */
export interface PopoutWindowState {
  readonly mode: 'normal' | PopoutWindowMode;
  readonly bounds: { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
}

/** POPOUT_STATE 的 payload:name = 子窗 window.open 名。 */
export interface PopoutWindowStatePayload {
  readonly name: string;
  readonly state: PopoutWindowState;
}

/** POPOUT_STATE payload 校验(renderer 侧;preload 不校验)。 */
export function isPopoutWindowStatePayload(raw: unknown): raw is PopoutWindowStatePayload {
  if (typeof raw !== 'object' || raw === null) return false;
  const p = raw as Record<string, unknown>;
  if (typeof p['name'] !== 'string' || typeof p['state'] !== 'object' || p['state'] === null) return false;
  const st = p['state'] as Record<string, unknown>;
  if (st['mode'] !== 'normal' && st['mode'] !== 'maximized' && st['mode'] !== 'fullscreen') return false;
  const b = st['bounds'];
  if (typeof b !== 'object' || b === null) return false;
  const r = b as Record<string, unknown>;
  return ['left', 'top', 'width', 'height'].every((k) => typeof r[k] === 'number' && Number.isFinite(r[k]));
}

/**
 * renderer 装在 globalThis 上的订阅函数名:构建期改写后的 dockview `onDidWindowMoveEnd(window)` 经它订阅「该 popout 被移动」
 *(见 scripts/vite-dockview-popout-move.ts)。签名 `(popout: Window, onMove: () => void) => () => void`(返回 unsubscribe)。
 */
export const POPOUT_MOVE_HOOK_GLOBAL = '__continuoOnPopoutWindowMove';

/** 切换窗口列表的一项(window:list-windows)。 */
export interface WindowSwitchEntry {
  /** BrowserWindow id(window:focus-window 用它)。 */
  readonly id: number;
  readonly title: string;
  /** popout 子窗所属主窗的 id;主窗口 → null。 */
  readonly parentId: number | null;
  /** 发起切换的窗口(列表里标「当前窗口」)。 */
  readonly current: boolean;
}

/** window:view-action 可执行的动作(BDD: src/__tests__/command-discoverability/)。 */
// 放大 / 缩小 / 重置缩放不在此列:它们改设置项 window.zoomLevel(所有窗口统一,见 SET_ZOOM_LEVEL)。
// undo / redo:应用菜单「编辑 → 撤销 / 重做」焦点不在文件树时的原生撤销 / 重做(webContents.undo / redo,同 role 菜单项);
// selectAll:菜单「全选」焦点不在代码编辑器正文时的原生全选(webContents.selectAll)。
export const WINDOW_VIEW_ACTIONS = ['reload', 'toggleFullScreen', 'undo', 'redo', 'selectAll'] as const;
export type WindowViewAction = (typeof WINDOW_VIEW_ACTIONS)[number];
/** window:help-action 可执行的动作(VSCode 帮助菜单:文档 / 显示发行说明 / 报告问题 / 关于)。 */
export const HELP_ACTIONS = ['documentation', 'releaseNotes', 'reportIssue', 'about'] as const;
export type HelpAction = (typeof HELP_ACTIONS)[number];
/** window:view-action 的 popoutName 上限(dockview popout 名 = `<dockview id>-<组 id>`,远小于此)。 */
export const POPOUT_NAME_MAX = 256;
/** window:view-action 的可选目标:popout 子窗的 window.open 名。 */
export interface WindowViewActionTarget {
  readonly popoutName?: string;
}
/**
 * window:focus 的方式(缺省 = 激活该窗口,最小化的先还原,VSCode `FocusMode.Transfer`):`moveTop` = 只移到最上层、系统焦点窗口不变(VSCode `hostService.moveTop`,
 * 程序来源激活另一窗口的编辑器组时);`force` = 本应用不在前台也抢到前台(VSCode `FocusMode.Force`,`debug.focusWindowOnBreak`)。
 */
export const WINDOW_FOCUS_MODES = ['moveTop', 'force'] as const;
export type WindowFocusMode = (typeof WINDOW_FOCUS_MODES)[number];
export interface WindowFocusTarget extends WindowViewActionTarget {
  readonly mode?: WindowFocusMode;
}

/** 只出现在代码编辑器右键菜单里的菜单命令(edit-context-menu:更改所有匹配项 / 格式化文档;命令面板同时在应用菜单里)。 */
/** main 原生对话框里的按钮触发的 renderer 命令(不在菜单栏里):外链确认框「配置受信任的域 → 管理受信任的域」打开设置页。 */
export const DIALOG_COMMAND_IDS = ['workbench.action.manageTrustedDomain'] as const;

export const EDITOR_CONTEXT_MENU_COMMAND_IDS = [
  'editor.action.changeAll',
  'editor.action.formatDocument',
  'editor.action.revealDefinition',
] as const;

/**
 * 应用菜单项即 renderer 命令(对齐 VSCode 菜单栏 MenuId.MenubarXxx 的命令项):main 只认这些 id 发 RUN_MENU_COMMAND,renderer
 * 只执行这些 id。菜单上的 accelerator 由 renderer 推送的生效键位换算(SET_MENU_KEYBINDINGS),只作显示:按键由 renderer 的
 * 全局热键分发处理(VSCode 同:菜单键位来自渲染进程的 keybinding service)。BDD: src/__tests__/app-menu-bar/
 */
export const MENU_COMMAND_IDS = [
  // 文件
  'workbench.action.files.newUntitledFile',
  'workbench.action.files.openFile',
  'workbench.action.files.openFolder',
  'workbench.action.openRecent',
  'workbench.action.files.save',
  'workbench.action.files.saveAs',
  'workbench.action.files.saveAll',
  'workbench.action.toggleAutoSave',
  'workbench.action.reopenClosedEditor',
  'workbench.action.clearRecentFiles',
  'workbench.action.files.revert',
  'workbench.action.closeActiveEditor',
  'workbench.action.closeFolder',
  'workbench.action.closeWindow',
  // 首选项(macOS 应用菜单;其它平台 文件 → 首选项)
  'workbench.action.openSettings',
  'workbench.action.openGlobalKeybindings',
  // 编辑
  'actions.find',
  'editor.action.startFindReplaceAction',
  'workbench.action.findInFiles',
  'editor.action.commentLine',
  'editor.action.blockComment',
  // 选择
  'expandLineSelection',
  'editor.action.copyLinesUpAction',
  'editor.action.copyLinesDownAction',
  'editor.action.moveLinesUpAction',
  'editor.action.moveLinesDownAction',
  'editor.action.insertCursorAbove',
  'editor.action.insertCursorBelow',
  'editor.action.addSelectionToNextFindMatch',
  'editor.action.selectHighlights',
  // 编辑器右键菜单专用(不在应用菜单栏里;VSCode 同),见 EDITOR_CONTEXT_MENU_COMMAND_IDS
  ...EDITOR_CONTEXT_MENU_COMMAND_IDS,
  ...DIALOG_COMMAND_IDS,
  // 显示
  'workbench.action.showCommands',
  'workbench.view.explorer',
  'workbench.view.debug',
  'workbench.view.output',
  'workbench.action.terminal.toggleTerminal',
  'explorer.toggleSidebar',
  'editor.action.toggleWordWrap',
  'workbench.action.zoomReset',
  'workbench.action.zoomIn',
  'workbench.action.zoomOut',
  // 显示 › 外观(VSCode MenubarAppearanceMenu)
  'workbench.action.toggleFullScreen',
  'workbench.action.toggleStatusbarVisibility',
  'workbench.action.toggleActivityBarVisibility',
  'workbench.action.showMultipleEditorTabs',
  'workbench.action.hideEditorTabs',
  'workbench.action.splitEditor',
  'workbench.action.splitEditorDown',
  // 转到
  'workbench.action.navigateBack',
  'workbench.action.navigateForward',
  'workbench.action.quickOpen',
  'workbench.action.gotoSymbol',
  'workbench.action.gotoLine',
  'editor.action.jumpToBracket',
  'editor.action.marker.nextInFiles',
  'workbench.action.focusFirstEditorGroup',
  'workbench.action.focusSecondEditorGroup',
  'workbench.action.focusThirdEditorGroup',
  'workbench.action.focusFourthEditorGroup',
  'workbench.action.focusFifthEditorGroup',
  'workbench.action.nextEditor',
  'workbench.action.previousEditor',
  // 终端
  'terminal.new',
  'workbench.action.terminal.split',
  'workbench.action.terminal.runActiveFile',
  'workbench.action.terminal.runSelectedText',
  // 帮助
  'workbench.action.openWalkthrough',
] as const;

export type MenuCommandId = (typeof MENU_COMMAND_IDS)[number];

/** 勾选类菜单项(type: 'checkbox';勾选状态由 renderer 经 SET_MENU_CHECKED 推送)。 */
export const MENU_CHECKBOX_IDS = [
  'workbench.action.toggleAutoSave',
  // 显示 › 外观:状态栏 / 活动栏可见、标签栏「多个标签页 / 隐藏」(VSCode toggled 条件同)
  'workbench.action.toggleStatusbarVisibility',
  'workbench.action.toggleActivityBarVisibility',
  'workbench.action.showMultipleEditorTabs',
  'workbench.action.hideEditorTabs',
  // 显示 → 自动换行(VSCode toggled: editorWordWrap;Continuo 的换行是全局设置 editor.wordWrap)
  'editor.action.toggleWordWrap',
] as const satisfies readonly MenuCommandId[];
export type MenuCheckboxId = (typeof MENU_CHECKBOX_IDS)[number];

const MENU_CHECKBOX_ID_SET: ReadonlySet<string> = new Set(MENU_CHECKBOX_IDS);

export function isMenuCheckboxId(id: unknown): id is MenuCheckboxId {
  return typeof id === 'string' && MENU_CHECKBOX_ID_SET.has(id);
}

const MENU_COMMAND_ID_SET: ReadonlySet<string> = new Set(MENU_COMMAND_IDS);

export function isMenuCommandId(id: unknown): id is MenuCommandId {
  return typeof id === 'string' && MENU_COMMAND_ID_SET.has(id);
}

/**
 * RUN_MENU_COMMAND 的 payload:id = 菜单命令;fromPopout = 获焦的是 dockview popout 子窗(命令作用于该子窗,见 getCommandDocument);
 * viaKey = 由菜单 accelerator 触发(Electron triggeredByAccelerator)—— 按键已先经 renderer 分发而未被处理,renderer 按
 * 命令的上下文条件(when)重新判定,不成立不执行(VSCode 同:accelerator 触发时交给渲染进程按键位重新解析)。
 */
export interface MenuCommandPayload {
  readonly id: MenuCommandId;
  readonly fromPopout: boolean;
  readonly viaKey: boolean;
}

/** EDIT_UNDO_REDO 的 payload:op = 撤销 / 重做 / 全选;fromPopout = 获焦的是 dockview popout 子窗。 */
export interface EditUndoRedoPayload {
  readonly op: 'undo' | 'redo' | 'selectAll';
  readonly fromPopout: boolean;
}

/** EDIT_UNDO_REDO payload 校验(renderer 侧;preload 不校验)。 */
export function isEditUndoRedoPayload(raw: unknown): raw is EditUndoRedoPayload {
  if (typeof raw !== 'object' || raw === null) return false;
  const p = raw as Record<string, unknown>;
  return (p['op'] === 'undo' || p['op'] === 'redo' || p['op'] === 'selectAll') && typeof p['fromPopout'] === 'boolean';
}

/** RUN_MENU_COMMAND payload 校验(renderer 侧;preload 不校验)。 */
export function isMenuCommandPayload(raw: unknown): raw is MenuCommandPayload {
  if (typeof raw !== 'object' || raw === null) return false;
  const p = raw as Record<string, unknown>;
  return isMenuCommandId(p['id']) && typeof p['fromPopout'] === 'boolean' && typeof p['viaKey'] === 'boolean';
}

/** SET_MENU_KEYBINDINGS 每条键位的长度上限(与命令注册表 CMD_HOTKEY_MAX 同值,只挡滥用)。 */
export const MENU_HOTKEY_MAX = 64;

/** window:create 入参:由 main 的 zod schema 推出(单一来源,见 window-create-schema.ts)。 */
export type IpcWindowCreateInput = z.infer<typeof WindowCreateInputSchema>;

