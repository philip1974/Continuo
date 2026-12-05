// 应用菜单模板(对齐 VSCode mac 菜单栏:应用 / 文件 / 编辑 / 选择 / 显示 / 转到 / 终端 / 窗口 / 帮助,只取关键入口)。标签随界面语言:
// role 项保留 role(系统行为 / 默认快捷键不变)、传 label: t(...)(Electron 的 role 默认标签只有英文)。
// 命令项(MENU_COMMAND_IDS)= renderer 命令:点击经 sendMenuCommand 发给获焦窗口的主窗执行;accelerator 是 renderer 推送的
// 当前生效主键(跟随改键 / 解绑 / 冲突落败,见 menu-keybindings),registerAccelerator: false 只显示不抢键。
// 语言切换 / 键位变化时由 index.ts rebuildAppMenu 整体重建。BDD: src/__tests__/command-discoverability/、src/__tests__/app-menu-bar/
import { app, BrowserWindow, type BaseWindow, type KeyboardEvent, type MenuItemConstructorOptions } from 'electron';
import { menuCommandTargetWindow, runEditUndoRedo, sendMenuCommand } from './lib/menu-command';
import { menuAcceleratorOf, menuKeyLabelOf, withMenuKeyLabel } from './menu-keybindings';
import { menuCheckedOf } from './menu-checked';
import { applyMenuMnemonics } from './menu-mnemonic';
import { HELP_LINKS, PRODUCT_NAME } from './help-links';
import type { MenuCheckboxId, MenuCommandId } from '../shared/window-channels';
import type { MainT } from './i18n';
import type { TranslationKey } from '../shared/i18n-locales/en';

/** 菜单里依赖组合根(main/index.ts)的动作:开窗 / 重新加载(含脏确认 + flush)。 */
export interface AppMenuActions {
  readonly newWindow: () => void;
  readonly openFolderInNewWindow: () => void;
  readonly reloadWindow: (win: BrowserWindow, ignoreCache: boolean) => void;
  /** 帮助菜单的外链(文档 / 发行说明 / 报告问题,见 help-links;只开 https)。 */
  readonly openHelpLink: (url: string) => void;
  /** Windows / Linux 帮助 → 关于:版本信息对话框(VSCode ShowAboutDialogAction;macOS 用应用菜单的 role about)。 */
  readonly showAbout: (win: BrowserWindow | undefined) => void;
  /**
   * 是否还有打开的主窗口(macOS 关光窗口后应用不退出:命令项无窗口可执行 → 有兜底的走兜底,其余置灰,同 VSCode menubar.ts
   * 的 closedLastWindow + fallbackMenuHandlers)。缺省 = 有。BDD: src/__tests__/macos-native-integration/
   */
  readonly hasOpenWindow?: () => boolean;
  /** 无窗口时的兜底:开新窗口,布局就绪后在其中执行该命令(新建文本文件 / 打开最近)。 */
  readonly runInNewWindow?: (id: MenuCommandId) => void;
  /** 无窗口时的「清除最近打开…」兜底:main 直接确认并清空(VSCode workspacesHistoryMainService.clearRecentlyOpened({ confirm }))。 */
  readonly clearRecentlyOpened?: () => void;
  /** 最近活动的主窗口(没有获焦窗口而它已最小化时,命令项在其中执行;VSCode windowsMainService.getLastActiveWindow)。 */
  readonly lastActiveWindow?: () => BrowserWindow | undefined;
}

/** 菜单命令 → 显示的 accelerator(缺省取 renderer 推送的生效键位)。 */
export type MenuAcceleratorOf = (id: MenuCommandId) => string | undefined;

/** 菜单命令 → 写进标签的非原生键位(小键盘键,见 menu-keybindings)。 */
export type MenuKeyLabelOf = (id: MenuCommandId) => string | undefined;

/** 勾选项 → 是否勾选(缺省取 renderer 推送的状态,见 menu-checked)。 */
export type MenuCheckedOf = (id: MenuCheckboxId) => boolean;

type Item = MenuItemConstructorOptions;
const SEPARATOR: Item = { type: 'separator' };

