// 更改文件编码 / 更改行尾序列(VSCode workbench.action.editor.changeEncoding / changeEOL;状态栏编码 / 行尾项点击同一入口)。
// - 编码:第一步选「通过编码重新打开 / 通过编码保存」,第二步选编码。重新打开脏 tab 先确认「放弃更改并重新打开」(VSCode 同);
//   保存遇表示不了的字符 → 提示,不写(VSCode / iconv 会静默写成 `?`)。
// - 行尾:LF / CRLF,整篇换行统一改写,tab 变脏,保存写回(VSCode pushEOL)。
// - 选定(行尾 / 通过编码保存 / 重新打开)后把焦点交回编辑器(VSCode activeTextEditorControl.focus();状态栏点开时焦点在状态栏按钮,
//   选择器关闭只会还给它)。
// - 打开非 UTF-8 文件失败(FS_UNKNOWN_ENCODING)→ 直接弹编码选择器,选定后按该编码打开(VSCode 是二进制占位编辑器里的
//  「仍然打开」,随后可通过编码重新打开;这里合成一步)。
// BDD: src/__tests__/editor-text-encoding/

import { t } from '@/i18n';
import { notify } from '@/notifications/notify';
import { fileFailureText, notifySaveFailed } from '@/notifications/notify-open-failed';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { isolateHistory } from '@codemirror/commands';
import { liveEditorViewOf, reloadUndoGroupOf, showsMarkdownPreview, useEditorStore } from '@/stores/editor.store';
import { lineEndingChange } from '@/panels/Editor/codemirror-line-ending';
import {
  activeGroupTab,
  saveHotkeyLabel,
  saveTabWithPrompts,
  showsImagePreviewInCommandGroup,
} from '@/panels/Editor/editor-commands';
import { EDITOR_DISK_CHANGED, reopenWithEncoding, saveFile } from '@/panels/Editor/editor-file-actions';
import { editorFileDeps } from '@/panels/Editor/editor-file-deps';
import { focusMountedEditor } from '@/panels/Editor/editor-focus-registry';
import { findEditorFileTabById } from '@/panels/Editor/editor-tab-lookup';
import { flushEditorWriteBacks } from '@/panels/Editor/editor-writeback-registry';
import { editorTabTitle, isUntitledPath } from '@/panels/Editor/untitled';
import {
  convertLineEndings,
  documentLineEnding,
  failsForChosenEncoding,
  saveEncodingOf,
  tabEncodingOf,
  type LineEnding,
} from '@/panels/Editor/editor-encoding';
import { isTextEncodingId, type TextEncodingId } from '../../../electron/shared/text-encoding';
import { isSearchEditorTabPath } from '@/panels/SearchEditor/search-editor-serialization';
import { encodingPickItems } from './encoding-picks';
import { showEncodingPicker as show, useEncodingPickerStore, type EncodingPickRequest } from './store';
import { acceptIndentationPick, pickTargetGroup } from './indentation-actions';

export const CHANGE_ENCODING_COMMAND_ID = 'workbench.action.editor.changeEncoding';
export const CHANGE_EOL_COMMAND_ID = 'workbench.action.editor.changeEOL';

/**
 * 可改编码 / 行尾的文本 tab(图片 tab 只读、内容是 stat 指纹)。搜索编辑器不算:VSCode SearchEditorInput 不支持编码、结果区只读
 *(changeEOL 要求可写编辑器),且存盘固定 `\n`(改了行尾也会被悄悄写回 LF)。
 */
function textTab(tabId: string | undefined) {
  const tab =
    tabId === undefined ? activeGroupTab() : findEditorFileTabById(useEditorStore.getState().tabs, tabId);
  return tab && !showsImagePreviewInCommandGroup(tab) && !isSearchEditorTabPath(tab.filePath) ? tab : null;
}

/**
 * 可改行尾的 tab:另排除 Markdown 预览(只读,不是文本编辑器;VSCode 行尾项 / changeEOL 只作用于文本编辑器)。编码不改内容,
 * 预览里照常可通过编码重新打开 / 保存。
 */
function eolTab(tabId: string | undefined) {
  const tab = textTab(tabId);
  return tab && !showsMarkdownPreview(tab) ? tab : null;
}

/** 更改文件编码(tabId 缺省 = 触发窗口编辑器组的活动 tab;无文本 tab → 无操作)。 */
// 无标题文件没有磁盘内容可重新读:跳过第一步,直接选「通过编码保存」的编码(VSCode ChangeEncodingAction 对 untitled 同),
// 选定 = 设成 tab 的编码,首次另存为按它写盘(saveWithEncoding)。
// groupId:状态栏传它所显示的编辑器组,选定后把焦点交回该组里的编辑器(见 PickTarget)。
export function openChangeEncoding(tabId?: string, groupId?: string): void {
  const tab = textTab(tabId);
  if (!tab) return;
  const target = { tabId: tab.id, groupId: pickTargetGroup(tabId, groupId) };
  if (!isUntitledPath(tab.filePath)) {
    show({ kind: 'action', ...target });
    return;
  }
  const request = { kind: 'save', ...target } as const;
  show(request, encodingPickItems(request, { encoding: saveEncodingOf(tab) }).selectedIndex);
}

