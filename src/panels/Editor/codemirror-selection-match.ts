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

import { CharCategory, Facet, Prec, StateEffect, findClusterBreak, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from '@codemirror/view';
import { getSearchQuery, highlightSelectionMatches, searchPanelOpen } from '@codemirror/search';
import { literalCursor } from './literal-search';

/** CodeMirror highlightSelectionMatches 的默认参数(minSelectionLength 1、maxMatches 100;选区上限 200 字)。 */
const MIN_SELECTION_LENGTH = 1;
const MAX_SELECTION_LENGTH = 200;

/**
 * pos 处的单词(同 state.wordAt),但只在两侧各 MAX_SELECTION_LENGTH 字符内找边界:超出的「单词」(无分隔的十六进制 / 数字 /
 * 字母长行)返回 null —— state.wordAt 会把整个词逐字符扫完(20MB 的一行 ≈ 1–2 秒,每次光标移动一遍)。
 */
export function boundedWordAt(state: EditorState, pos: number): { from: number; to: number } | null {
  const categorize = state.charCategorizer(pos);
  // 同 state.wordAt:按字素簇分类(代理对、带组合符的字符整簇算);长度按码元计
  const isWord = (cluster: string): boolean => categorize(cluster) === CharCategory.Word;
  const span = MAX_SELECTION_LENGTH + 16;
  const before = state.sliceDoc(Math.max(0, pos - span), pos);
  const after = state.sliceDoc(pos, Math.min(state.doc.length, pos + span));
  let right = 0;
  while (right < after.length && right <= MAX_SELECTION_LENGTH) {
    const next = findClusterBreak(after, right);
    if (!isWord(after.slice(right, next))) break;
    right = next;
  }
  let left = before.length;
  while (left > 0 && before.length - left <= MAX_SELECTION_LENGTH) {
    const prev = findClusterBreak(before, left, false);
    if (!isWord(before.slice(prev, left))) break;
    left = prev;
  }
  if (right > MAX_SELECTION_LENGTH || before.length - left > MAX_SELECTION_LENGTH) return null;
  return state.wordAt(pos);
}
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
    const word = boundedWordAt(state, range.head);
    if (!word) return Decoration.none;
    check = state.charCategorizer(range.head);
    query = state.sliceDoc(word.from, word.to);
  } else {
    const len = range.to - range.from;
    if (len < MIN_SELECTION_LENGTH || len > MAX_SELECTION_LENGTH) return Decoration.none;
    query = state.sliceDoc(range.from, range.to);
    // 只有空格 / tab 的选区、跨行的选区不高亮(VSCode SelectionHighlighter:whitespace only selection;
    // editor.selectionHighlightMultiline 默认关)
    if (!query || /^[ \t]+$/.test(query) || /[\r\n]/.test(query) || findShowsSameMatches(state, query)) return Decoration.none;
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

/** 焦点离开 / 回到本编辑器部件(.cm-editor,含查找框等部件)→ 重算。 */
const wordFocusChanged = StateEffect.define<null>();

/**
 * 光标处单词高亮只在拥有焦点的编辑器部件里显示(VSCode wordHighlighter:焦点离开编辑器部件 onDidBlurEditorWidget 且没有别的
 * 焦点编辑器 → _stopAll;另一个编辑器正文获焦 onDidFocusEditorText → _run 先 _stopAll 清掉其它编辑器)。焦点进出 view.dom
 * 时(focusin / focusout 冒泡,含查找框)等焦点落定再看焦点元素是否在本部件内;切到别的应用窗口焦点元素不变,不清除。
 */
const matchHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    /**
     * 焦点在本编辑器部件之外 → 不画光标处单词高亮,直到焦点回到本部件。构造时按当前焦点判定:新开 / 会话恢复时焦点不在其中的
     * 编辑器(如资源管理器单击预览,焦点留在树)不高亮(VSCode 新开的非焦点编辑器同样不高亮),获焦后经 focusin 重算。
     */
    wordBlurred: boolean;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private focusOutside(): boolean {
      const active = this.view.root.activeElement;
      return !active || !this.view.dom.contains(active);
    }
    private readonly onFocusMove = () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        const blurred = this.focusOutside();
        if (blurred === this.wordBlurred) return;
        this.wordBlurred = blurred;
        // 不画单词高亮的编辑器(Markdown 代码块)不必重算
        if (this.view.state.facet(wordAroundCursor)) this.redrawKeepingCaret();
      });
    };
    /**
     * 按焦点重画,并保住 DOM 光标:获焦后重画时光标所在文本节点被移进高亮 span,浏览器把 DOM 选区落到行首;CodeMirror 获焦 200ms 内
     * 把「选区在内容开头」当作浏览器获焦复位而不记(readSelectionRange),缓存的旧选区仍指向那个被移动的文本节点,以为 DOM 选区没变、
     * 不重写,随后观察器读到行首当作用户移动光标(无标题文件另存为后接着输入落到开头)。编辑区有焦点、重画前 DOM 光标在状态光标处、
     * 重画后不在 → 放回去(失焦时不动:往可编辑区设选区会把焦点抢回来)。
     */
    private redrawKeepingCaret(): void {
      const { view } = this;
      const sel = view.dom.ownerDocument.getSelection();
      const caret = (): number | null =>
        sel !== null && sel.rangeCount > 0 && sel.isCollapsed && sel.focusNode !== null && view.contentDOM.contains(sel.focusNode)
          ? view.posAtDOM(sel.focusNode, sel.focusOffset)
          : null;
      const head = view.state.selection.main.head;
      const before = caret();
      view.dispatch({ effects: wordFocusChanged.of(null) });
      if (sel === null || !view.hasFocus || before !== head || caret() === head || !view.state.selection.main.empty) return;
      const { node, offset } = view.domAtPos(head);
      sel.collapse(node, offset);
    }
    constructor(readonly view: EditorView) {
      this.wordBlurred = this.focusOutside();
      this.decorations = getDeco(view, this.wordBlurred);
      view.dom.addEventListener('focusin', this.onFocusMove);
      view.dom.addEventListener('focusout', this.onFocusMove);
    }
    update(update: ViewUpdate) {
      if (
        update.transactions.some((tr) => tr.effects.some((e) => e.is(wordFocusChanged))) ||
        update.selectionSet ||
        update.docChanged ||
        update.viewportChanged ||
        getSearchQuery(update.state) !== getSearchQuery(update.startState) ||
        searchPanelOpen(update.state) !== searchPanelOpen(update.startState)
      )
        this.decorations = getDeco(update.view, this.wordBlurred);
    }
    destroy() {
      clearTimeout(this.timer);
      this.view.dom.removeEventListener('focusin', this.onFocusMove);
      this.view.dom.removeEventListener('focusout', this.onFocusMove);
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