export function appMenuTemplate(
  t: MainT,
  actions: AppMenuActions,
  isMac: boolean = process.platform === 'darwin',
  acceleratorOf: MenuAcceleratorOf = (id) => menuAcceleratorOf(id, isMac),
  checkedOf: MenuCheckedOf = menuCheckedOf,
  keyLabelOf: MenuKeyLabelOf = (id) => menuKeyLabelOf(id, isMac),
): Item[] {
  const name = app.name;
  // macOS 关光窗口(应用不退出):命令项没有 renderer 可执行 → 有兜底的走兜底,其余置灰(VSCode menubar.ts setMenu 的 fallback 分支;
  // 其它平台关掉最后一个窗口即退出,不会进入此状态)。窗口数在 0 与非 0 之间变化时 index.ts 重建菜单。
  const noWindow = isMac && actions.hasOpenWindow?.() === false;
  const { runInNewWindow, clearRecentlyOpened } = actions;
  const noWindowFallbacks: Partial<Record<MenuCommandId, () => void>> = {
    'workbench.action.files.openFolder': () => actions.openFolderInNewWindow(),
    ...(runInNewWindow
      ? {
          'workbench.action.files.newUntitledFile': () => runInNewWindow('workbench.action.files.newUntitledFile'),
          'workbench.action.openRecent': () => runInNewWindow('workbench.action.openRecent'),
        }
      : {}),
    ...(clearRecentlyOpened ? { 'workbench.action.clearRecentFiles': () => clearRecentlyOpened() } : {}),
  };
  // 没有获焦窗口时,最近活动的主窗口若已最小化则借用它(VSCode menubar.ts runActionInRenderer:不在无焦点时执行动作
  // —— #25907 / #11928,但最近活动窗口最小化时照常执行 —— #63000;不还原窗口,同 VSCode)。
  const minimizedLastActive = (): BrowserWindow | undefined => {
    const last = actions.lastActiveWindow?.();
    return last && !last.isDestroyed() && last.isMinimized() ? last : undefined;
  };
  // 重新加载 / 强制重新加载:作用于获焦窗口的主窗 —— popout 子窗 → 打开它的主窗(子窗界面属于主窗 renderer,子窗本身不刷新:
  // 会清空 dockview 注入的 portal 而黑屏);同命令面板「重新加载窗口」与 VSCode 辅助窗口里的 Reload Window(重载整个工作台)。
  const reloadOwnerWindow = (win: BaseWindow | undefined, ignoreCache: boolean): void => {
    if (!(win instanceof BrowserWindow)) return;
    const owner = menuCommandTargetWindow(win);
    if (owner) actions.reloadWindow(owner, ignoreCache);
  };
  // 命令项:点击 = 在获焦窗口执行命令(popout 子窗 → 打开它的主窗执行,命令作用于该子窗);没有获焦窗口 → 最小化的最近活动主窗;
  // 都没有可用主窗 → fallback。
  // triggeredByAccelerator(macOS 上 registerAccelerator: false 无效,按键未被 renderer 处理时仍会触发)→ viaKey,renderer
  // 按命令的上下文条件重新判定(VSCode:accelerator 触发的菜单项交给渲染进程按键位重新解析)。
  const command = (id: MenuCommandId, labelKey: TranslationKey, fallback?: () => void): Item => {
    const accelerator = acceleratorOf(id);
    const base: Item = {
      // id = 命令 id(同一菜单内唯一;e2e 钩子据此找菜单项)
      id,
      label: accelerator ? t(labelKey) : withMenuKeyLabel(t(labelKey), keyLabelOf(id)),
      ...(accelerator ? { accelerator, registerAccelerator: false } : {}),
    };
    if (noWindow) {
      const noWindowFallback = noWindowFallbacks[id];
      return noWindowFallback ? { ...base, click: () => noWindowFallback() } : { ...base, enabled: false };
    }
    return {
      ...base,
      click: (_item, win, event: KeyboardEvent) => {
        if (!sendMenuCommand(win ?? minimizedLastActive(), id, event?.triggeredByAccelerator === true)) fallback?.();
      },
    };
  };

  // 勾选项:勾选状态取 renderer 推送的状态。Electron 点击时自行翻转 checked,而 renderer 只在状态真的变化时推送(命令被 Modal 拦下 /
  // 没执行时菜单会留下与实际相反的勾)→ 点击时先按主进程记录的状态校正,命令改了状态再由推送重建菜单。
  const checkbox = (id: MenuCheckboxId, labelKey: TranslationKey): Item => {
    const item = command(id, labelKey);
    const click = item.click;
    return {
      ...item,
      type: 'checkbox',
      checked: checkedOf(id),
      ...(click
        ? {
            click: (menuItem, win, event) => {
              menuItem.checked = checkedOf(id);
              click(menuItem, win, event);
            },
          }
        : {}),
    };
  };

  // 首选项(VSCode:macOS 在应用菜单 Code → Preferences,其它平台 File → Preferences):设置… = workbench.action.openSettings(只打开 / 聚焦,同 VSCode;显示 ⌘, = settings.toggle 的键位)、
  // 键盘快捷方式 = 打开设置的快捷键页。
  const preferencesItem: Item = {
    label: t('menu.app.preferences'),
    submenu: [
      command('workbench.action.openSettings', 'menu.app.settings'),
      command('workbench.action.openGlobalKeybindings', 'menu.app.keyboard_shortcuts'),
    ],
  };

  const fileSubmenu: Item[] = [
    // 新建文本文件(VSCode 文件菜单首项 ⌘N = workbench.action.files.newUntitledFile;新建窗口 ⇧⌘N)。新建窗口没有对应的
    // renderer 命令(VSCode workbench.action.newWindow 在 Continuo 未注册),键位保持写死。
    command('workbench.action.files.newUntitledFile', 'menu.file.new_text_file'),
    {
      label: t('menu.file.new_window'),
      accelerator: 'CmdOrCtrl+Shift+N',
      click: () => actions.newWindow(),
    },
    SEPARATOR,
    // 打开文件…(VSCode workspaceActions OpenFileAction,2_open 组首项;可多选文件,工作区外的文件同样打开)。VSCode mac 菜单此处是
    //「打开…」(openFileFolder,⌘O,文件和文件夹都可选)、Windows / Linux 是「打开文件… Ctrl+O」;Continuo 以文件夹为中心,⌘O / Ctrl+O
    // 保留给「打开文件夹」(用户习惯与和弦缺失:VSCode Windows / Linux 的打开文件夹是 Ctrl+K Ctrl+O 和弦),本项不设默认键。
    command('workbench.action.files.openFile', 'menu.file.open_file'),
    // 打开文件夹(VSCode 文件菜单同款 ⌘O):即 renderer 命令 workbench.action.files.openFolder(在当前窗口切换工作区,
    // 单飞 / 失败提示 / 焦点交文件树都在命令里)。没有可用主窗(mac 关光窗口)→ 选定后在新窗口打开。
    command('workbench.action.files.openFolder', 'menu.file.open_folder', () => actions.openFolderInNewWindow()),
    {
      label: t('menu.file.open_folder_in_new_window'),
      click: () => actions.openFolderInNewWindow(),
    },
    command('workbench.action.openRecent', 'menu.file.open_recent'),
    // VSCode 在「打开最近 ▸」子菜单首项;这里「打开最近」是文件夹选择器,紧随其后放同组
    command('workbench.action.reopenClosedEditor', 'menu.file.reopen_closed_editor'),
    // VSCode「打开最近 ▸」子菜单末项「清除最近打开…」(z_clear 组;确认后清空,BDD: src/__tests__/clear-recent-history/)
    command('workbench.action.clearRecentFiles', 'menu.file.clear_recent'),
    SEPARATOR,
    // 保存 / 另存为… / 全部保存(VSCode 文件菜单同组;BDD: src/__tests__/editor-save-as/)
    command('workbench.action.files.save', 'menu.file.save'),
    command('workbench.action.files.saveAs', 'menu.file.save_as'),
    command('workbench.action.files.saveAll', 'menu.file.save_all'),
    SEPARATOR,
    // 自动保存(VSCode 文件菜单同款勾选项:勾选 = files.autoSave ≠ off,点击 = workbench.action.toggleAutoSave;
    // BDD: src/__tests__/files-auto-save/)。点击后按主进程记录的状态校正勾选,renderer 推送新状态重建菜单(见 checkbox)。
    checkbox('workbench.action.toggleAutoSave', 'menu.file.auto_save'),
    // 其它平台没有应用菜单:首选项放 File 菜单(VSCode:File → Preferences)。
    ...(isMac ? [] : [SEPARATOR, preferencesItem]),
    SEPARATOR,
    // VSCode 文件菜单 6_close 组:还原文件 / 关闭编辑器 / 关闭文件夹 / 关闭窗口(fileActions.contribution、workspaceActions)
    command('workbench.action.files.revert', 'menu.file.revert'),
    command('workbench.action.closeActiveEditor', 'menu.file.close_editor'),
    command('workbench.action.closeFolder', 'menu.file.close_folder'),
    // 关窗口 = renderer 命令 workbench.action.closeWindow(VSCode 同,默认 ⇧⌘W / Ctrl+Shift+W,键位跟随键位表)。⌘W / Ctrl+W 归
    //「关闭编辑器」命令(workbench.action.closeActiveEditor:关当前文件 tab / 面板,无可关的才关窗口)。
    // 不用 mac 的 { role: 'close' }:它自带 ⌘W,一按直接关整个窗口并杀掉窗内全部终端。
    // 命令经 window:close 关窗(触发 'close' → 关窗脏确认);popout 子窗获焦 → 只关该子窗。
    command('workbench.action.closeWindow', 'menu.file.close_window'),
    ...(isMac ? [] : [{ role: 'quit', label: t('menu.app.exit') } satisfies Item]),
  ];

  // 撤销 / 重做不用 role(role 只做原生撤销):VSCode 菜单走 undo / redo 多实现命令 —— 文件树聚焦时撤销文件操作。按键触发照旧原生
  //(文件树自己处理 ⌘Z,未处理的按键才到菜单);键位同 Electron role 默认(重做:Windows Ctrl+Y,其它 Shift+CmdOrCtrl+Z)。
  // 其余原生编辑项保留 role(输入框 / 终端 / 编辑器里由系统分发);其后是 VSCode 编辑菜单的查找 / 注释(作用于获焦窗口的活动文本编辑器,
  // 没有文本编辑器 → 静默,与命令面板一致)。
  // 全选同理(VSCode 菜单全选是渲染进程命令 editor.action.selectAll):role selectAll 只做原生全选,CodeMirror 只渲染视口附近的行,
  // 原选区非空时原生全选只选中已渲染部分 → 点击交给 renderer,代码编辑器聚焦时用编辑器自己的全选;键位同 role 默认 CmdOrCtrl+A。
  const undoRedoItem = (op: 'undo' | 'redo' | 'selectAll', accelerator: string): Item => ({
    id: op,
    label: t(op === 'undo' ? 'menu.edit.undo' : op === 'redo' ? 'menu.edit.redo' : 'menu.edit.select_all'),
    accelerator,
    click: (_item, win, event: KeyboardEvent) => runEditUndoRedo(win, op, event?.triggeredByAccelerator === true),
  });
  const selectAllItem = (): Item => undoRedoItem('selectAll', 'CmdOrCtrl+A');
  const editSubmenu: Item[] = [
    undoRedoItem('undo', 'CmdOrCtrl+Z'),
    undoRedoItem('redo', process.platform === 'win32' ? 'Control+Y' : 'Shift+CmdOrCtrl+Z'),
    SEPARATOR,
    { role: 'cut', label: t('menu.edit.cut') },
    { role: 'copy', label: t('menu.edit.copy') },
    { role: 'paste', label: t('menu.edit.paste') },
    ...(isMac
      ? ([
          { role: 'pasteAndMatchStyle', label: t('menu.edit.paste_and_match_style') },
          { role: 'delete', label: t('menu.edit.delete') },
          selectAllItem(),
        ] satisfies Item[])
      : ([{ role: 'delete', label: t('menu.edit.delete') }, SEPARATOR, selectAllItem()] satisfies Item[])),
    SEPARATOR,
    command('actions.find', 'menu.edit.find'),
    command('editor.action.startFindReplaceAction', 'menu.edit.replace'),
    SEPARATOR,
    command('workbench.action.findInFiles', 'menu.edit.find_in_files'),
    SEPARATOR,
    command('editor.action.commentLine', 'menu.edit.toggle_line_comment'),
    command('editor.action.blockComment', 'menu.edit.toggle_block_comment'),
    ...(isMac
      ? ([
          SEPARATOR,
          {
            label: t('menu.edit.speech'),
            submenu: [
              { role: 'startSpeaking', label: t('menu.edit.start_speaking') },
              { role: 'stopSpeaking', label: t('menu.edit.stop_speaking') },
            ],
          },
        ] satisfies Item[])
      : []),
  ];

  // 选择(VSCode Selection 菜单的精简版):作用于获焦窗口的活动文本编辑器。
  const selectionSubmenu: Item[] = [
    selectAllItem(),
    command('expandLineSelection', 'menu.selection.expand_line'),
    SEPARATOR,
    command('editor.action.copyLinesUpAction', 'menu.selection.copy_line_up'),
    command('editor.action.copyLinesDownAction', 'menu.selection.copy_line_down'),
    command('editor.action.moveLinesUpAction', 'menu.selection.move_line_up'),
    command('editor.action.moveLinesDownAction', 'menu.selection.move_line_down'),
    SEPARATOR,
    command('editor.action.insertCursorAbove', 'menu.selection.add_cursor_above'),
    command('editor.action.insertCursorBelow', 'menu.selection.add_cursor_below'),
    command('editor.action.addSelectionToNextFindMatch', 'menu.selection.add_next_occurrence'),
    command('editor.action.selectHighlights', 'menu.selection.select_all_occurrences'),
  ];

  // 同 Electron 默认 viewMenu,只把 reload / forceReload 换成先走脏确认 + flush 的自定义项(role 项的 click 会被 role
  // 动作抢先执行,无法拦截)。
  // 前半是 VSCode 显示菜单的命令项(命令面板 / 各视图 / 侧栏 / 自动换行)。

  // 外观 ▸(VSCode MenubarAppearanceMenu:1_toggle_view 全屏 | 2_workbench_layout 状态栏 / 活动栏 | 3_workbench_layout_move 标签栏 ▸)。
  // 全屏是命令项(workbench.action.toggleFullScreen,F11 / mac ⌃⌘F 由 renderer 分发、可改键);没有可用主窗时直接切换获焦窗口。
  // BDD: src/__tests__/workbench-layout-visibility/
  const appearanceSubmenu: Item[] = [
    command('workbench.action.toggleFullScreen', 'menu.view.full_screen', () => {
      const win = BrowserWindow.getFocusedWindow();
      win?.setFullScreen(!win.isFullScreen());
    }),
    SEPARATOR,
    checkbox('workbench.action.toggleStatusbarVisibility', 'menu.view.status_bar'),
    checkbox('workbench.action.toggleActivityBarVisibility', 'menu.view.activity_bar'),
    SEPARATOR,
    {
      label: t('menu.view.tab_bar'),
      submenu: [
        checkbox('workbench.action.showMultipleEditorTabs', 'menu.view.tab_bar_multiple'),
        checkbox('workbench.action.hideEditorTabs', 'menu.view.tab_bar_hidden'),
      ],
    },
  ];

  const viewSubmenu: Item[] = [
    command('workbench.action.showCommands', 'menu.view.command_palette'),
    SEPARATOR,
    // 外观 ▸(VSCode 2_appearance,在编辑器布局之前)
    { label: t('menu.view.appearance'), submenu: appearanceSubmenu },
    // 编辑器布局 ▸(VSCode MenubarLayoutMenu 1_split:只有本项目已有的向右 / 向下拆分)
    {
      label: t('menu.view.editor_layout'),
      submenu: [
        command('workbench.action.splitEditor', 'menu.view.split_right'),
        command('workbench.action.splitEditorDown', 'menu.view.split_down'),
      ],
    },
    SEPARATOR,
    // VSCode 3_views:资源管理器 / 搜索 / 运行(workbench.view.debug)
    command('workbench.view.explorer', 'menu.view.explorer'),
    command('workbench.action.findInFiles', 'menu.view.search'),
    command('workbench.view.debug', 'menu.view.run'),
    command('workbench.action.terminal.toggleTerminal', 'menu.view.terminal'),
    command('workbench.view.output', 'menu.view.output'),
    SEPARATOR,
    command('explorer.toggleSidebar', 'menu.view.toggle_sidebar'),
    // 自动换行:勾选项(VSCode toggled: editorWordWrap;这里 = 设置 editor.wordWrap,所有编辑器统一)
    checkbox('editor.action.toggleWordWrap', 'menu.view.word_wrap'),
    SEPARATOR,
    {
      label: t('menu.view.reload'),
      accelerator: 'CmdOrCtrl+R',
      ...(noWindow ? { enabled: false } : {}),
      click: (_item, win) => reloadOwnerWindow(win, false),
    },
    {
      label: t('menu.view.force_reload'),
      accelerator: 'Shift+CmdOrCtrl+R',
      ...(noWindow ? { enabled: false } : {}),
      click: (_item, win) => reloadOwnerWindow(win, true),
    },
    { role: 'toggleDevTools', label: t('menu.view.toggle_dev_tools') },
    SEPARATOR,
    // 缩放 = renderer 命令(改设置项 window.zoomLevel,所有窗口统一;VSCode 同为命令项)。不用 role:role 按窗口各自缩放、
    // 键位固定 ⌘+(US 键盘 ⌘= 不触发);命令的默认键 ⌘= / ⌘- / ⌘0(附加键 ⇧⌘= / ⇧⌘- / 小键盘)由 renderer 分发并显示在此。
    command('workbench.action.zoomReset', 'menu.view.reset_zoom'),
    command('workbench.action.zoomIn', 'menu.view.zoom_in'),
    command('workbench.action.zoomOut', 'menu.view.zoom_out'),
  ];

  const goSubmenu: Item[] = [
    command('workbench.action.navigateBack', 'menu.go.back'),
    command('workbench.action.navigateForward', 'menu.go.forward'),
    SEPARATOR,
    command('workbench.action.quickOpen', 'menu.go.go_to_file'),
    command('workbench.action.gotoSymbol', 'menu.go.go_to_symbol'),
    // VSCode 4_symbol_nav / 5_infile_nav / 6_problem_nav
    command('editor.action.revealDefinition', 'menu.go.go_to_definition'),
    SEPARATOR,
    command('workbench.action.gotoLine', 'menu.go.go_to_line'),
    command('editor.action.jumpToBracket', 'menu.go.go_to_bracket'),
    SEPARATOR,
    command('editor.action.marker.nextInFiles', 'menu.go.next_problem'),
    SEPARATOR,
    command('workbench.action.nextEditor', 'menu.go.next_editor'),
    command('workbench.action.previousEditor', 'menu.go.previous_editor'),
    // 切换组 ▸(VSCode MenubarSwitchGroupMenu 1_focus_index:第 1 – 5 组)
    {
      label: t('menu.go.switch_group'),
      submenu: [
        command('workbench.action.focusFirstEditorGroup', 'menu.go.group_1'),
        command('workbench.action.focusSecondEditorGroup', 'menu.go.group_2'),
        command('workbench.action.focusThirdEditorGroup', 'menu.go.group_3'),
        command('workbench.action.focusFourthEditorGroup', 'menu.go.group_4'),
        command('workbench.action.focusFifthEditorGroup', 'menu.go.group_5'),
      ],
    },
  ];

  const terminalSubmenu: Item[] = [
    command('terminal.new', 'menu.terminal.new_terminal'),
    command('workbench.action.terminal.split', 'menu.terminal.split_terminal'),
    command('workbench.action.terminal.toggleTerminal', 'menu.terminal.toggle_terminal'),
    // VSCode MenubarTerminalMenu 的 2_run 组(运行任务等 Continuo 没有):运行活动文件 / 运行所选文本
    SEPARATOR,
    command('workbench.action.terminal.runActiveFile', 'menu.terminal.run_active_file'),
    command('workbench.action.terminal.runSelectedText', 'menu.terminal.run_selected_text'),
  ];

  // 帮助(VSCode MenubarHelpMenu):1_welcome 欢迎 / 显示所有命令 / 文档 / 发行说明;2_reference 键盘快捷方式参考(VSCode 打开 PDF 速查表,
  // 这里打开设置的快捷键页);3_feedback 报告问题;z_about 关于(仅 Windows / Linux,macOS 在应用菜单)。外链见 help-links。
  const link = (labelKey: TranslationKey, url: string): Item => ({
    label: t(labelKey),
    click: () => actions.openHelpLink(url),
  });
  const helpSubmenu: Item[] = [
    command('workbench.action.openWalkthrough', 'menu.help.welcome'),
    command('workbench.action.showCommands', 'menu.help.show_all_commands'),
    link('menu.help.documentation', HELP_LINKS.documentation),
    link('menu.help.release_notes', HELP_LINKS.releaseNotes),
    SEPARATOR,
    command('workbench.action.openGlobalKeybindings', 'menu.help.keyboard_shortcuts_reference'),
    SEPARATOR,
    link('menu.help.report_issue', HELP_LINKS.reportIssue),
    ...(isMac
      ? []
      : [
          SEPARATOR,
          {
            label: t('menu.app.about', { name: PRODUCT_NAME }),
            click: (_item, win) => actions.showAbout(win instanceof BrowserWindow ? win : undefined),
          } satisfies Item,
        ]),
  ];

  // 同 Electron 默认 windowMenu;其它平台不带 role close(其 Ctrl+W 直接关整窗,关窗口在 File 菜单 ⇧Ctrl+W)。
  // 最小化:macOS 用 role(⌘M,系统惯例);其它平台不用 role —— 它自带 Ctrl+M,焦点不在编辑器 / 终端时一按就把窗口最小化
  //(VSCode Windows / Linux 没有最小化键,Ctrl+M 是「切换 Tab 键移动焦点」)。
  const windowSubmenu: Item[] = isMac
    ? [
        { role: 'minimize', label: t('menu.window.minimize') },
        { role: 'zoom', label: t('menu.window.zoom') },
        SEPARATOR,
        { role: 'front', label: t('menu.window.front') },
      ]
    : [
        {
          label: t('menu.window.minimize'),
          click: (_item, win) => {
            if (win instanceof BrowserWindow) win.minimize();
          },
        },
      ];

  // 标签助记符:Windows / Linux 顶层菜单 Alt+F / Alt+E …(catalog 的 `&&`),文本里的 `&` 转义;macOS 去掉(见 menu-mnemonic)。
  return applyMenuMnemonics([
    ...(isMac
      ? ([
          {
            label: name,
            submenu: [
              { role: 'about', label: t('menu.app.about', { name }) },
              SEPARATOR,
              preferencesItem,
              SEPARATOR,
              { role: 'services', label: t('menu.app.services') },
              SEPARATOR,
              { role: 'hide', label: t('menu.app.hide', { name }) },
              { role: 'hideOthers', label: t('menu.app.hide_others') },
              { role: 'unhide', label: t('menu.app.show_all') },
              SEPARATOR,
              { role: 'quit', label: t('menu.app.quit', { name }) },
            ],
          },
        ] satisfies Item[])
      : []),
    { label: t('menu.file.label'), submenu: fileSubmenu },
    { role: 'editMenu', label: t('menu.edit.label'), submenu: editSubmenu },
    { label: t('menu.selection.label'), submenu: selectionSubmenu },
    { role: 'viewMenu', label: t('menu.view.label'), submenu: viewSubmenu },
    { label: t('menu.go.label'), submenu: goSubmenu },
    { label: t('menu.terminal.label'), submenu: terminalSubmenu },
    { role: 'windowMenu', label: t('menu.window.label'), submenu: windowSubmenu },
    // role help:macOS 帮助菜单带系统搜索框
    { role: 'help', label: t('menu.help.label'), submenu: helpSubmenu },
  ], isMac);
}