/** 直接进入「通过编码重新打开」的编码选择(外部改成解不了码的内容后的提示按钮;无文本 tab → 无操作)。 */
export function openReopenWithEncoding(tabId: string): void {
  const tab = textTab(tabId);
  if (!tab) return;
  const request = { kind: 'reopen', tabId: tab.id } as const;
  show(request, encodingPickItems(request, { encoding: tabEncodingOf(tab) }).selectedIndex);
}

/** 更改行尾序列(同上),选中行落在当前行尾。 */
export function openChangeEol(tabId?: string, groupId?: string): void {
  const tab = eolTab(tabId);
  if (!tab) return;
  const request = { kind: 'eol', tabId: tab.id, groupId: pickTargetGroup(tabId, groupId) } as const;
  show(request, encodingPickItems(request, { eol: documentLineEnding(tab.content, tab.eol) }).selectedIndex);
}

/** 选择器里确定了一项(Enter / 单击)。 */
export function acceptEncodingPick(request: EncodingPickRequest, id: string): void {
  const store = useEncodingPickerStore.getState();
  // 状态栏缩进项 / 缩进宽度(BDD: src/__tests__/editor-indentation/)
  if (request.kind === 'indent' || request.kind === 'indent-size') {
    acceptIndentationPick(request, id);
    return;
  }
  if (request.kind === 'action') {
    if (id !== 'reopen' && id !== 'save') return;
    const tab = textTab(request.tabId);
    if (!tab) return store.close();
    const next = { kind: id, tabId: tab.id, groupId: request.groupId } as const;
    store.show(next, encodingPickItems(next, { encoding: saveEncodingOf(tab) }).selectedIndex);
    return;
  }
  store.close();
  if (request.kind === 'eol') {
    if (id === 'LF' || id === 'CRLF') changeLineEnding(request.tabId, id);
    focusMountedEditor(request.tabId, request.groupId);
    return;
  }
  if (!isTextEncodingId(id)) return;
  if (request.kind === 'open') {
    request.open(id);
    return;
  }
  if (request.kind === 'save') {
    focusMountedEditor(request.tabId, request.groupId);
    void saveWithEncoding(request.tabId, id);
    return;
  }
  // 重新打开:先把编辑器里尚未上抛的输入写回 store,再按是否脏决定要不要确认
  flushEditorWriteBacks([request.tabId]);
  const tab = textTab(request.tabId);
  if (!tab) return;
  if (!tab.dirty) {
    // 编码没变且没有未保存的修改 → 不重读(VSCode isNewEncoding:与 preferredEncoding ?? contentEncoding 比,即含待写编码;
    // 有待写编码时选磁盘编码 = 换编码,重读并丢弃待写编码),焦点照样交回编辑器(VSCode ChangeEncodingAction 末尾无条件 focus)
    if (id === saveEncodingOf(tab)) return focusMountedEditor(tab.id, request.groupId);
    void runReopen(tab.id, id, request.groupId);
    return;
  }
  store.setConfirmReopen({ tabId: tab.id, groupId: request.groupId, encoding: id });
}

/**
 * 选择器取消(Esc / 点遮罩)。行尾选择器取消同样把焦点交给编辑器(VSCode ChangeEOLAction 无论选没选都 focus);由状态栏缩进项
 * 第一步进入的缩进宽度选择取消 → 同样交给编辑器(VSCode showIndentationPicker 选动作时已先 focus 编辑器,宽度选择关闭把焦点还给它);
 * 编码 / 缩进第一步取消 → 只关闭,焦点由选择器还给打开前的元素(VSCode ChangeEncodingAction 取消直接返回)。
 */
export function dismissEncodingPick(): void {
  const store = useEncodingPickerStore.getState();
  const request = store.request;
  store.close();
  if (request?.kind === 'eol' || (request?.kind === 'indent-size' && request.fromIndentPicker === true)) {
    focusMountedEditor(request.tabId, request.groupId);
  }
}

/** 「放弃更改并重新打开」确认后:按所选编码重读(未保存的修改丢弃);焦点交回 groupId 组(缺省活动组)里的编辑器。 */
export async function runReopen(tabId: string, encoding: TextEncodingId, groupId?: string): Promise<void> {
  const tab = textTab(tabId);
  if (!tab) return;
  focusMountedEditor(tab.id, groupId);
  const r = await reopenWithEncoding(tabId, encoding, editorFileDeps);
  if (r.ok) return;
  notify.error(fileFailureText(t('encoding_picker.reopen_failed'), editorTabTitle(tab.filePath), r), { code: r.code });
}

