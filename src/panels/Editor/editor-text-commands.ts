// 常用文本编辑命令(对齐 VSCode 的命令 id、英文标题、默认键),作用于触发窗口里获焦的文本编辑器视图(含编辑器组之外的冲突比较两侧、
// 搜索编辑器结果),焦点不在文本编辑器里时作用于编辑器组的活动 CodeMirror 视图(搜索编辑器为其结果区;组被编辑器区面板挡住 → 不作用)。
// - 按键:这些键已从 CodeMirror 键表去掉(codemirror-basic-setup),统一经命令注册表分发 → 快捷键页可改键 / 解绑;
//   `when: 'editorTextFocus'` 限定按键落在代码编辑器正文里才执行(终端 / 输入框 / Milkdown 代码块里照常)。
// - 执行:命令 id → CodeMirror 命令的实现在引擎 chunk(codemirror-text-commands,CodeEditor 挂载时登记);本模块在启动路径上
//   (EditorPlugin 注册命令),不静态引入编辑器引擎。有活动文本视图时它必已登记。
// - 没有文本编辑器(无 tab / 图片 / Markdown 编辑·预览模式)→ 静默;「查找」/「查找下一个·上一个」在 Markdown 编辑·预览里转给其查找条。
// BDD: src/__tests__/editor-text-commands/

import type { EditorView } from '@codemirror/view';
import { groupActiveTabIdOf, liveEditorViewOf, useEditorStore } from '@/stores/editor.store';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import type { Platform } from '@/plugins/command-palette/format-hotkey';
import { TEXT_EDITOR_ATTR, type CommandWhen } from '@/lib/editor-text-focus';
import { getCommandDocument } from '@/shell/dock/popout-documents';
import { editorAreaPanelCovering, visibleCommandEditorGroupId } from './editor-groups-actions';
import { markdownFindOf } from './markdown-find-registry';
import { searchEditorHandleOf } from '../SearchEditor/search-editor-open';
import { getDockApi } from '@/shell/dock/dock-api-ref';
import { activePanelInDocument } from '@/shell/dock/group-mru';
import { conflictDiffMineViewOf } from './conflict-diff-mine-view';

interface TextCommandDef {
  readonly id: string;
  /** i18n key 后缀:commands.editor.text.<key>.title */
  readonly key: string;
  readonly title: string;
  /** mac 默认键(无 = 不给默认键)。 */
  readonly mac?: string;
  /** Windows / Linux 默认键(缺省同 mac)。 */
  readonly other?: string;
  /** mac 的附加默认键(VSCode mac secondary)。 */
  readonly macAlso?: readonly string[];
  /** Windows / Linux 的附加默认键(VSCode secondary)。 */
  readonly otherAlso?: readonly string[];
  /** 上下文条件(缺省 editorTextFocus;查找类为 editorFocus —— 查找面板里同样生效,VSCode 同)。 */
  readonly when?: CommandWhen;
  /** 命令面板里的类别(`类别: 标题`)。 */
  readonly category?: { readonly title: string; readonly key: string };
}

/** VSCode merge-conflict 扩展的类别「Merge Conflict」。 */
const MERGE_CONFLICT = { title: 'Merge Conflict', key: 'commands.merge_conflict.category' } as const;

/**
 * 命令表(VSCode 默认键:mac / Windows;附加默认键同 VSCode secondary:查找下一个 / 上一个在 mac 另有 F3 / ⇧F3,触发建议另有
 * ⌘I(mac 还有 ⌥Esc)/ Ctrl+I,扩展 / 收缩选区在 mac 另有 ⌃⇧→ / ⌃⇧←)。
 */
