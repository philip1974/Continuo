// 与选区相同的文本 / 光标处单词的其它出现处高亮(VSCode editor.selectionHighlight 的 SelectionHighlighter、
// editor.occurrencesHighlight 无语言服务时 wordHighlighter 的 TextualDocumentHighlightProvider):两者都经 model.findMatches,
// 按原文匹配、不做 Unicode 规范化(选中 `e` 不高亮 `é`,光标在 `cafe` 不高亮 `café`)。CodeMirror 的 highlightSelectionMatches
// 用 SearchCursor(总按 NFKD 比较)找候选,这里换成同一查找语义的 literalCursor(区分大小写,见 literal-search),其余行为与参数
// 照旧:有选区时高亮相同文本(1–200 字、不限整词),highlightWordAroundCursor 时无选区高亮光标处单词(按单词边界,含光标处那一个,
// cm-selectionMatch-main),多选区不高亮,只扫可见范围,超过 100 处不高亮;样式类名 cm-selectionMatch / cm-selectionMatch-main 不变。
// Ported from codemirror/search src/selection-match.ts(matchHighlighter、insideWordBoundaries、defaultTheme),
// MIT License,© Marijn Haverbeke and others(见 LICENSE-3RD-PARTY.md)。
// 查找控件显示同一批匹配时不画选区高亮:Ported from microsoft/vscode src/vs/editor/contrib/multicursor/browser/multicursor.ts
//(SelectionHighlighter._createState),MIT License,© Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
// BDD: src/__tests__/editor-occurrences-highlight/

import { CharCategory, Facet, Prec, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from '@codemirror/view';
import { getSearchQuery, highlightSelectionMatches, searchPanelOpen } from '@codemirror/search';
import { literalCursor } from './literal-search';

/** CodeMirror highlightSelectionMatches 的默认参数(minSelectionLength 1、maxMatches 100;选区上限 200 字)。 */
const MIN_SELECTION_LENGTH = 1;
const MAX_SELECTION_LENGTH = 200;
const MAX_MATCHES = 100;

/** 是否高亮光标处单词(配置按「或」合并,同 CodeMirror highlightConfig)。 */
const wordAroundCursor = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) });

const matchDeco = Decoration.mark({ class: 'cm-selectionMatch' });
const mainMatchDeco = Decoration.mark({ class: 'cm-selectionMatch cm-selectionMatch-main' });

type Categorizer = (char: string) => CharCategory;

/** 给定位置外侧紧邻的字符都不是单词字符。 */
function insideWordBoundaries(check: Categorizer, state: EditorState, from: number, to: number): boolean {
  return (
    (from === 0 || check(state.sliceDoc(from - 1, from)) !== CharCategory.Word) &&
    (to === state.doc.length || check(state.sliceDoc(to, to + 1)) !== CharCategory.Word)
  );
}

/**
 * 查找面板开着且显示的就是这些出现处:查找词与选区文本相同(按查找的大小写选项比较)、非正则(VSCode
 * SelectionHighlighter._createState 的「Return early if the find widget shows the exact same matches」;它的「大小写 / 全词选项
 * 一致」在默认 editor.selectedTextMatchMode = findOptions 下恒成立 —— 选区会话的大小写 / 全词取自查找框开关,所以全词查找同样不画)。
 */
function findShowsSameMatches(state: EditorState, text: string): boolean {
  if (!searchPanelOpen(state)) return false;
  const q = getSearchQuery(state);
  if (q.regexp || !q.valid) return false;
  return q.caseSensitive ? q.search === text : q.search.toLowerCase() === text.toLowerCase();
}

