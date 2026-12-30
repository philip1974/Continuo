// 缩进命令与状态栏缩进项(VSCode editor.action.indentUsingSpaces / indentUsingTabs / detectIndentation / indentationToSpaces /
// indentationToTabs,editorStatus showIndentationPicker)。作用于触发窗口编辑器组的活动文本 tab(状态栏点击 = 该 tab)。
// - 使用空格 / Tab 缩进:再选宽度 1..8,对当前文档生效(会话内按文档记住,不写设置;VSCode model.updateOptions 同)。
// - 从内容中检测缩进方式:按当前内容重新推断(设置关了检测也推断)。
// - 转换缩进:整篇行首缩进按当前宽度转换,一次撤销撤回;之后文档改用空格 / tab。
// BDD: src/__tests__/editor-indentation/

import type { ChangeDesc } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { liveEditorViewOf, reloadUndoGroupOf, showsMarkdownPreview, useEditorStore } from '@/stores/editor.store';
import { activeGroupTab, showsImagePreviewInCommandGroup } from '@/panels/Editor/editor-commands';
import { findEditorFileTabById } from '@/panels/Editor/editor-tab-lookup';
import { focusMountedEditor } from '@/panels/Editor/editor-focus-registry';
import { visibleCommandEditorGroupId } from '@/panels/Editor/editor-groups-actions';
import { flushEditorWriteBacks } from '@/panels/Editor/editor-writeback-registry';
import {
  convertIndentationText,
  creationIndentOptions,
  detectIndentationFromContent,
  ensureTabIndentation,
  indentationConversionChanges,
  mapThroughIndentReplacements,
  setTabIndentation,
  type IndentOptions,
} from '@/panels/Editor/editor-indentation';
import { isSearchEditorTabPath } from '@/panels/SearchEditor/search-editor-serialization';
import { encodingPickItems } from './encoding-picks';
import { showEncodingPicker as show, useEncodingPickerStore, type EncodingPickRequest } from './store';

export const INDENT_USING_SPACES_COMMAND_ID = 'editor.action.indentUsingSpaces';
export const INDENT_USING_TABS_COMMAND_ID = 'editor.action.indentUsingTabs';
export const DETECT_INDENTATION_COMMAND_ID = 'editor.action.detectIndentation';
export const INDENTATION_TO_SPACES_COMMAND_ID = 'editor.action.indentationToSpaces';
export const INDENTATION_TO_TABS_COMMAND_ID = 'editor.action.indentationToTabs';

/**
 * 作用的文本 tab:图片预览、Markdown 预览(只读,不是文本编辑器;VSCode 缩进命令只作用于文本编辑器)不算;搜索编辑器
 *(结果区只读,tab 内容含 `# Query` 头部)也不算。
 */
function textTab(tabId: string | undefined) {
  const tab =
    tabId === undefined ? activeGroupTab() : findEditorFileTabById(useEditorStore.getState().tabs, tabId);
  return tab && !showsImagePreviewInCommandGroup(tab) && !showsMarkdownPreview(tab) && !isSearchEditorTabPath(tab.filePath)
    ? tab
    : null;
}

/**
 * 选择器选定后交回焦点的编辑器组(见 PickTarget):给了组用它(状态栏 = 它所显示的组);命令(tabId 缺省)= 触发窗口的编辑器组
 *(activeGroupTab 取 tab 的同一组);给了 tabId 没给组 → undefined(聚焦时的活动组)。
 */
export function pickTargetGroup(tabId: string | undefined, groupId: string | undefined): string | undefined {
  return groupId ?? (tabId === undefined ? visibleCommandEditorGroupId() : undefined);
}

function indentationOf(tab: { readonly id: string; readonly filePath: string; readonly content: string }): IndentOptions {
  return ensureTabIndentation(tab.id, tab.filePath, tab.content);
}

/** 状态栏缩进项:动作列表(groupId = 状态栏所显示的组)。 */
export function openIndentationPicker(tabId?: string, groupId?: string): void {
  const tab = textTab(tabId);
  if (!tab) return;
  show({ kind: 'indent', tabId: tab.id, groupId: pickTargetGroup(tabId, groupId) });
}

/** 使用空格 / Tab 缩进:选宽度(初始选中当前宽度)。fromIndentPicker = 由状态栏缩进项第一步进入(取消时焦点回编辑器)。 */
export function openIndentSizePicker(insertSpaces: boolean, tabId?: string, groupId?: string, fromIndentPicker?: boolean): void {
  const tab = textTab(tabId);
  if (!tab) return;
  const request = {
    kind: 'indent-size',
    tabId: tab.id,
    groupId: pickTargetGroup(tabId, groupId),
    insertSpaces,
    ...(fromIndentPicker === true && { fromIndentPicker }),
  } as const;
  const current = indentationOf(tab);
  show(
    request,
    encodingPickItems(request, { indent: current, configuredTabSize: creationIndentOptions(tab.filePath).tabSize }).selectedIndex,
  );
}

export function detectIndentation(tabId?: string): void {
  const target = textTab(tabId);
  if (!target) return;
  flushEditorWriteBacks([target.id]);
  const tab = textTab(target.id);
  if (!tab) return;
  setTabIndentation(tab.id, detectIndentationFromContent(tab.filePath, tab.content));
}