export const EDITOR_TEXT_COMMANDS: readonly TextCommandDef[] = [
  { id: 'editor.action.commentLine', key: 'comment_line', title: 'Toggle Line Comment', mac: 'mod+/' },
  { id: 'editor.action.blockComment', key: 'block_comment', title: 'Toggle Block Comment', mac: 'shift+alt+a' },
  { id: 'editor.action.moveLinesUpAction', key: 'move_lines_up', title: 'Move Line Up', mac: 'alt+up' },
  { id: 'editor.action.moveLinesDownAction', key: 'move_lines_down', title: 'Move Line Down', mac: 'alt+down' },
  { id: 'editor.action.copyLinesUpAction', key: 'copy_lines_up', title: 'Copy Line Up', mac: 'shift+alt+up' },
  { id: 'editor.action.copyLinesDownAction', key: 'copy_lines_down', title: 'Copy Line Down', mac: 'shift+alt+down' },
  { id: 'editor.action.deleteLines', key: 'delete_lines', title: 'Delete Line', mac: 'mod+shift+k' },
  { id: 'editor.action.insertLineAfter', key: 'insert_line_after', title: 'Insert Line Below', mac: 'mod+enter' },
  // ⇧⌘Enter 与「切换终端缩放」同键:本命令只在编辑器正文获焦时胜出(when),终端里仍是缩放
  { id: 'editor.action.insertLineBefore', key: 'insert_line_before', title: 'Insert Line Above', mac: 'mod+shift+enter' },
  { id: 'editor.action.indentLines', key: 'indent_lines', title: 'Indent Line', mac: 'mod+]' },
  { id: 'editor.action.outdentLines', key: 'outdent_lines', title: 'Outdent Line', mac: 'mod+[' },
  {
    id: 'editor.action.addSelectionToNextFindMatch',
    key: 'add_next_match',
    title: 'Add Selection to Next Find Match',
    mac: 'mod+d',
  },
  {
    id: 'editor.action.selectHighlights',
    key: 'select_highlights',
    title: 'Select All Occurrences of Find Match',
    mac: 'mod+shift+l',
  },
  // 更改所有匹配项(VSCode editor.action.changeAll,⌘F2 / Ctrl+F2;编辑器右键菜单第一项):选中所有匹配项的同一实现
  { id: 'editor.action.changeAll', key: 'change_all', title: 'Change All Occurrences', mac: 'mod+f2' },
  { id: 'editor.action.insertCursorAbove', key: 'cursor_above', title: 'Add Cursor Above', mac: 'mod+alt+up', other: 'ctrl+alt+up' },
  {
    id: 'editor.action.insertCursorBelow',
    key: 'cursor_below',
    title: 'Add Cursor Below',
    mac: 'mod+alt+down',
    other: 'ctrl+alt+down',
  },
  { id: 'expandLineSelection', key: 'expand_line_selection', title: 'Expand Line Selection', mac: 'mod+l' },
  { id: 'editor.fold', key: 'fold', title: 'Fold', mac: 'mod+alt+[', other: 'ctrl+shift+[' },
  { id: 'editor.unfold', key: 'unfold', title: 'Unfold', mac: 'mod+alt+]', other: 'ctrl+shift+]' },
  // VSCode 为 ⌘K ⌘0 / ⌘K ⌘J 和弦;键位模型不支持和弦 → 不给默认键,只进命令面板(可自行绑定)
  { id: 'editor.foldAll', key: 'fold_all', title: 'Fold All' },
  { id: 'editor.unfoldAll', key: 'unfold_all', title: 'Unfold All' },
  { id: 'editor.action.jumpToBracket', key: 'jump_to_bracket', title: 'Go to Bracket', mac: 'mod+shift+\\' },
  { id: 'cursorUndo', key: 'cursor_undo', title: 'Cursor Undo', mac: 'mod+u' },
  // VSCode cursorRedo 无默认键(CodeMirror 自带的 ⇧⌘U / Alt+U 去掉:⇧⌘U 归「显示输出」)
  { id: 'cursorRedo', key: 'cursor_redo', title: 'Cursor Redo' },
  // 触发建议 / 扩展·收缩选区 / 语言功能(BDD: src/__tests__/editor-language-commands/)。⌘I 原是 CodeMirror 的扩展到父语法节点,
  // VSCode 里是触发建议;扩展选区挪到 VSCode 的 ⌃⇧⌘→(Windows / Linux ⇧Alt+→,原是 CodeMirror 的按语法选择)。
  {
    id: 'editor.action.triggerSuggest',
    key: 'trigger_suggest',
    title: 'Trigger Suggest',
    mac: 'ctrl+space',
    macAlso: ['alt+escape', 'mod+i'],
    otherAlso: ['mod+i'],
  },
  {
    id: 'editor.action.smartSelect.expand',
    key: 'smart_select_expand',
    title: 'Expand Selection',
    mac: 'ctrl+shift+mod+right',
    macAlso: ['ctrl+shift+right'],
    other: 'shift+alt+right',
  },
  {
    id: 'editor.action.smartSelect.shrink',
    key: 'smart_select_shrink',
    title: 'Shrink Selection',
    mac: 'ctrl+shift+mod+left',
    macAlso: ['ctrl+shift+left'],
    other: 'shift+alt+left',
  },
  { id: 'editor.action.formatDocument', key: 'format_document', title: 'Format Document', mac: 'shift+alt+f' },
  { id: 'editor.action.rename', key: 'rename', title: 'Rename Symbol', mac: 'f2' },
  { id: 'editor.action.revealDefinition', key: 'reveal_definition', title: 'Go to Definition', mac: 'f12' },
  { id: 'editor.action.quickFix', key: 'quick_fix', title: 'Quick Fix…', mac: 'mod+.' },
  {
    id: 'editor.action.marker.nextInFiles',
    key: 'next_problem',
    title: 'Go to Next Problem in Files (Error, Warning, Info)',
    mac: 'f8',
  },
  // Emmet: 展开缩写(VSCode 默认键 Tab 仅在 emmet.triggerExpansionOnTab 开时生效 —— 那条由 Emmet 扩展自己的 Tab 键处理,
  // 这里不给默认键;BDD: src/__tests__/editor-emmet/)
  { id: 'editor.emmet.action.expandAbbreviation', key: 'emmet_expand_abbreviation', title: 'Emmet: Expand Abbreviation' },
  // 查找 / 替换 / 查找下一个·上一个(VSCode actions.find ⌘F、startFindReplaceAction ⌥⌘F / Ctrl+H、nextMatchFindAction ⌘G + F3 /
  // F3、previousMatchFindAction ⇧⌘G + ⇧F3 / ⇧F3):键已从 CodeMirror 键表去掉,经注册表分发(可改键);when: editorFocus ——
  // 查找面板里同样生效(面板里再按 ⌘F 全选查找词)。Markdown 编辑 / 预览(及其查找条)里 editorFocus 同样成立,查找 / 查找下一个·
  // 上一个转给它的查找条(同一套可改键的绑定;替换不支持,静默)。BDD: src/__tests__/editor-find-keybindings/
  { id: 'actions.find', key: 'find', title: 'Find', mac: 'mod+f', when: 'editorFocus' },
  {
    id: 'editor.action.startFindReplaceAction',
    key: 'replace',
    title: 'Replace',
    mac: 'mod+alt+f',
    other: 'ctrl+h',
    when: 'editorFocus',
  },
  {
    id: 'editor.action.nextMatchFindAction',
    key: 'find_next',
    title: 'Find Next',
    mac: 'mod+g',
    macAlso: ['f3'],
    other: 'f3',
    when: 'editorFocus',
  },
  {
    id: 'editor.action.previousMatchFindAction',
    key: 'find_previous',
    title: 'Find Previous',
    mac: 'mod+shift+g',
    macAlso: ['shift+f3'],
    other: 'shift+f3',
    when: 'editorFocus',
  },
  // 合并冲突(VSCode merge-conflict 扩展,无默认键;BDD: src/__tests__/editor-merge-conflict/)。accept.* 作用于光标所在冲突,
  // accept.all-* 一次接受全部,next / previous 循环跳转。
  { id: 'merge-conflict.accept.all-current', key: 'merge_accept_all_current', title: 'Accept All Current', category: MERGE_CONFLICT },
  { id: 'merge-conflict.accept.all-incoming', key: 'merge_accept_all_incoming', title: 'Accept All Incoming', category: MERGE_CONFLICT },
  { id: 'merge-conflict.accept.all-both', key: 'merge_accept_all_both', title: 'Accept All Both', category: MERGE_CONFLICT },
  { id: 'merge-conflict.accept.current', key: 'merge_accept_current', title: 'Accept Current', category: MERGE_CONFLICT },
  { id: 'merge-conflict.accept.incoming', key: 'merge_accept_incoming', title: 'Accept Incoming', category: MERGE_CONFLICT },
  { id: 'merge-conflict.accept.both', key: 'merge_accept_both', title: 'Accept Both', category: MERGE_CONFLICT },
  { id: 'merge-conflict.next', key: 'merge_next', title: 'Next Conflict', category: MERGE_CONFLICT },
  { id: 'merge-conflict.previous', key: 'merge_previous', title: 'Previous Conflict', category: MERGE_CONFLICT },
];

