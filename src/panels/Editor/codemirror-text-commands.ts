// 文本编辑命令(editor-text-commands 的命令 id)→ CodeMirror 命令。引擎 chunk:CodeEditor 创建视图时调用 codeEditorTextCommands(),
// 登记实现并给 .cm-editor 打上 CodeEditor 标记(editorTextFocus 据此认出代码编辑器,Milkdown 代码块里的 CodeMirror 没有)。
// ROUTED_KEYMAP_COMMANDS 是 basicSetup 键表里改由注册表分发的 CodeMirror 命令(codemirror-basic-setup 去掉它们的键)。
// BDD: src/__tests__/editor-text-commands/

import { EditorView, type Command } from '@codemirror/view';
import { EditorSelection, StateEffect, type EditorState, type Extension } from '@codemirror/state';
import {
  addCursorAbove,
  addCursorBelow,
  copyLineDown,
  copyLineUp,
  cursorMatchingBracket,
  deleteLine,
  indentLess,
  indentMore,
  insertBlankLine,
  moveLineDown,
  moveLineUp,
  redoSelection,
  selectLine,
  selectParentSyntax,
  toggleBlockComment,
  toggleComment,
  undoSelection,
} from '@codemirror/commands';
import {
  codeFolding,
  foldable,
  foldAll,
  foldCode,
  foldEffect,
  foldedRanges,
  foldState,
  forceParsing,
  language,
  unfoldAll,
  unfoldCode,
} from '@codemirror/language';
import {
  findNext,
  findPrevious,
  openSearchPanel,
  selectNextOccurrence,
  selectSelectionMatches,
} from '@codemirror/search';
import { findNextMatch, findPreviousMatch, openFindPanel, openReplacePanel } from './codemirror-find';
import { addSelectionToNextFindMatch, selectHighlights } from './codemirror-occurrence-commands';
import { MERGE_CONFLICT_RUNNERS } from './codemirror-merge-conflict';
import { MARKDOWN_SOURCE_ATTR, TEXT_EDITOR_ATTR } from '@/lib/editor-text-focus';
import { registerTextCommandRunner } from './editor-text-commands';
import { expandEmmetAbbreviation } from './codemirror-emmet';
import {
  expandSelection,
  formatDocument,
  languageCommandsExtension,
  nextDiagnosticCommand,
  nextProblem,
  quickFix,
  renameSymbol,
  revealDefinition,
  shrinkSelection,
  startCompletionCommand,
} from './codemirror-language-commands';

/** 在每个光标所在行的上方插入一行(沿用该行缩进),光标落到新行(VSCode insertLineBefore;CodeMirror 无对应命令)。 */
export const insertLineBefore: Command = (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  view.dispatch(
    state.update(
      state.changeByRange((range) => {
        const line = state.doc.lineAt(range.head);
        const indent = /^[ \t]*/.exec(line.text)![0];
        return {
          changes: { from: line.from, insert: indent + state.lineBreak },
          range: EditorSelection.cursor(line.from + indent.length),
        };
      }),
      { scrollIntoView: true, userEvent: 'input' },
    ),
  );
  return true;
};

/**
 * 选中行(VSCode expandLineSelection):每个选区扩到「起始行行首 → 结束行的下一行行首」(末行到文档末尾)。已是整行选区时
 * 结束位置在下一行行首 → 再按一次多选一行(CodeMirror 的 selectLine 不会向下扩展)。
 */
export const expandLineSelection: Command = ({ state, dispatch }) => {
  const { doc } = state;
  const ranges = state.selection.ranges.map((r) =>
    EditorSelection.range(doc.lineAt(r.from).from, Math.min(doc.lineAt(r.to).to + 1, doc.length)),
  );
  dispatch(state.update({ selection: EditorSelection.create(ranges, state.selection.mainIndex), userEvent: 'select' }));
  return true;
};

/**
 * 包住 pos 的最内层可折叠区域(VSCode editor.fold 的目标):从 pos 所在行往上逐行找可折叠区域,第一个延伸到该行的即最内层
 *(区域按行嵌套)。区域含首行(折叠起点在首行行尾)与末行(`}` 所在行);已折叠的跳过,取外一层(VSCode 同:折叠未折叠的最内层)。
 */
export function enclosingFoldRange(state: EditorState, pos: number): { from: number; to: number } | null {
  const folded = foldedRanges(state);
  const at = state.doc.lineAt(pos);
  for (let line = at; ; line = state.doc.lineAt(line.from - 1)) {
    const range = foldable(state, line.from, line.to);
    if (range && range.to >= at.from) {
      let isFolded = false;
      folded.between(range.from, range.from, (from, to) => {
        if (from === range.from && to === range.to) isFolded = true;
      });
      if (!isFolded) return range;
    }
    if (line.from === 0) return null;
  }
}

