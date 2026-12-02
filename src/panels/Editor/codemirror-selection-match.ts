// 与选区相同的文本 / 光标处单词的其它出现处高亮(VSCode editor.selectionHighlight 的 SelectionHighlighter、
// editor.occurrencesHighlight 无语言服务时 wordHighlighter 的 TextualDocumentHighlightProvider):两者都经 model.findMatches,
// 按原文匹配、不做 Unicode 规范化(选中 `e` 不高亮 `é`,光标在 `cafe` 不高亮 `café`)。CodeMirror 的 highlightSelectionMatches
// 用 SearchCursor(总按 NFKD 比较)找候选,这里换成同一查找语义的 literalCursor(区分大小写,见 literal-search),其余行为与参数
// 照旧:有选区时高亮相同文本(1–200 字、不限整词),highlightWordAroundCursor 时无选区高亮光标处单词(按单词边界,含光标处那一个,
// cm-selectionMatch-main),多选区不高亮,只扫可见范围,超过 100 处不高亮;样式类名 cm-selectionMatch / cm-selectionMatch-main 不变。
// Ported from codemirror/search src/selection-match.ts(matchHighlighter、insideWordBoundaries、defaultTheme),
// MIT License,© Marijn Haverbeke and others(见 LICENSE-3RD-PARTY.md)。
// BDD: src/__tests__/editor-occurrences-highlight/

import { CharCategory, Facet, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { highlightSelectionMatches } from '@codemirror/search';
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

function getDeco(view: EditorView): DecorationSet {
  const { state } = view;
  const sel = state.selection;
  if (sel.ranges.length > 1) return Decoration.none;
  const range = sel.main;
  let query: string;
  let check: Categorizer | null = null;
  if (range.empty) {
    if (!state.facet(wordAroundCursor)) return Decoration.none;
    const word = state.wordAt(range.head);
    if (!word) return Decoration.none;
    check = state.charCategorizer(range.head);
    query = state.sliceDoc(word.from, word.to);
  } else {
    const len = range.to - range.from;
    if (len < MIN_SELECTION_LENGTH || len > MAX_SELECTION_LENGTH) return Decoration.none;
    query = state.sliceDoc(range.from, range.to);
    if (!query) return Decoration.none;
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

const matchHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = getDeco(view);
    }
    update(update: ViewUpdate) {
      if (update.selectionSet || update.docChanged || update.viewportChanged) this.decorations = getDeco(update.view);
    }
  },
  { decorations: (v) => v.decorations },
);

/**
 * 查找匹配里的选区高亮不叠底色(同 CodeMirror defaultTheme;底色由编辑器主题的 .cm-selectionMatch 给),也不叠轮廓(强制颜色下
 * 主题给 .cm-selectionMatch 画点线轮廓;VSCode SelectionHighlighter 在查找控件打开且查找词与选区相同时不画选区高亮)。
 * 应用内高对比度主题的同一条见 src/styles/high-contrast.css。
 */
const baseTheme = EditorView.baseTheme({
  '.cm-searchMatch .cm-selectionMatch': { backgroundColor: 'transparent', outline: 'none' },
});

/** 替代 CodeMirror highlightSelectionMatches(参数同其 highlightWordAroundCursor)。 */
export function selectionMatchHighlight(options: { highlightWordAroundCursor?: boolean } = {}): Extension {
  return [baseTheme, matchHighlighter, options.highlightWordAroundCursor ? wordAroundCursor.of(true) : []];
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