/** 命令 id → 在视图上执行(CodeMirror 命令;引擎 chunk 登记)。 */
export type TextCommandRunner = (id: string, view: EditorView) => void;

let runner: TextCommandRunner | null = null;
let viewFromDom: ((dom: HTMLElement) => EditorView | null) | null = null;

/** 引擎 chunk 加载后登记实现与「.cm-editor → 视图」查找(重复登记以最后一次为准)。 */
export function registerTextCommandRunner(fn: TextCommandRunner, findView: (dom: HTMLElement) => EditorView | null): void {
  runner = fn;
  viewFromDom = findView;
}

/**
 * 触发窗口里获焦的文本编辑器视图(焦点在带 TEXT_EDITOR_ATTR 的 .cm-editor 里,含其查找面板;没有 → undefined)。
 * 编辑器组之外的文本编辑器(冲突比较两侧、搜索编辑器结果)靠它接命令(VSCode 差异编辑器两侧都是完整编辑器,命令作用于获焦的一侧)。
 */
function focusedTextView(): EditorView | undefined {
  const active = getCommandDocument().activeElement;
  // popout 子窗的元素不是主窗 HTMLElement 的实例 → 不用 instanceof
  const dom = active?.closest<HTMLElement>(`.cm-editor[${TEXT_EDITOR_ATTR}]`);
  return (dom && viewFromDom?.(dom)) ?? undefined;
}