/**
 * 折叠(VSCode editor.fold):每个光标各折叠包住它的最内层区域(CodeMirror 的 foldCode 只认从光标所在行开始的区域,且只折一个)。
 * 光标落在被折叠的内容里 → 移到折叠起点(首行行尾),不藏在占位符后面。
 */
export const foldEnclosing: Command = (view) => {
  const { state } = view;
  const ranges: { from: number; to: number }[] = [];
  for (const { head } of state.selection.ranges) {
    const range = enclosingFoldRange(state, head);
    if (range && !ranges.some((r) => r.from === range.from && r.to === range.to)) ranges.push(range);
  }
  if (ranges.length === 0) return false;
  const inside = (pos: number) => ranges.find((r) => r.from < pos && pos < r.to);
  const selection = EditorSelection.create(
    state.selection.ranges.map((r) => {
      const hidden = inside(r.head);
      return hidden ? EditorSelection.cursor(hidden.from) : r;
    }),
    state.selection.mainIndex,
  );
  const first = ranges[0]!;
  const effects: StateEffect<unknown>[] = ranges.map((r) => foldEffect.of(r));
  effects.push(
    EditorView.announce.of(
      `${state.phrase('Folded lines')} ${state.doc.lineAt(first.from).number} ${state.phrase('to')} ${state.doc.lineAt(first.to).number}.`,
    ),
  );
  if (!state.field(foldState, false)) effects.push(StateEffect.appendConfig.of(codeFolding()));
  view.dispatch({ effects, selection });
  return true;
};

/**
 * 文档里所有可折叠区域(按行序;每行至多一个,同折叠栏的 foldable;已折叠区域里的行照样遍历 —— 按文档行走,不按视图行块)。
 */
export function allFoldableRanges(state: EditorState): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  const { doc } = state;
  for (let pos = 0; pos <= doc.length; ) {
    const line = doc.lineAt(pos);
    const range = foldable(state, line.from, line.to);
    if (range) out.push(range);
    pos = line.to + 1;
  }
  return out;
}

/** 解析整篇语法树的时间预算(大文档后台解析只到视口之后一段;全部折叠要整篇的区域)。 */
const FOLD_ALL_PARSE_BUDGET_MS = 200;

/**
 * 全部折叠(VSCode editor.foldAll = setCollapseStateLevelsDown(model, true):所有层级的区域都折叠 —— 展开外层后内层仍是折着的)。
 * CodeMirror 的 foldAll 只折最外层。已折叠的区域不重复加;被折叠内容里的光标移到包住它的最外层折叠起点(首行行尾)。
 */
export const foldAllLevels: Command = (view) => {
  forceParsing(view, view.state.doc.length, FOLD_ALL_PARSE_BUDGET_MS);
  const { state } = view;
  const existing: { from: number; to: number }[] = [];
  foldedRanges(state).between(0, state.doc.length, (from, to) => void existing.push({ from, to }));
  const foldedFrom = new Set(existing.map((r) => r.from));
  const ranges = allFoldableRanges(state).filter((r) => !foldedFrom.has(r.from));
  if (ranges.length === 0) return false;
  // 从文档末尾往前加:foldState 每个 effect 各做一次 RangeSet.update,按起点升序加时每次都重建其后的分块(1 万行 3400 个区域
  // 约 90ms),倒序约 16ms
  const effects: StateEffect<unknown>[] = ranges.map((r) => foldEffect.of(r)).reverse();
  if (!state.field(foldState, false)) effects.push(StateEffect.appendConfig.of(codeFolding()));
  const all = [...existing, ...ranges];
  let moved = false;
  const selection = EditorSelection.create(
    state.selection.ranges.map((r) => {
      let outer: { from: number; to: number } | undefined;
      for (const f of all) if (f.from < r.head && r.head < f.to && (!outer || f.from < outer.from)) outer = f;
      if (!outer) return r;
      moved = true;
      return EditorSelection.cursor(outer.from);
    }),
    state.selection.mainIndex,
  );
  view.dispatch(moved ? { effects, selection, scrollIntoView: true } : { effects });
  return true;
};

