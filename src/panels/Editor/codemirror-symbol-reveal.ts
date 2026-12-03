// 源码模式(CodeMirror)里定位 Markdown 标题符号(转到符号 ⇧⌘O / Quick Open `@` 与侧栏大纲共用;markdown-symbol-navigation 按需加载本模块);
// 转到行(⌃G / Quick Open `:`)的预览也用这里的范围高亮(previewLinePosition)。
// 对齐 VSCode:
// - 选择器预览(gotoSymbolQuickAccess onDidChangeActive):只 revealRangeInCenter + 整节 rangeHighlight 整行装饰,**不移动光标**
//   (光标不进折叠区 → 折叠的节不被展开;Esc 取消时视图原样);装饰在选择器关闭时清掉(editorNavigationQuickAccess clearDecorations);
// - 确认跳转(gotoLocation):光标到标题开头 + revealRangeInCenter;
// - 大纲(documentSymbolEditor reveal):光标到标题开头(双击 = 选中整节),NearTopIfOutsideViewport(见 reveal-near-top)。
// 范围高亮只给视口内的行加整行装饰(整节可达数万行)。颜色见 code-editor-theme 的 .cm-rangeHighlight(VSCode editor.rangeHighlightBackground)。
// BDD: src/__tests__/markdown-outline/

import { RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { nearTopIfOutsideScrollTop, type SymbolRevealType } from './reveal-near-top';
import { lineColumnPosition } from './scrollToLine';

interface HighlightRange {
  readonly from: number;
  readonly to: number;
}

const setRangeHighlight = StateEffect.define<HighlightRange | null>();

const rangeHighlightField = StateField.define<HighlightRange | null>({
  create: () => null,
  update(value, tr) {
    if (value && tr.docChanged) value = { from: tr.changes.mapPos(value.from), to: tr.changes.mapPos(value.to, 1) };
    for (const e of tr.effects) if (e.is(setRangeHighlight)) value = e.value;
    return value;
  },
});

const rangeLine = Decoration.line({ class: 'cm-rangeHighlight' });

function buildHighlight(view: EditorView): DecorationSet {
  const range = view.state.field(rangeHighlightField, false);
  if (!range) return Decoration.none;
  const { doc } = view.state;
  const builder = new RangeSetBuilder<Decoration>();
  let last = -1;
  for (const visible of view.visibleRanges) {
    const start = Math.max(visible.from, range.from);
    const end = Math.min(visible.to, range.to);
    if (start > end) continue;
    for (let line = doc.lineAt(start); ; line = doc.line(line.number + 1)) {
      if (line.from > last) {
        builder.add(line.from, line.from, rangeLine);
        last = line.from;
      }
      if (line.to >= end || line.number >= doc.lines) break;
    }
  }
  return builder.finish();
}

const rangeHighlightPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildHighlight(view);
    }
    update(u: ViewUpdate) {
      if (u.viewportChanged || u.docChanged || u.startState.field(rangeHighlightField, false) !== u.state.field(rangeHighlightField, false)) {
        this.decorations = buildHighlight(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

const rangeHighlight: Extension = [rangeHighlightField, rangeHighlightPlugin];

/** 当前高亮的范围(测试 / 诊断用);没有 → null。 */
export function rangeHighlightOf(view: EditorView): HighlightRange | null {
  return view.state.field(rangeHighlightField, false) ?? null;
}

/** 节 [fromLine, toLine](1 起,含)→ 标题开头与节末尾的位置(越界夹到文末)。 */
function sectionBounds(view: EditorView, fromLine: number, toLine: number): { readonly start: number; readonly end: number } {
  const { doc } = view.state;
  const start = doc.line(fromLine).from;
  return { start, end: doc.line(Math.max(fromLine, Math.min(toLine, doc.lines))).to };
}

/** 选择器预览:[from, to] 所在各行整行高亮、pos 居中,光标不动。 */
function previewRange(view: EditorView, from: number, to: number, pos: number): void {
  if (view.state.field(rangeHighlightField, false) === undefined) {
    view.dispatch({ effects: StateEffect.appendConfig.of(rangeHighlight) });
  }
  view.dispatch({ effects: [setRangeHighlight.of({ from, to }), EditorView.scrollIntoView(pos, { y: 'center' })] });
}

/** 选择器预览:标题行居中、整节高亮,光标不动。 */
export function previewSymbolSection(view: EditorView, fromLine: number, toLine: number): void {
  const { start, end } = sectionBounds(view, fromLine, toLine);
  previewRange(view, start, end, start);
}

/**
 * 转到行预览(VSCode gotoLineQuickAccess updatePickerAndEditor:revealRangeInCenter + 目标行 rangeHighlight 整行装饰):
 * 第 line 行(1 起,须在文档范围内)第 column 列居中、该行整行高亮,光标不动(不进折叠区 → 折叠不被展开)。
 */
export function previewLinePosition(view: EditorView, line: number, column: number | undefined): void {
  const { from, to } = view.state.doc.line(line);
  previewRange(view, from, to, lineColumnPosition(view.state.doc, line, column));
}

/** 清掉预览高亮(选择器关闭)。 */
export function clearSymbolHighlight(view: EditorView): void {
  if (view.state.field(rangeHighlightField, false)) view.dispatch({ effects: setRangeHighlight.of(null) });
}

/**
 * 确认定位:光标到标题开头(section = 选中整节,光标在节末);center = 标题行居中;nearTopIfOutside = 目标在视口内不滚,
 * 否则滚到靠上(VSCode NearTopIfOutsideViewport)。
 * nearTopIfOutside 先落选区、再按落选区后的布局判断:光标进折叠区会展开折叠(codeFolding),标题的位置要按展开后算
 *(VSCode 同样先 setSelection 再按实际布局 reveal);落选区前量会量到折叠占位行,误判为在视口内而不滚。
 */
export function revealSymbolSection(
  view: EditorView,
  fromLine: number,
  toLine: number,
  opts: { readonly select: 'start' | 'section'; readonly reveal: SymbolRevealType },
): void {
  const { start, end } = sectionBounds(view, fromLine, toLine);
  const head = opts.select === 'section' ? end : start;
  if (opts.reveal === 'center') {
    view.dispatch({ selection: { anchor: start, head }, effects: EditorView.scrollIntoView(start, { y: 'center' }) });
    return;
  }
  view.dispatch({ selection: { anchor: start, head } });
  const boxTop = view.lineBlockAt(start).top;
  const boxBottom = view.lineBlockAt(head).bottom;
  const viewportTop = view.scrollDOM.getBoundingClientRect().top - view.documentTop;
  const top = nearTopIfOutsideScrollTop(viewportTop, view.scrollDOM.clientHeight, boxTop, boxBottom, view.defaultLineHeight);
  if (top !== null) view.dispatch({ effects: EditorView.scrollIntoView(start, { y: 'start', yMargin: Math.max(0, boxTop - top) }) });
}