/**
 * 触发窗口的编辑器组及其活动 tab(没有 → undefined)。组被冲突比较 / 设置页等编辑器区面板挡住 → undefined
 *(visibleCommandEditorGroupId:不动用户看不见的文件)。
 */
function activeTabTarget(): { readonly groupId: string; readonly tabId: string } | undefined {
  const groupId = visibleCommandEditorGroupId();
  if (groupId === undefined) return undefined;
  const tabId = groupActiveTabIdOf(useEditorStore.getState(), groupId);
  return tabId === null ? undefined : { groupId, tabId };
}

/** 命令作用的文本视图;tab = 它是编辑器组活动 tab 的视图时的组与 tab(导航记录用;冲突比较两侧 / 搜索编辑器结果没有)。 */
export interface CommandTextTarget {
  readonly view: EditorView;
  readonly tab?: { readonly groupId: string; readonly tabId: string };
  /** 视图是编辑器组活动搜索编辑器的结果区时为该组(转到行确认时露出该组;不记导航,故不放进 tab)。 */
  readonly searchEditorGroupId?: string;
  /** 视图是挡住编辑器组的冲突比较差异 tab 的「你的版本」时为该差异 tab 面板 id(转到行确认时露出它,第 285 轮)。 */
  readonly diffPanelId?: string;
}

/**
 * 编辑器组活动 tab 的 CodeMirror 视图(不论 DOM 是否接在文档上):文本编辑器 → 其视图(带 tab);搜索编辑器 → 其结果区
 *(VSCode getActiveCodeEditor 取 SearchEditor.getControl());都不是 → undefined。
 */
function activeTabTextTarget(tab: { readonly groupId: string; readonly tabId: string }): CommandTextTarget | undefined {
  const view = liveEditorViewOf(tab.tabId, tab.groupId);
  if (view) return { view, tab };
  const results = searchEditorHandleOf(tab.tabId, tab.groupId)?.resultView();
  return results ? { view: results, searchEditorGroupId: tab.groupId } : undefined;
}

/**
 * 命令作用的文本视图(文本命令与转到行同一规则):触发窗口里获焦的文本编辑器视图,否则编辑器组(可见时)活动 tab 的
 * CodeMirror 视图 —— 活动 tab 是搜索编辑器时为其结果区(如点状态栏位置项、查询框里 ⌃G);都没有 → undefined。
 */