const RUNNERS: Readonly<Record<string, Command>> = {
  'editor.action.commentLine': toggleComment,
  'editor.action.blockComment': toggleBlockComment,
  'editor.action.moveLinesUpAction': moveLineUp,
  'editor.action.moveLinesDownAction': moveLineDown,
  'editor.action.copyLinesUpAction': copyLineUp,
  'editor.action.copyLinesDownAction': copyLineDown,
  'editor.action.deleteLines': deleteLine,
  'editor.action.insertLineAfter': insertBlankLine,
  'editor.action.insertLineBefore': insertLineBefore,
  'editor.action.indentLines': indentMore,
  'editor.action.outdentLines': indentLess,
  // ⌘D / ⇧⌘L:大文档分片搜索、不卡主线程(小文档与 CodeMirror 原命令相同),见 codemirror-occurrence-commands
  'editor.action.addSelectionToNextFindMatch': addSelectionToNextFindMatch,
  'editor.action.selectHighlights': selectHighlights,
  // 更改所有匹配项(⌘F2):VSCode CompatChangeAll 与 selectHighlights 同一实现(multiCursorController.selectAll)
  'editor.action.changeAll': selectHighlights,
  'editor.action.insertCursorAbove': addCursorAbove,
  'editor.action.insertCursorBelow': addCursorBelow,
  expandLineSelection,
  'editor.fold': foldEnclosing,
  'editor.unfold': unfoldCode,
  'editor.foldAll': foldAllLevels,
  // 全部展开:CodeMirror 的 unfoldAll 去掉所有折叠(各层级;VSCode setCollapseStateLevelsDown(model, false) 同)
  'editor.unfoldAll': unfoldAll,
  'editor.action.jumpToBracket': cursorMatchingBracket,
  cursorUndo: undoSelection,
  // VSCode cursorRedo 无默认键:CodeMirror 的 ⇧⌘U(mac)/ Alt+U 让出(⇧⌘U 归「显示输出」)
  cursorRedo: redoSelection,
  // 语言功能 / 建议 / 扩展·收缩选区(BDD: src/__tests__/editor-language-commands/)
  'editor.action.formatDocument': formatDocument,
  'editor.action.rename': renameSymbol,
  'editor.action.revealDefinition': revealDefinition,
  'editor.action.quickFix': quickFix,
  'editor.action.marker.nextInFiles': nextProblem,
  'editor.action.triggerSuggest': startCompletionCommand,
  'editor.action.smartSelect.expand': expandSelection,
  'editor.action.smartSelect.shrink': shrinkSelection,
  // Emmet: 展开缩写(BDD: src/__tests__/editor-emmet/)
  'editor.emmet.action.expandAbbreviation': expandEmmetAbbreviation,
  // 查找 / 替换 / 查找下一个·上一个(when: editorFocus,查找面板里同样生效;BDD: src/__tests__/editor-find-keybindings/)
  'actions.find': openFindPanel,
  'editor.action.startFindReplaceAction': openReplacePanel,
  'editor.action.nextMatchFindAction': findNextMatch,
  'editor.action.previousMatchFindAction': findPreviousMatch,
  // 合并冲突接受 / 跳转(BDD: src/__tests__/editor-merge-conflict/)
  ...MERGE_CONFLICT_RUNNERS,
};

/**
 * basicSetup 键表里改由注册表分发的命令(其键从键表去掉):selectNextOccurrence / selectSelectionMatches 由分片的
 * addSelectionToNextFindMatch / selectHighlights 取代,selectLine / foldCode / foldAll(⌃⌥[)由
 * expandLineSelection / foldEnclosing / foldAllLevels 取代,openSearchPanel(⌘F)由 openFindPanel 取代,findNext / findPrevious(⌘G / F3)由
 * findNextMatch / findPreviousMatch 取代,selectParentSyntax(⌘I)由扩展选区(⌃⇧⌘→)取代 —— ⌘I 归触发建议(VSCode),
 * nextDiagnostic(F8)由 nextProblem(无诊断时提示)取代。
 */
export const ROUTED_KEYMAP_COMMANDS: ReadonlySet<Command> = new Set([
  ...Object.values(RUNNERS),
  selectNextOccurrence,
  selectSelectionMatches,
  selectLine,
  foldCode,
  foldAll,
  openSearchPanel,
  findNext,
  findPrevious,
  selectParentSyntax,
  nextDiagnosticCommand,
]);

function runTextCommand(id: string, view: EditorView): void {
  if (Object.hasOwn(RUNNERS, id)) RUNNERS[id]!(view);
}

const textEditorMarker = EditorView.editorAttributes.of({ [TEXT_EDITOR_ATTR]: '' });

/** 语言为 Markdown(源码模式;frontmatter 包装语言 yaml-frontmatter 只用于 Markdown)→ 另打 Markdown 标记(markdownEditorFocus)。 */
const MARKDOWN_LANGUAGE_NAMES: ReadonlySet<string> = new Set(['markdown', 'yaml-frontmatter']);
const markdownSourceMarker = EditorView.editorAttributes.of((view) =>
  MARKDOWN_LANGUAGE_NAMES.has(view.state.facet(language)?.name ?? '') ? { [MARKDOWN_SOURCE_ATTR]: '' } : null,
);

/** CodeEditor 的扩展:登记命令实现 + CodeEditor 标记(Markdown 另带标记)+ 收缩选区用的历史。 */
export function codeEditorTextCommands(): Extension {
  registerTextCommandRunner(runTextCommand);
  return [textEditorMarker, markdownSourceMarker, languageCommandsExtension];
}
