// 应用菜单项即 renderer 命令(MENU_COMMAND_IDS,如 文件 → 打开文件夹… ⌘O):main 发 RUN_MENU_COMMAND,这里经命令注册表执行;
// 反向把菜单命令当前生效的主键推给 main(菜单 accelerator 跟随改键 / 解绑 / 冲突落败)。
// BDD: src/__tests__/explorer-commands/(第 5 条)、src/__tests__/app-menu-bar/

import { useEffect, useMemo } from 'react';
import { selectAll, undo } from '@codemirror/commands';
import { redoWithEditSelection } from '@/panels/Editor/codemirror-redo-selection';
import { EditorView } from '@codemirror/view';
import { coApi } from '@/lib/co-api';
import { tWithFallback } from '@/i18n';
import { hasOpenModalIn } from '@/design/Modal';
import { isInsideMenu } from '@/lib/menu-focus';
import { isNativeTextInput } from '@/lib/native-text-input';
import { isTerminalElement, whenHoldsInDocument } from '@/lib/editor-text-focus';
import { TERMINAL_KEPT_COMMAND_IDS } from '@/panels/Terminal/terminal-hotkeys';
import { runRegisteredCommand } from '@/lib/run-contributed-action';
import type { CommandRegistry, CommandSpec } from '@/plugins/registries/CommandRegistry';
import { useRegistry } from '@/plugins/registries/useRegistry';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { resolveDisplayHotkey } from '@/plugins/picker/use-picker-toggle-hotkey';
import { isHotkeyDispatchedIn, isHotkeyShadowed, winningCommandFor } from '@/plugins/command-palette/useCommandHotkeys';
import { canonicalHotkey, detectPlatform, type Platform } from '@/plugins/command-palette/format-hotkey';
import { getPopoutDocuments, runInCommandDocument, subscribePopoutDocuments } from '@/shell/dock/popout-documents';
import { useSettingValue } from '@/plugins/settings/values-store';
import {
  EDITOR_WORD_WRAP,
  FILES_AUTO_SAVE,
  WORKBENCH_EDITOR_SHOW_TABS,
  type EditorShowTabs,
  type FilesAutoSaveMode,
} from '@/plugins/settings/core-setting-specs';
import { useActivityBarVisible, useStatusBarVisible } from './workbench-layout';
import { isExplorerTreeFocused, matchTreeKeyCommand } from '@/panels/Explorer/tree-keyboard';
import { requestExplorer } from '@/panels/Explorer/explorer-requests';
import { hasFileOp } from '@/panels/Explorer/file-undo';
import { visibleCommandEditorGroupId } from '@/panels/Editor/editor-groups-actions';
import { conflictDiffMineViewOf } from '@/panels/Editor/conflict-diff-mine-view';
import { isEditorAreaPanelType } from '@/panels/Welcome/startup-editor';
import { getDockApi } from '@/shell/dock/dock-api-ref';
import { activePanelInDocument } from '@/shell/dock/group-mru';
import { isEditorGroupId } from '../../electron/shared/editor-group-id';
import { focusEditorNow } from '@/panels/Editor/editor-focus-registry';
import { markdownFindOf } from '@/panels/Editor/markdown-find-registry';
import { getEffectiveMode, groupActiveTabIdOf, liveEditorViewOf, useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  isEditUndoRedoPayload,
  isMenuCommandPayload,
  MENU_COMMAND_IDS,
  type MenuCheckboxId,
  type MenuCommandId,
} from '../../electron/shared/window-channels';

/** 菜单触发的命令作用于哪个窗口的文档:获焦的 popout 子窗(只有一个子窗时即它),否则主窗。 */
function menuCommandDocument(fromPopout: boolean): Document {
  if (!fromPopout) return document;
  const popouts = getPopoutDocuments();
  return popouts.find((doc) => doc.hasFocus()) ?? (popouts.length === 1 ? popouts[0]! : document);
}

