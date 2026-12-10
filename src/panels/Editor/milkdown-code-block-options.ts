// Markdown 编辑模式代码块(Crepe 每个代码块自建 CodeMirror)的光标样式 / 宽度 / 闪烁与缩进同代码编辑器(editor.cursor* /
// 文档缩进),鼠标多光标修饰键同代码编辑器(basicSetup 换成 withCodeBlockBasicSetup 的版本)。此前代码块是 CodeMirror 默认:
// 光标 1.2px、indentUnit 2 空格、tab 宽 4、⌘ 单击加光标 / ⌥ 拖动列选择。
// 选项扩展追加在 codeBlockConfig 的扩展列表末尾;设置变化时换掉这一项 —— Milkdown 代码块节点视图监听 codeBlockConfig,扩展列表变了
// 就 reconfigure 所有已挂载的代码块(其余扩展实例不变,文档 / 撤销历史保留),之后新建的代码块直接取新列表。
// 只改视图扩展,不影响 Markdown 序列化。BDD: src/__tests__/editor-cursor-options/、src/__tests__/editor-indentation/、
// src/__tests__/editor-mouse-multicursor/
// 另挂 codeBlockUndoSelection:焦点在代码块里时撤销 / 重做后光标回到被撤销的修改处(BDD: src/__tests__/editor-undo-stops/)。

import { useMemo } from 'react';
import type { Crepe } from '@milkdown/crepe';
import { codeBlockConfig } from '@milkdown/kit/component/code-block';
import { $prose } from '@milkdown/kit/utils';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { isHistoryTransaction } from '@milkdown/kit/prose/history';
import type { EditorView as PmView } from '@milkdown/kit/prose/view';
import { EditorView } from '@codemirror/view';
import { EditorState, type Extension } from '@codemirror/state';
import { indentUnit } from '@codemirror/language';
import { editorCursor, lineCursorWidthPx, useEditorCursorOptions, type EditorCursorOptions } from './codemirror-cursor';
import { clampTabSize, indentUnitText, useTabIndentation, type IndentOptions } from './editor-indentation';
import { withCodeBlockBasicSetup } from './codemirror-basic-setup';
import { useSettingValue } from '@/plugins/settings/values-store';
import { EDITOR_INSERT_SPACES, EDITOR_TAB_SIZE } from '@/plugins/settings/core-setting-specs';

export interface CodeBlockEditorOptions {
  readonly cursor: EditorCursorOptions;
  readonly indent: IndentOptions;
}

const cache = new Map<string, Extension>();

/** 选项 → 代码块扩展(同一组选项复用同一个实例:未变时不触发重配)。 */
function optionsExtension({ cursor, indent }: CodeBlockEditorOptions): Extension {
  const key = `${cursor.style}|${lineCursorWidthPx(cursor.style, cursor.width) ?? ''}|${cursor.blinking}|${indent.tabSize}|${indent.insertSpaces}`;
  let ext = cache.get(key);
  if (!ext) {
    ext = [editorCursor(cursor), indentUnit.of(indentUnitText(indent)), EditorState.tabSize.of(indent.tabSize)];
    cache.set(key, ext);
  }
  return ext;
}

/**
 * 焦点在代码块的 CodeMirror 里时,ProseMirror 撤销 / 重做(代码块里 ⌘Z、菜单「撤销」)后让光标回到被撤销的修改处(VSCode 撤销后
 * 光标回到修改前的位置):ProseMirror 只在自己获焦时把选区交给节点视图(setSelection),Crepe 代码块的 CodeMirror 只随同步来的
 * 文字平移光标。选区在这个代码块里 → 设 CodeMirror 选区;在别处(代码块外的修改、别的代码块)→ ProseMirror 获焦,由它把选区
 * 落到那里。只认撤销 / 重做命令的事务(带历史元数据且滚到选区;外部重载清空历史的事务不滚动)。
 */
const undoSelectionKey = new PluginKey<object>('continuoCodeBlockUndoSelection');

function followHistorySelection(view: PmView): void {
  const active = view.root.activeElement;
  const cmRoot = active?.closest<HTMLElement>('.cm-editor');
  const cm = cmRoot && view.dom.contains(cmRoot) ? EditorView.findFromDOM(cmRoot) : null;
  if (!cm || !cm.contentDOM.contains(active)) return;
  const { selection } = view.state;
  const { $from, $to } = selection;
  if ($from.sameParent($to) && $from.parent.type.spec.code && view.nodeDOM($from.before())?.contains(cm.dom)) {
    const start = $from.start();
    cm.dispatch({ selection: { anchor: selection.anchor - start, head: selection.head - start }, scrollIntoView: true, userEvent: 'select' });
    return;
  }
  view.focus();
}

export const codeBlockUndoSelection = $prose(
  () =>
    new Plugin<object>({
      key: undoSelectionKey,
      state: {
        init: () => ({}),
        apply: (tr, prev) => (isHistoryTransaction(tr) && tr.scrolledIntoView ? {} : prev),
      },
      view: () => ({
        update(view, prevState) {
          if (undoSelectionKey.getState(view.state) !== undoSelectionKey.getState(prevState)) followHistorySelection(view);
        },
      }),
    }),
);

/**
 * 挂到 Crepe(创建前调用;current 在配置阶段读取,取创建时的最新值)。返回就地更新函数:编辑器尚未创建 / 已拆除时不做事
 *(创建时取 current)。
 */
export function configureCodeBlockOptions(
  crepe: Crepe,
  current: () => CodeBlockEditorOptions,
): (next: CodeBlockEditorOptions) => void {
  crepe.editor.use(codeBlockUndoSelection);
  let applied: Extension | null = null;
  crepe.editor.config((ctx) => {
    applied = optionsExtension(current());
    const ext = applied;
    ctx.update(codeBlockConfig.key, (prev) => ({ ...prev, extensions: [...withCodeBlockBasicSetup(prev.extensions), ext] }));
  });
  return (next) => {
    const prevExt = applied;
    const ext = optionsExtension(next);
    if (prevExt === null || prevExt === ext) return;
    try {
      crepe.editor.action((ctx) =>
        ctx.update(codeBlockConfig.key, (prev) => ({ ...prev, extensions: prev.extensions.map((e) => (e === prevExt ? ext : e)) })),
      );
      applied = ext;
    } catch {
      /* 已拆除 */
    }
  };
}

/**
 * 当前的代码块选项:光标 = editor.cursor* 设置;缩进 = 该文档已确定的缩进(源码模式打开过 / 状态栏缩进命令改过,同源码模式),
 * 未确定时取 editor.tabSize / editor.insertSpaces 设置值(不按内容推断:编辑模式不确定文档缩进,状态栏缩进项同样不显示)。
 */
export function useCodeBlockEditorOptions(tabId: string): CodeBlockEditorOptions {
  const cursor = useEditorCursorOptions();
  const documentIndent = useTabIndentation(tabId);
  const tabSizeSetting = useSettingValue(EDITOR_TAB_SIZE.id, EDITOR_TAB_SIZE.default);
  const insertSpacesSetting = useSettingValue(EDITOR_INSERT_SPACES.id, EDITOR_INSERT_SPACES.default);
  const tabSize = documentIndent?.tabSize ?? clampTabSize(tabSizeSetting, EDITOR_TAB_SIZE.default);
  const insertSpaces = documentIndent?.insertSpaces ?? insertSpacesSetting;
  return useMemo(() => ({ cursor, indent: { tabSize, insertSpaces } }), [cursor, tabSize, insertSpaces]);
}