async function saveWithEncoding(tabId: string, encoding: TextEncodingId): Promise<void> {
  flushEditorWriteBacks([tabId]);
  const tab = textTab(tabId);
  if (!tab) return;
  // 无标题文件:只改编码,不弹另存为(VSCode untitled setEncoding(Encode) 同);之后另存为按该编码写
  if (isUntitledPath(tab.filePath)) {
    useEditorStore.getState().setEncoding(tabId, encoding);
    return;
  }
  const r = await saveFile(tabId, editorFileDeps, { encoding });
  if (r.ok) return;
  // 写失败(写保护 / 磁盘已被外部修改 / 目录被删 / 无权限 / IO …):照 VSCode setEncodingInternal(Encode)—— 先把所选编码记为 tab 的
  // 编码(待写)并置脏,再走与 ⌘S 相同的保存流程(覆盖确认;一般写入错误提示附「另存为… / 重试」,重试按所选编码写);覆盖、之后的
  // ⌘S / 自动保存 / 另存为都按所选编码写(此前只弹提示,之后 ⌘S 写回旧编码)。由所选编码决定的失败除外(不记待写,只提示):表示不了
  // 的字符(登记差异)、编码后超过写入上限(FS_FILE_TOO_LARGE,按编码后字节算,如 UTF-16 约翻倍;记下待写编码则之后每次保存都失败)。
  if (!failsForChosenEncoding(r.code)) {
    if (findEditorFileTabById(useEditorStore.getState().tabs, tabId)) {
      useEditorStore.getState().setPendingEncoding(tabId, encoding);
      if (await saveTabWithPrompts(tabId)) return;
    }
  }
  const name = editorTabTitle(tab.filePath);
  // 表示不了的字符(FS_UNENCODABLE)走下面的通用保存失败提示:失败结果带着所选编码,提示写出它(见 saveFailureReason)
  if (r.code === EDITOR_DISK_CHANGED) {
    notify.error(
      t('common.label_detail', {
        label: `${t('editor.save_failed')} ${name}`,
        detail: t('errors.EDITOR_DISK_CHANGED', { hotkey: saveHotkeyLabel() }),
      }),
      { code: r.code },
    );
    return;
  }
  notifySaveFailed(name, r, undefined, tab.filePath);
}

/**
 * 整篇换行改成 eol(先写回编辑器里尚未上抛的输入);内容不变则不动。
 * 显示着它的源码视图(活动组优先,同磁盘重载记入哪组的撤销栈 reloadUndoGroupOf)记入撤销栈、自成一步(VSCode pushEOL):
 * 由该视图切换行尾并写回全文(codemirror-line-ending)。没有这样的视图(Markdown 编辑模式等)/ 行尾本就是它(混合换行统一)→ 直接改内容。
 */
export function changeLineEnding(tabId: string, eol: LineEnding): void {
  flushEditorWriteBacks([tabId]);
  const tab = eolTab(tabId);
  if (!tab) return;
  const next = convertLineEndings(tab.content, eol);
  // 文档行尾是属性(VSCode setEOL):没有换行的文档同样改行尾(之后的换行按它)、变脏
  const fromEol = documentLineEnding(tab.content, tab.eol);
  if (next === tab.content && fromEol === eol) return;
  const store = useEditorStore.getState();
  const group = reloadUndoGroupOf(store, tab.id);
  const view = group === null ? undefined : liveEditorViewOf(tab.id, group);
  const from = fromEol === 'CRLF' ? '\r\n' : '\n';
  const to = eol === 'CRLF' ? '\r\n' : '\n';
  if (view && from !== to) {
    view.dispatch({ effects: lineEndingChange.of({ from, to }), annotations: isolateHistory.of('full') });
  }
  useEditorStore.getState().setLineEnding(tab.id, eol);
  if (findEditorFileTabById(useEditorStore.getState().tabs, tab.id)?.content === next) return;
  useEditorStore.getState().updateContent(tab.id, next);
}

export function encodingCommandSpecs(): CommandSpec[] {
  return [
    {
      id: CHANGE_ENCODING_COMMAND_ID,
      title: 'Change File Encoding',
      titleKey: 'commands.editor.change_encoding.title',
      fn: () => openChangeEncoding(),
    },
    {
      id: CHANGE_EOL_COMMAND_ID,
      title: 'Change End of Line Sequence',
      titleKey: 'commands.editor.change_eol.title',
      fn: () => openChangeEol(),
    },
  ];
}