/**
 * 只认登记过的菜单命令;任一文档(主窗 / popout 子窗)有 Modal 打开、或焦点在打开的菜单里时不执行(与工作台快捷键一致,
 * 对齐 VSCode)。命令作用于获焦的窗口(与热键分发同一机制 runInCommandDocument:popout 子窗获焦 → 该子窗)。
 * accelerator 触发(viaKey:按键已先经 renderer 分发而未被处理)→ 按命令的上下文条件重新判定,不成立不执行(终端里按 ⌘/
 * 不去注释编辑器);点击菜单项不受上下文条件限制,与命令面板一致(编辑器命令作用于该窗口的活动文本编辑器,没有则静默)。
 * 选择器类命令(转到文件 / 转到行 / 命令面板 / 打开最近)画在该窗口;在主窗打开面板的命令(⌘, / ⇧⌘F…)从子窗触发时激活主窗
 *(BDD: src/__tests__/popout-picker/)。
 */
export function runMenuCommand(commands: CommandRegistry, payload: unknown): void {
  if (!isMenuCommandPayload(payload)) return;
  const blocked = (doc: Document) => hasOpenModalIn(doc) || isInsideMenu(doc.activeElement);
  if (blocked(document) || getPopoutDocuments().some(blocked)) return;
  const spec = commands.get(payload.id);
  const doc = menuCommandDocument(payload.fromPopout);
  if (payload.viaKey && !whenHoldsInDocument(spec?.when, doc)) return;
  // 终端获焦时终端自己的键(⌃- 后退 / ⌃⇧- 前进…,见 TERMINAL_KEPT_COMMAND_IDS)留给 shell:xterm 没 preventDefault 时 macOS 原生菜单
  // 仍会按 accelerator 触发,这里不执行(VSCode 不在 commandsToSkipShell 的键交给 xterm,工作台命令不触发)
  if (payload.viaKey && TERMINAL_KEPT_COMMAND_IDS.has(payload.id) && isTerminalElement(doc.activeElement)) return;
  const label = spec ? tWithFallback(spec.titleKey, spec.title) : payload.id;
  void runInCommandDocument(doc, () => runRegisteredCommand(commands, payload.id, label));
}

/**
 * 焦点在编辑器正文里 → 用编辑器自己的撤销栈撤销 / 重做,返回 true(VSCode CoreEditingCommands.Undo / Redo 的 runEditorCommand:
 * 编辑器聚焦 → editor.getModel().undo() / redo(),不走 document.execCommand)。Chromium 原生撤销栈只记它见过的输入:命令产生的修改
 *(切换注释 / 缩进 / 替换 / 还原)、重做都不在其中,栈空时不派发 historyUndo / historyRedo,菜单点了没反应。
 * - Milkdown(ProseMirror 正文,含其代码块里的 CodeMirror)→ 在 ProseMirror 根上派发 beforeinput historyUndo / historyRedo,由
 *   prosemirror-history 自己的处理器执行(与 Chromium 原生撤销到达 ProseMirror 的同一入口;只读时它不处理)
 * - CodeMirror 正文(代码编辑器 / Markdown 源码 / 差异视图…)→ @codemirror/commands 的 undo / redo(只读时它们不改;重做经
 *   redoWithEditSelection,选区用该步编辑完成时的选区,同键表)
 * 输入框 / 文本域(含编辑器内的查找框)、终端等 → false,照旧原生(VSCode runDOMCommand)。
 */