export function commandTextTarget(): CommandTextTarget | undefined {
  const tab = activeTabTarget();
  const own = tab && activeTabTextTarget(tab);
  const active = own?.view.dom.isConnected ? own : undefined;
  const focused = focusedTextView();
  if (focused && focused !== active?.view) return { view: focused };
  return active;
}

/**
 * 转到行(⌃G)的目标:同 commandTextTarget;另外编辑器组只被终端 / 输出等视图挡住(视图 DOM 已摘下)时仍取其活动 tab 的视图
 *(含搜索编辑器结果区,第 270 轮)—— 与大纲 / ⇧⌘O 同一规则(isEditorGroupCoveredByEditorArea;VSCode 转到行作用于活动编辑器,
 * 与焦点在终端无关),确认时先露出该组(revealEditorGroupPanel)。被设置页等编辑器区面板挡住 → 没有(第 269 轮);被差异 tab 挡住
 * → 「你的版本」:差异 tab 是活动面板(见下),或差异 tab 本身又被同组终端挡住 / 终端在别的 dock 组获焦(第 285 轮;VSCode 焦点在
 * 终端时转到行同样作用于差异编辑器修改侧),后者确认时先露出差异 tab。
 */
export function gotoLineTextTarget(): CommandTextTarget | undefined {
  // 焦点不在文本视图里(如点状态栏光标位置项)、触发窗口的活动面板是冲突比较差异 tab → 「你的版本」(VSCode getCodeEditor 对差异
  // 编辑器取修改侧,状态栏位置项显示的也是它;第 284 轮)
  if (!focusedTextView()) {
    const api = getDockApi();
    const panel = api ? activePanelInDocument(api, getCommandDocument()) : undefined;
    const mine = panel && conflictDiffMineViewOf(panel);
    if (mine) return { view: mine };
  }
  const target = commandTextTarget();
  if (target) return target;
  const covering = editorAreaPanelCovering(visibleCommandEditorGroupId());
  if (covering) {
    const mine = conflictDiffMineViewOf(covering);
    return mine ? { view: mine, diffPanelId: covering.id } : undefined;
  }
  const tab = activeTabTarget();
  return tab && activeTabTextTarget(tab);
}

/** 活动 tab 是 Markdown 编辑 / 预览(Milkdown)→ 查找类命令转给其查找条;其余命令(含替换)静默。 */
function runInActiveMarkdown(id: string): void {
  const target = activeTabTarget();
  const find = target && markdownFindOf(target.tabId, target.groupId);
  if (!find) return;
  if (id === 'actions.find') find.open();
  else if (id === 'editor.action.nextMatchFindAction') find.step(1);
  else if (id === 'editor.action.previousMatchFindAction') find.step(-1);
}

/**
 * 在活动文本编辑器上执行命令;焦点交回该编辑器(从命令面板执行时)。没有文本编辑器 → 静默;其中「查找」「查找下一个 / 上一个」
 * 在 Markdown 编辑 / 预览里转给其查找条(替换不支持,静默)。
 */
export function runTextCommand(id: string): void {
  const view = commandTextTarget()?.view;
  if (!view) {
    runInActiveMarkdown(id);
    return;
  }
  if (!runner) return;
  runner(id, view);
  // 焦点已在该编辑器里(正文,或刚打开的查找面板)→ 不动
  if (!view.dom.contains(view.dom.ownerDocument.activeElement)) view.focus();
}

export function editorTextCommandSpecs(platform: Platform): CommandSpec[] {
  return EDITOR_TEXT_COMMANDS.map((c) => {
    const hotkey = platform === 'mac' ? c.mac : (c.other ?? c.mac);
    const also = platform === 'mac' ? c.macAlso : c.otherAlso;
    return {
      id: c.id,
      title: c.title,
      titleKey: `commands.editor.text.${c.key}.title`,
      ...(hotkey ? { hotkey } : {}),
      ...(also ? { secondaryHotkeys: also } : {}),
      ...(c.category ? { category: c.category.title, categoryKey: c.category.key } : {}),
      when: c.when ?? 'editorTextFocus',
      fn: () => runTextCommand(c.id),
    };
  });
}
