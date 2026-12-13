// Markdown 编辑模式代码块(Crepe 每个代码块自建 CodeMirror)的光标样式 / 宽度 / 闪烁与缩进同代码编辑器(editor.cursor* /
// 文档缩进),鼠标多光标修饰键同代码编辑器(basicSetup 换成 withCodeBlockBasicSetup 的版本)。此前代码块是 CodeMirror 默认:
// 光标 1.2px、indentUnit 2 空格、tab 宽 4、⌘ 单击加光标 / ⌥ 拖动列选择。
// 选项扩展追加在 codeBlockConfig 的扩展列表末尾;设置变化时换掉这一项 —— Milkdown 代码块节点视图监听 codeBlockConfig,扩展列表变了
// 就 reconfigure 所有已挂载的代码块(其余扩展实例不变,文档 / 撤销历史保留),之后新建的代码块直接取新列表。
// 只改视图扩展,不影响 Markdown 序列化。BDD: src/__tests__/editor-cursor-options/、src/__tests__/editor-indentation/、
// src/__tests__/editor-mouse-multicursor/
// 另挂 codeBlockUndoSelection:焦点在代码块里时撤销 / 重做后光标回到被撤销的修改处;codeBlockForwarding:CodeMirror 无焦点时的
// 修改(查找框替换)也写进文档、一次组字一个撤销步骤(BDD: src/__tests__/editor-undo-stops/)。

import { useMemo } from 'react';
import type { Crepe } from '@milkdown/crepe';
import { codeBlockConfig } from '@milkdown/kit/component/code-block';
import { $prose } from '@milkdown/kit/utils';
import { Plugin, PluginKey, TextSelection, type EditorState as PmState } from '@milkdown/kit/prose/state';
import { isHistoryTransaction } from '@milkdown/kit/prose/history';
import type { EditorView as PmView } from '@milkdown/kit/prose/view';
import { EditorView, type ViewUpdate } from '@codemirror/view';
import { EditorState, Prec, Transaction, type Extension } from '@codemirror/state';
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
const undoSelectionKey = new PluginKey<{ fromCodeBlock: boolean }>('continuoCodeBlockUndoSelection');

/** 挂了本插件的 ProseMirror 视图(插件状态 / 代码块 CodeMirror 由此找到所属视图)。 */
const pmViews = new Set<PmView>();

/** 焦点所在的、属于这个 ProseMirror 视图的代码块 CodeMirror。 */
function focusedCodeMirror(view: PmView): EditorView | null {
  const active = view.root.activeElement;
  const cmRoot = active?.closest<HTMLElement>('.cm-editor');
  const cm = cmRoot && view.dom.contains(cmRoot) ? EditorView.findFromDOM(cmRoot) : null;
  return cm && cm.contentDOM.contains(active) ? cm : null;
}

/** 事务应用前(视图仍是旧状态)焦点是否在这个视图的代码块里。 */
function codeBlockFocusedIn(state: PmState): boolean {
  for (const view of pmViews) if (view.state === state) return focusedCodeMirror(view) !== null;
  return false;
}

/**
 * fromCodeBlock:撤销 / 重做前焦点在代码块里。撤销 / 重做把那个代码块整个删掉(代码块变回段落、撤销掉 ``` 生成的代码块)时,
 * CodeMirror 随节点视图销毁、焦点掉到 body,之后打字丢失 —— 同样交给 ProseMirror 获焦落到恢复的选区。
 */
function followHistorySelection(view: PmView, fromCodeBlock: boolean): void {
  const cm = focusedCodeMirror(view);
  if (!cm) {
    if (fromCodeBlock) view.focus();
    return;
  }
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
    new Plugin<{ fromCodeBlock: boolean }>({
      key: undoSelectionKey,
      state: {
        init: () => ({ fromCodeBlock: false }),
        apply: (tr, prev, oldState) =>
          isHistoryTransaction(tr) && tr.scrolledIntoView ? { fromCodeBlock: codeBlockFocusedIn(oldState) } : prev,
      },
      // 代码块组字转发来的修改带上同一 composition 元数据(见 codeBlockForwarding)。filterTransaction 在应用前调用,同一事务对象
      // 随后交给 prosemirror-history:同一 composition 的修改并入同一撤销步骤(同 ProseMirror 正文组字)。
      filterTransaction(tr) {
        if (forwardingComposition !== null && tr.docChanged && tr.getMeta('composition') === undefined) {
          tr.setMeta('composition', forwardingComposition);
        }
        return true;
      },
      view: (view) => {
        pmViews.add(view);
        return {
          update(view, prevState) {
            const state = undoSelectionKey.getState(view.state);
            if (state && state !== undoSelectionKey.getState(prevState)) followHistorySelection(view, state.fromCodeBlock);
          },
          destroy() {
            pmViews.delete(view);
          },
        };
      },
    }),
);