function getDeco(view: EditorView, wordBlurred: boolean): DecorationSet {
  const { state } = view;
  const sel = state.selection;
  if (sel.ranges.length > 1) return Decoration.none;
  const range = sel.main;
  let query: string;
  let check: Categorizer | null = null;
  if (range.empty) {
    // 光标处单词高亮(VSCode wordHighlighter)不看查找状态
    if (!state.facet(wordAroundCursor) || wordBlurred) return Decoration.none;
    const word = state.wordAt(range.head);
    if (!word) return Decoration.none;
    check = state.charCategorizer(range.head);
    query = state.sliceDoc(word.from, word.to);
  } else {
    const len = range.to - range.from;
    if (len < MIN_SELECTION_LENGTH || len > MAX_SELECTION_LENGTH) return Decoration.none;
    query = state.sliceDoc(range.from, range.to);
    if (!query || findShowsSameMatches(state, query)) return Decoration.none;
  }
  const deco = [];
  for (const part of view.visibleRanges) {
    const cursor = literalCursor(state.doc, query, true, part.from, part.to);
    for (cursor.next(); !cursor.done; cursor.next()) {
      const { from, to } = cursor.value;
      if (check && !insideWordBoundaries(check, state, from, to)) continue;
      if (range.empty && from <= range.from && to >= range.to) deco.push(mainMatchDeco.range(from, to));
      else if (from >= range.to || to <= range.from) deco.push(matchDeco.range(from, to));
      if (deco.length > MAX_MATCHES) return Decoration.none;
    }
  }
  return Decoration.set(deco);
}

/**
 * 焦点在某个代码编辑器里(本编辑器的查找框等部件,或另一个 CodeMirror 编辑器)。VSCode wordHighlighter 失焦时
 * (onDidBlurEditorWidget:焦点离开整个编辑器部件)只在 getFocusedCodeEditor() 为空时 _stopAll,正文重新获焦
 *(onDidFocusEditorText)时重算。
 */
function focusInCodeEditor(view: EditorView): boolean {
  // 不用 instanceof Element:popout 子窗的元素属于另一个 realm
  const active = view.root.activeElement;
  return typeof active?.closest === 'function' && active.closest('.cm-editor') !== null;
}

const matchHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    /** 失焦且焦点不在任何代码编辑器(含本编辑器的查找框等部件)→ 不画光标处单词高亮,直到正文重新获焦。 */
    wordBlurred = false;
    constructor(view: EditorView) {
      this.decorations = getDeco(view, false);
    }
    update(update: ViewUpdate) {
      let blurChanged = false;
      if (update.focusChanged) {
        const blurred = !update.view.hasFocus && !focusInCodeEditor(update.view);
        blurChanged = blurred !== this.wordBlurred;
        this.wordBlurred = blurred;
      }
      if (
        blurChanged ||
        update.selectionSet ||
        update.docChanged ||
        update.viewportChanged ||
        getSearchQuery(update.state) !== getSearchQuery(update.startState) ||
        searchPanelOpen(update.state) !== searchPanelOpen(update.startState)
      )
        this.decorations = getDeco(update.view, this.wordBlurred);
    }
  },
  { decorations: (v) => v.decorations },
);

/**
 * 替代 CodeMirror highlightSelectionMatches(参数同其 highlightWordAroundCursor)。Prec.lowest:选区高亮在查找高亮(Prec.low)
 * 外层,不落进 CodeMirror defaultTheme 的 `.cm-searchMatch .cm-selectionMatch { background: transparent }`(Markdown 代码块的
 * basicSetup 带着它)—— 查找词与选区不同时两种高亮各画各的(同 VSCode 两种装饰叠画),与扩展排列顺序无关。
 */
export function selectionMatchHighlight(options: { highlightWordAroundCursor?: boolean } = {}): Extension {
  return [Prec.lowest(matchHighlighter), options.highlightWordAroundCursor ? wordAroundCursor.of(true) : []];
}

const cmHighlighter = highlightSelectionMatches() as readonly Extension[];

/** 是否 CodeMirror 自带的 highlightSelectionMatches()(basicSetup 里那一项;按其公开 API 返回的同一组元素比对)。 */
export function isCodeMirrorSelectionMatch(ext: Extension): boolean {
  return Array.isArray(ext) && ext.length === cmHighlighter.length && ext.every((e, i) => e === cmHighlighter[i]);
}

/**
 * 在带 CodeMirror basicSetup、无法从中去掉其高亮的编辑器里(Markdown 代码块:Crepe 自带 basicSetup)使用:关掉 CodeMirror 那一份
 *(maxMatches 按最小值合并,0 = 一处匹配即整体不高亮)并换上本扩展。
 */
export const replaceBasicSetupSelectionMatch: Extension = [highlightSelectionMatches({ maxMatches: 0 }), selectionMatchHighlight()];
