import { EditorView } from '@codemirror/view';
import { Annotation, type StateEffect, type Text } from '@codemirror/state';
import { nearTopIfOutsideScrollTop, type SymbolRevealType } from './reveal-near-top';
import type { NavigationSelectionSource } from './navigation-stack';
import { snapColumnOutOfSurrogate } from './snap-out-of-surrogate';

/**
 * 选区变化事务的来源(VSCode TextEditorSelectionSource JUMP / NAVIGATION):导航历史据此在相距 < 10 行时也新记一条
 *(见 navigation-stack justifiesNewEntry;BDD: src/__tests__/editor-navigation-history/)。
 */
export const navigationSelectionSource = Annotation.define<NavigationSelectionSource>();

/** 第 line 行(1 起,须在文档范围内)第 column 列(1 起,可选;超出行长落在行尾,非法则行首;落在代理对中间退到它之前)的位置。 */
export function lineColumnPosition(doc: Text, line: number, column?: number): number {
  const target = doc.line(line);
  const offset = column !== undefined && Number.isInteger(column) && column > 1 ? column - 1 : 0;
  return offset > 0 ? target.from + snapColumnOutOfSurrogate(target.text, Math.min(offset, target.length)) : target.from;
}

/**
 * [from, to] 所在行整框已在视口内 → null(不滚);否则把 from 滚到靠上的效果(VSCode NearTopIfOutsideViewport,见 reveal-near-top)。
 * 按当前布局量:须在落选区之后调用(光标进折叠区会展开折叠,位置要按展开后算)。
 */
export function nearTopIfOutsideEffect(view: EditorView, from: number, to: number = from): StateEffect<unknown> | null {
  const boxTop = view.lineBlockAt(from).top;
  const boxBottom = view.lineBlockAt(to).bottom;
  const viewportTop = view.scrollDOM.getBoundingClientRect().top - view.documentTop;
  const top = nearTopIfOutsideScrollTop(viewportTop, view.scrollDOM.clientHeight, boxTop, boxBottom, view.defaultLineHeight);
  return top === null ? null : EditorView.scrollIntoView(from, { y: 'start', yMargin: Math.max(0, boxTop - top) });
}

/**
 * 等视图量完一轮再按实际布局 nearTopIfOutside:刚挂载的视图(跨文件打开 / 切标签重挂)还没测过行高,初始滚动还原也在首次测量时才落;
 * 测量的写阶段不能 dispatch,放到紧随其后的微任务里。
 * 横向总按 nearest 滚到可见(VSCode `_revealRange` revealHorizontal = true):竖直不需滚动时也派发一个 y nearest、边距 0 的效果
 *(目标行整行已在视口内 → 竖直不动),否则定义在可见行上、屏幕左右之外时光标落在屏幕外。
 */
function revealNearTopAfterMeasure(view: EditorView, pos: number): void {
  view.requestMeasure({
    read: () => null,
    write: () =>
      queueMicrotask(() => {
        if (!view.dom.isConnected) return; // 期间视图已拆除
        view.dispatch({ effects: nearTopIfOutsideEffect(view, pos) ?? EditorView.scrollIntoView(pos, { y: 'nearest', yMargin: 0 }) });
      }),
  });
}

/**
 * 光标移到第 line 行(1 起)并居中;column(1 起,可选)超出行长时落在行尾,非法则行首。
 * length(可选,UTF-16 code unit,与搜索结果的列 / 长度同一单位)> 0 时选中 [起点, 起点 + length)(截到行尾),
 * 光标在匹配末尾(VSCode 打开搜索结果选中匹配范围)。
 * opts.focus = false:不把焦点移进编辑器(由调用方决定是否 / 何时聚焦)。
 * opts.reveal = nearTopIfOutside:不居中 —— 目标在视口内竖直不滚,在外滚到靠上;横向滚到可见(转到定义,VSCode NearTopIfOutsideViewport)。
 * opts.source:选区变化的来源(转到行 jump、带位置打开 navigation),见 navigationSelectionSource。
 */
export function scrollToLine(
  view: EditorView,
  line: number,
  column?: number,
  length?: number,
  opts: { readonly focus?: boolean; readonly reveal?: SymbolRevealType; readonly source?: NavigationSelectionSource } = {},
): 'applied' | 'out-of-range' {
  if (!Number.isInteger(line) || line < 1) return 'out-of-range';
  const doc = view.state.doc;
  if (line > doc.lines) return 'out-of-range';
  const target = doc.line(line);
  const pos = lineColumnPosition(doc, line, column);
  const rawHead = length !== undefined && Number.isInteger(length) && length > 0 ? Math.min(pos + length, target.from + target.length) : pos;
  // 选区终点落在代理对中间 → 往后包住整个字符(VSCode validateRange:起点往前、终点往后),否则替换选区留下孤立代理
  const headCol = rawHead - target.from;
  const head = rawHead > pos && snapColumnOutOfSurrogate(target.text, headCol) !== headCol ? rawHead + 1 : rawHead;
  const annotations = opts.source === undefined ? [] : [navigationSelectionSource.of(opts.source)];
  if (opts.reveal === 'nearTopIfOutside') {
    view.dispatch({ selection: { anchor: pos, head }, annotations });
    revealNearTopAfterMeasure(view, pos);
  } else {
    view.dispatch({
      selection: { anchor: pos, head },
      effects: EditorView.scrollIntoView(pos, { y: 'center' }),
      annotations,
    });
  }
  if (opts.focus !== false) view.focus();
  return 'applied';
}