/** 正在由 Crepe 转发给 ProseMirror 的代码块组字修改所属的组字(null = 不是组字)。 */
let forwardingComposition: string | null = null;
let compositionSeq = 0;
const cmComposition = new WeakMap<EditorView, string>();

/** 代码块 CodeMirror 在 ProseMirror 文档里的内容起点。 */
function codeBlockStart(pm: PmView, cm: EditorView): number | null {
  let start: number | null = null;
  pm.state.doc.descendants((node, pos) => {
    if (start !== null) return false;
    if (node.type.spec.code && node.isTextblock && pm.nodeDOM(pos)?.contains(cm.dom)) start = pos + 1;
    return !node.isTextblock;
  });
  return start;
}

/**
 * 代码块 CodeMirror → ProseMirror 的补充转发:
 * - Crepe 的 forwardUpdate 只在 CodeMirror 获焦时转发修改。焦点在查找框 / 按钮时「替换 / 全部替换」(及其它带 userEvent 的程序化
 *   修改)只改了 CodeMirror 显示,不进文档也不能撤销。CodeMirror 无焦点时由这里按 forwardUpdate 的方式转发;从 ProseMirror 同步来的
 *   修改(Crepe 节点视图 update / setSelection)不带 userEvent,不转发。
 * - 组字:同一次组字(input.type.compose,.start 开始新的一次)期间 Crepe 转发的事务由 filterTransaction 标上同一 composition,
 *   一次组字只占一个撤销步骤(VSCode 同);此前拼音中间状态按 500ms 分组逐步露出。前一个监听器先于 Crepe 的转发记下,
 *   最低优先级的监听器在其后清除。
 */
// Ported from Milkdown/milkdown(@milkdown/components 7.23.1 code-block CodeMirrorBlock.forwardUpdate,MIT)。
const codeBlockForwarding: Extension = [
  Prec.highest(
    EditorView.updateListener.of((update) => {
      if (update.docChanged && !update.view.hasFocus) {
        if (update.transactions.some((tr) => tr.annotation(Transaction.userEvent) !== undefined)) forwardUnfocused(update);
        return;
      }
      if (!update.transactions.some((tr) => tr.isUserEvent('input.type.compose'))) return;
      if (update.transactions.some((tr) => tr.isUserEvent('input.type.compose.start')) || !cmComposition.has(update.view)) {
        cmComposition.set(update.view, `continuo-code-block-${++compositionSeq}`);
      }
      forwardingComposition = cmComposition.get(update.view) ?? null;
    }),
  ),
  Prec.lowest(
    EditorView.updateListener.of(() => {
      forwardingComposition = null;
    }),
  ),
];

/** 代码块 CodeMirror 所属的 ProseMirror 视图与它在文档里的内容起点(找不到 → null)。 */
export function codeBlockHost(cm: EditorView): { readonly pm: PmView; readonly start: number } | null {
  let pm: PmView | undefined;
  for (const view of pmViews) if (view.dom.contains(cm.dom)) pm = view;
  const start = pm ? codeBlockStart(pm, cm) : null;
  return pm && start !== null ? { pm, start } : null;
}

function forwardUnfocused(update: ViewUpdate): void {
  const cm = update.view;
  const host = codeBlockHost(cm);
  if (!host || !host.pm.editable) return;
  const { pm, start } = host;
  const tr = pm.state.tr;
  let offset = start;
  update.changes.iterChanges((fromA, toA, fromB, toB, text) => {
    if (text.length) tr.replaceWith(offset + fromA, offset + toA, pm.state.schema.text(text.toString()));
    else tr.delete(offset + fromA, offset + toA);
    offset += toB - fromB - (toA - fromA);
  });
  const { main } = update.state.selection;
  tr.setSelection(TextSelection.create(tr.doc, start + main.from, start + main.to));
  pm.dispatch(tr);
}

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
    ctx.update(codeBlockConfig.key, (prev) => ({
      ...prev,
      extensions: [...withCodeBlockBasicSetup(prev.extensions), codeBlockForwarding, ext],
    }));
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