function runFocusedEditorUndoRedo(doc: Document, op: 'undo' | 'redo'): boolean {
  const active = doc.activeElement;
  if (!active || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') return false;
  const pm = active.closest('.ProseMirror');
  if (pm) {
    const InputEventCtor = doc.defaultView?.InputEvent ?? InputEvent;
    const inputType = op === 'undo' ? 'historyUndo' : 'historyRedo';
    pm.dispatchEvent(new InputEventCtor('beforeinput', { inputType, bubbles: true, cancelable: true }));
    return true;
  }
  const root = active.closest('.cm-editor');
  const view = root ? EditorView.findFromDOM(root as HTMLElement) : null;
  if (!view || !view.contentDOM.contains(active)) return false;
  (op === 'undo' ? undo : redoWithEditSelection)(view);
  return true;
}

/**
 * 焦点在代码编辑器正文里 → CodeMirror 的 selectAll 选中整篇,返回 true(VSCode CoreEditingCommands.SelectAll 的 runEditorCommand)。
 * CodeMirror 只渲染视口附近的行:原生全选只选中已渲染部分(只有原选区为空时 CodeMirror 才把它纠正为整篇)。输入框(含编辑器内查找框)/
 * 其它 → false,照旧原生(VSCode runDOMCommand:document.execCommand('selectAll'))。Milkdown 正文是 ProseMirror,整篇都在 DOM 里,
 * 原生全选即整篇;只读预览(不可编辑)的原生全选是整页(混入界面文字)→ 只选中预览根的内容(VSCode 预览 ⌘A 只选预览;ProseMirror
 * 从 DOM 选区同步,⌘C 走预览纯文本序列化;焦点在预览代码块的 CodeMirror 里仍只全选该块,同键盘 ⌘A)。
 */
function runFocusedEditorSelectAll(doc: Document): boolean {
  const active = doc.activeElement;
  const root = active?.closest('.cm-editor');
  const view = root ? EditorView.findFromDOM(root as HTMLElement) : null;
  if (view && view.contentDOM.contains(active)) {
    selectAll(view);
    return true;
  }
  const preview = active?.closest('.ProseMirror[contenteditable="false"]');
  if (!preview) return false;
  doc.getSelection()?.selectAllChildren(preview);
  return true;
}

type UndoRedoOp = 'undo' | 'redo';

/** 焦点在编辑器正文里(ProseMirror,含其代码块;CodeMirror 的 contentDOM)。输入框 / 文本域不算(编辑器内的查找框是原生输入框)。 */
function isEditorTextElement(el: Element | null): boolean {
  if (!el || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return false;
  if (el.closest('.ProseMirror')) return true;
  const root = el.closest('.cm-editor');
  const view = root ? EditorView.findFromDOM(root as HTMLElement) : null;
  return view !== null && view.contentDOM.contains(el);
}

/**
 * 撤销 / 重做的去向。Ported from VSCode `EditorOrNativeTextInputCommand`(microsoft/vscode
 * `src/vs/editor/browser/coreCommands.ts`,MIT)+ 资源管理器实现(`files.contribution.ts` 的 `UndoCommand.addImplementation(110,
 * 'explorer')`):
 * - native:焦点在原生文本输入框 / textarea(含编辑器内查找框、文件树改名框、终端)→ 原生撤销(VSCode runDOMCommand)。
 *   刻意差异:VSCode 认任何 input(含勾选框);这里勾选框等非文本输入按非输入框往下分派
 * - none:有 Modal / 焦点在菜单里 → 不动(不能越过对话框改编辑器,也不能原生撤销别处的输入)
 * - explorer:文件树聚焦且有可撤销 / 重做的文件操作 → 文件操作(否则交给下一个实现)
 * - editor:编辑器正文有焦点 → 编辑器自己的撤销栈(栈空即无操作)
 * - active-editor:其它(搜索结果树、编辑器 tab、文件树无文件操作…)→ 聚焦活动编辑器后在它上面撤销;没有活动文本编辑器 → 无操作。
 *   不做原生撤销:Chromium 原生撤销栈整页共用,会撤掉没有焦点的输入框里的文字并把焦点拽过去
 */
function undoRedoRoute(doc: Document, op: UndoRedoOp): 'native' | 'none' | 'explorer' | 'editor' | 'active-editor' {
  const active = doc.activeElement;
  if (isNativeTextInput(active)) return 'native';
  if (hasOpenModalIn(doc) || isInsideMenu(active)) return 'none';
  const root = useWorkspaceStore.getState().root;
  if (root && isExplorerTreeFocused(doc) && hasFileOp(root, op === 'undo')) return 'explorer';
  if (isEditorTextElement(active)) return 'editor';
  return 'active-editor';
}

/**
 * 活动编辑器(触发窗口可见的编辑器组的活动 tab:代码编辑器,或 Markdown 编辑模式)先获焦再撤销 / 重做(VSCode generic-dom 实现:
 * `getActiveCodeEditor()` → `focus()` → 在编辑器上执行)。图片 / Markdown 预览等不是文本编辑器 → 无操作,焦点不动。
 * 触发窗口的活动 dock 面板是编辑器区面板(不属于编辑器组)时它就是活动编辑器:冲突比较 → 「你的版本」(getActiveCodeEditor 对差异
 * 编辑器返回 modified 一侧);搜索编辑器 / 设置页等 → 无操作(不去改别的编辑器组、拽走焦点)。
 */
function runActiveEditorUndoRedo(doc: Document, op: UndoRedoOp): void {
  runInCommandDocument(doc, () => {
    const api = getDockApi();
    const panel = api ? activePanelInDocument(api, doc) : undefined;
    if (panel && !isEditorGroupId(panel.id) && isEditorAreaPanelType(panel.view.contentComponent)) {
      const mine = conflictDiffMineViewOf(panel);
      if (mine) {
        mine.focus();
        (op === 'undo' ? undo : redoWithEditSelection)(mine);
      }
      return;
    }
    const groupId = visibleCommandEditorGroupId();
    const s = useEditorStore.getState();
    const tabId = groupId === undefined ? null : groupActiveTabIdOf(s, groupId);
    if (groupId === undefined || tabId === null) return;
    const tab = s.tabs.find((t) => t.id === tabId) ?? null;
    const isText = liveEditorViewOf(tabId, groupId) !== undefined || (markdownFindOf(tabId, groupId) !== undefined && getEffectiveMode(tab) === 'edit');
    if (isText && focusEditorNow(tabId, groupId)) runFocusedEditorUndoRedo(doc, op);
  });
}

/** 按 undoRedoRoute 执行;去向是原生撤销 → 不执行,返回 false(调用方放行 / 请 main 原生撤销)。 */
function routeUndoRedo(doc: Document, op: UndoRedoOp): boolean {
  const route = undoRedoRoute(doc, op);
  if (route === 'explorer') requestExplorer({ kind: op });
  else if (route === 'editor') runFocusedEditorUndoRedo(doc, op);
  else if (route === 'active-editor') runActiveEditorUndoRedo(doc, op);
  return route !== 'native';
}

/**
 * 撤销 / 重做键(⌘Z / ⇧⌘Z;Windows / Linux Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z,同树内键位)在冒泡到文档时还没人处理 → 按 undoRedoRoute 分派:
 * 输入框 / 文本域 → 放行(原生撤销:macOS 经应用菜单 accelerator,其它平台 Chromium 自己处理,同原行为;终端同);其余一律
 * preventDefault —— 编辑器正文(键表没处理,如只读的 CodeMirror)→ 交给编辑器自己的撤销栈(栈空即无操作,不落到原生);
 * 文件树无文件操作(树内处理器不认领)/ 搜索结果树 / 编辑器 tab / 编辑器面板根(点编辑区空白处)等 → 活动编辑器撤销;Modal / 菜单 → 无操作。不 preventDefault 时 macOS 原生菜单的
 * accelerator(main 直接原生撤销)与其它平台 Chromium 的默认撤销都作用于整页共用的原生撤销栈,会改掉没有焦点的输入框并把焦点拽过去。
 */
function undoRedoKeyHandler(
  doc: Document,
  platform: Platform,
  commands: Pick<CommandRegistry, 'getAll'> | undefined,
): (e: KeyboardEvent) => void {
  return (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const command = matchTreeKeyCommand(e, platform);
    if (command !== 'undo' && command !== 'redo') return;
    // 该键绑给了命令(用户把 ⌘Z 改绑给别的命令)且热键分发会执行它(无 Modal、不在菜单里)→ 交给热键分发:一个按键只分派一个
    // 命令,用户绑定优先于默认撤销(VSCode 单表裁决;与两处监听的注册先后无关)
    // popout 子窗的热键分发只执行子窗命令:胜者不是子窗命令 → 子窗没人执行它,照常兜底(否则落到原生菜单撤销)
    const winner = commands ? winningCommandFor(e, commands.getAll(), platform) : undefined;
    if (winner && isHotkeyDispatchedIn(winner, doc !== document) && !hasOpenModalIn(doc) && !isInsideMenu(doc.activeElement)) return;
    if (routeUndoRedo(doc, command)) e.preventDefault();
  };
}

/** 在主窗与当前 popout 子窗文档上(冒泡阶段)接撤销 / 重做键(子窗随开随关对账,见 undoRedoKeyHandler)。 */
export function trackUndoRedoKey(
  platform = detectPlatform(),
  commands?: Pick<CommandRegistry, 'getAll'>,
): { dispose: () => void } {
  const attached = new Map<Document, (e: KeyboardEvent) => void>();
  const attach = (doc: Document): void => {
    const handler = undoRedoKeyHandler(doc, platform, commands);
    doc.addEventListener('keydown', handler);
    attached.set(doc, handler);
  };
  const detach = (doc: Document): void => {
    const handler = attached.get(doc);
    if (handler) doc.removeEventListener('keydown', handler);
    attached.delete(doc);
  };
  attach(document);
  const sync = (): void => {
    const docs = getPopoutDocuments();
    for (const doc of [...attached.keys()]) if (doc !== document && !docs.includes(doc)) detach(doc);
    for (const doc of docs) if (!attached.has(doc)) attach(doc);
  };
  const unsubscribe = subscribePopoutDocuments(sync);
  sync();
  return {
    dispose: () => {
      unsubscribe();
      for (const doc of [...attached.keys()]) detach(doc);
    },
  };
}

/**
 * 应用菜单「编辑 → 撤销 / 重做」被点(VSCode UndoCommand / RedoCommand 多实现):在获焦窗口(popout 子窗获焦 → 该子窗)按
 * undoRedoRoute 分派 —— 文件树有文件操作 → 撤销 / 重做文件操作(同树内 ⌘Z);编辑器正文 → 编辑器自己的撤销栈(runFocusedEditorUndoRedo);
 * 输入框 / 文本域(含终端)→ 请 main 对该窗口原生撤销;其它 → 活动编辑器;Modal 打开 → 不动。
 * 「全选」(op selectAll,VSCode editor.action.selectAll):代码编辑器正文聚焦 → 编辑器全选整篇,否则原生全选(见 runFocusedEditorSelectAll)。
 * BDD: src/__tests__/app-menu-bar/
 */
export function runEditUndoRedo(payload: unknown): void {
  if (!isEditUndoRedoPayload(payload)) return;
  const doc = menuCommandDocument(payload.fromPopout);
  const op = payload.op;
  if (op === 'selectAll') {
    if (!hasOpenModalIn(doc) && runFocusedEditorSelectAll(doc)) return;
  } else {
    if (routeUndoRedo(doc, op)) return;
  }
  const popout = doc === document ? null : doc.defaultView;
  // 原生撤销失败(窗口已关等)无可提示的内容
  void Promise.resolve()
    .then(() =>
      popout ? coApi.window.viewAction(payload.op, { popoutName: popout.name }) : coApi.window.viewAction(payload.op),
    )
    .catch(() => undefined);
}

/**
 * 显示另一命令键位的菜单项:「设置…」(workbench.action.openSettings,只打开)显示 ⌘,(settings.toggle 的键位;VSCode 菜单「设置」
 * 显示 ⌘,)。设置未显示时两者效果相同;⌘, 在设置已显示时收回设置(本项目约定,见 settings-toggle)。
 */
const MENU_ACCELERATOR_FROM: Partial<Record<MenuCommandId, string>> = {
  'workbench.action.openSettings': 'settings.toggle',
};

/**
 * 菜单命令当前显示的主键(归一后的 hotkey,见 canonicalHotkey):与命令面板 / tooltip 同一规则(resolveDisplayHotkey:改键跟随、
 * 解绑 / 落在保留键上不显示,转到文件… / 显示所有命令显示其保留键),冲突落败(按下执行别的命令)不显示。未注册 → null。
 */
export function menuKeybindings(
  commands: Pick<CommandRegistry, 'get'>,
  all: readonly CommandSpec[],
  overrides: Readonly<Record<string, string>>,
  platform: Platform,
): Record<MenuCommandId, string | null> {
  const out = {} as Record<MenuCommandId, string | null>;
  for (const id of MENU_COMMAND_IDS) {
    const keyId = MENU_ACCELERATOR_FROM[id] ?? id;
    const spec = commands.get(keyId);
    const combo = spec && !isHotkeyShadowed(keyId, all, platform, overrides) ? resolveDisplayHotkey(spec, overrides, platform) : undefined;
    out[id] = combo ? canonicalHotkey(combo, platform) : null;
  }
  return out;
}

/** 勾选类菜单项的勾选状态:文件 → 自动保存 = files.autoSave ≠ off(VSCode toggled: config.files.autoSave != off)。 */
export function menuCheckedState(autoSave: FilesAutoSaveMode): Partial<Record<MenuCheckboxId, boolean>> {
  return { 'workbench.action.toggleAutoSave': autoSave !== 'off' };
}

/**
 * 显示 → 自动换行的勾选状态(VSCode toggled: editorWordWrap = 活动编辑器是否换行;Continuo 的换行是全局设置 editor.wordWrap,
 * 切换自动换行即翻转它)。BDD: src/__tests__/app-menu-bar/
 */
export function wordWrapMenuCheckedState(wordWrap: boolean): Partial<Record<MenuCheckboxId, boolean>> {
  return { 'editor.action.toggleWordWrap': wordWrap };
}

/**
 * 显示 › 外观的勾选状态(VSCode toggled:config.workbench.statusBar.visible、activityBar.location ≠ hidden、
 * config.workbench.editor.showTabs == multiple / none)。BDD: src/__tests__/workbench-layout-visibility/
 */
export function layoutMenuCheckedState(
  statusBarVisible: boolean,
  activityBarVisible: boolean,
  showTabs: EditorShowTabs,
): Partial<Record<MenuCheckboxId, boolean>> {
  return {
    'workbench.action.toggleStatusbarVisibility': statusBarVisible,
    'workbench.action.toggleActivityBarVisibility': activityBarVisible,
    'workbench.action.showMultipleEditorTabs': showTabs === 'multiple',
    'workbench.action.hideEditorTabs': showTabs === 'none',
  };
}

/**
 * 取走并执行 main 为本窗口排队的「开窗后执行」菜单命令(macOS 关光窗口后点 文件 → 新建文本文件 / 打开最近:main 开新窗口并排队,
 * 见 electron/main/lib/pending-window-commands)。窗口布局就绪后调用一次;取不到 / 无 preload → 什么也不做。
 * BDD: src/__tests__/macos-native-integration/
 */
export async function runPendingMenuCommand(commands: CommandRegistry): Promise<void> {
  try {
    const r = await coApi.window.takePendingMenuCommand();
    if (r.ok && r.data !== null) runMenuCommand(commands, { id: r.data, fromPopout: false, viaKey: false });
  } catch {
    // 无 preload / 旧 preload(测试替身):没有排队的命令
  }
}

export function useMenuCommands(commands: CommandRegistry): void {
  useEffect(() => coApi.window.onMenuCommand((payload) => runMenuCommand(commands, payload)), [commands]);
  useEffect(() => coApi.window.onEditUndoRedo(runEditUndoRedo), []);
  // ⌘Z / ⇧⌘Z 没被焦点处处理时按焦点分派(主窗与 popout 子窗;见 undoRedoKeyHandler)
  useEffect(() => trackUndoRedoKey(detectPlatform(), commands).dispose, [commands]);

  // 命令注册 / 注销、改键 / 解绑后重算;内容不变不重复推送。
  const all = useRegistry(commands);
  const overrides = useKeybindingsStore((s) => s.overrides);
  const platform = useMemo(() => detectPlatform(), []);
  const serialized = useMemo(
    () => JSON.stringify(menuKeybindings(commands, all, overrides, platform)),
    [commands, all, overrides, platform],
  );
  useEffect(() => {
    const keybindings = JSON.parse(serialized) as Record<MenuCommandId, string | null>;
    // 推送失败只影响菜单上的键位显示,不打扰用户
    coApi.window.setMenuKeybindings(keybindings).catch(() => undefined);
  }, [serialized]);

  // 勾选状态随设置变化推送(别的窗口改的设置经跨窗同步到达后同样推送,菜单是全应用共用的一份)。
  const autoSave = useSettingValue(FILES_AUTO_SAVE.id, FILES_AUTO_SAVE.default);
  const statusBarVisible = useStatusBarVisible();
  const activityBarVisible = useActivityBarVisible();
  const showTabs = useSettingValue(WORKBENCH_EDITOR_SHOW_TABS.id, WORKBENCH_EDITOR_SHOW_TABS.default);
  const wordWrap = useSettingValue(EDITOR_WORD_WRAP.id, EDITOR_WORD_WRAP.default);
  useEffect(() => {
    const checked = {
      ...menuCheckedState(autoSave),
      ...layoutMenuCheckedState(statusBarVisible, activityBarVisible, showTabs),
      ...wordWrapMenuCheckedState(wordWrap),
    };
    // 推送失败只影响菜单勾选显示,不打扰用户(测试替身可能没有该方法:同样吞掉)
    void Promise.resolve()
      .then(() => coApi.window.setMenuChecked(checked))
      .catch(() => undefined);
  }, [autoSave, statusBarVisible, activityBarVisible, showTabs, wordWrap]);
}