/**
 * 将缩进转换为空格 / 制表符(按当前宽度)。编辑器视图挂着 → 一次事务(撤销一步撤回,userEvent 不与前后输入合并);
 * 没有视图(如 Markdown 编辑模式)→ 改 store 内容。之后文档改用空格 / tab,宽度不变。
 */
export function convertIndentation(toSpaces: boolean, tabId?: string): void {
  const target = textTab(tabId);
  if (!target) return;
  flushEditorWriteBacks([target.id]);
  const tab = textTab(target.id);
  if (!tab) return;
  const { tabSize } = indentationOf(tab);
  // 记进发起组(活动组优先)的视图的撤销栈,同更改行尾(reloadUndoGroupOf);viewRefs 只指向最近登记的那组
  const group = reloadUndoGroupOf(useEditorStore.getState(), tab.id);
  const view = group === null ? undefined : liveEditorViewOf(tab.id, group);
  if (view) {
    const changes = indentationConversionChanges(docLines(view), tabSize, toSpaces);
    if (changes.length > 0) {
      // 光标 / 选区端点落在被替换的缩进中间:不拉回行首(VSCode IndentationToSpaces / ToTabs 的 trackSelection,同 ⌘] / ⌘[)
      const changeSet = view.state.changes(changes);
      // 只借 ChangeDesc 的 mapPos 形状映射选区(本模块在主 bundle,不引入 CodeMirror 运行时)
      const mapping = { mapPos: (pos: number, assoc: -1 | 1 = -1) => mapThroughIndentReplacements(changes, changeSet, pos, assoc) };
      const selection = view.state.selection.map(mapping as unknown as ChangeDesc);
      view.dispatch({ changes: changeSet, selection, userEvent: 'input.indent', scrollIntoView: false });
    }
  } else {
    const next = convertIndentationText(tab.content, tabSize, toSpaces);
    if (next !== tab.content) useEditorStore.getState().updateContent(tab.id, next);
  }
  setTabIndentation(tab.id, { tabSize, insertSpaces: toSpaces });
}

function* docLines(view: EditorView): Generator<{ from: number; text: string }> {
  const doc = view.state.doc;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    yield { from: line.from, text: line.text };
  }
}

/** 缩进选择器里确定了一项;应用后把焦点交回编辑器(VSCode showIndentationPicker 每项 run 先 activeTextEditorControl.focus())。 */
export function acceptIndentationPick(
  request: Extract<EncodingPickRequest, { readonly kind: 'indent' | 'indent-size' }>,
  id: string,
): void {
  const store = useEncodingPickerStore.getState();
  if (request.kind === 'indent-size') {
    store.close();
    const size = Number(id);
    if (!Number.isInteger(size) || size < 1 || size > 8) return;
    if (!textTab(request.tabId)) return;
    setTabIndentation(request.tabId, { tabSize: size, insertSpaces: request.insertSpaces });
    focusMountedEditor(request.tabId, request.groupId);
    return;
  }
  switch (id) {
    case INDENT_USING_SPACES_COMMAND_ID:
      return openIndentSizePicker(true, request.tabId, request.groupId, true);
    case INDENT_USING_TABS_COMMAND_ID:
      return openIndentSizePicker(false, request.tabId, request.groupId, true);
    case DETECT_INDENTATION_COMMAND_ID:
      store.close();
      detectIndentation(request.tabId);
      return focusMountedEditor(request.tabId, request.groupId);
    case INDENTATION_TO_SPACES_COMMAND_ID:
      store.close();
      convertIndentation(true, request.tabId);
      return focusMountedEditor(request.tabId, request.groupId);
    case INDENTATION_TO_TABS_COMMAND_ID:
      store.close();
      convertIndentation(false, request.tabId);
      return focusMountedEditor(request.tabId, request.groupId);
  }
}

export function indentationCommandSpecs(): CommandSpec[] {
  return [
    {
      id: INDENT_USING_SPACES_COMMAND_ID,
      title: 'Indent Using Spaces',
      titleKey: 'commands.editor.indent_using_spaces.title',
      fn: () => openIndentSizePicker(true),
    },
    {
      id: INDENT_USING_TABS_COMMAND_ID,
      title: 'Indent Using Tabs',
      titleKey: 'commands.editor.indent_using_tabs.title',
      fn: () => openIndentSizePicker(false),
    },
    {
      id: DETECT_INDENTATION_COMMAND_ID,
      title: 'Detect Indentation from Content',
      titleKey: 'commands.editor.detect_indentation.title',
      fn: () => detectIndentation(),
    },
    {
      id: INDENTATION_TO_SPACES_COMMAND_ID,
      title: 'Convert Indentation to Spaces',
      titleKey: 'commands.editor.indentation_to_spaces.title',
      fn: () => convertIndentation(true),
    },
    {
      id: INDENTATION_TO_TABS_COMMAND_ID,
      title: 'Convert Indentation to Tabs',
      titleKey: 'commands.editor.indentation_to_tabs.title',
      fn: () => convertIndentation(false),
    },
  ];
}
