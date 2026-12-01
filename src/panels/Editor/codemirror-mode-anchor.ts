// Markdown 源码视图(CodeMirror)一侧的切模式锚点:卸载时记下顶部可见行与光标行,挂载时取用另一模式留下的锚点。
// BDD: src/__tests__/markdown-mode-position/
// 另含跨重启恢复的滚动(顶部可见行 + 行内偏移;BDD: src/__tests__/editor-state-restart/)。
import { EditorSelection, type EditorState, type SelectionRange, type StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { MarkdownModeAnchor } from './editor-view-state-cache';

/** 当前顶部可见的源码行与光标所在行(1 起)。 */
export function sourceModeAnchor(view: EditorView): MarkdownModeAnchor {
  const { doc, selection } = view.state;
  // documentTop:第一行顶边在视口里的 y;滚动容器顶边与它之差 = 已滚过的文档高度。
  const scrolled = view.scrollDOM.getBoundingClientRect().top - view.documentTop;
  const top = view.lineBlockAtHeight(Math.max(0, scrolled));
  return {
    mode: 'source',
    topLine: doc.lineAt(top.from).number,
    cursorLine: doc.lineAt(selection.main.head).number,
  };
}

/**
 * 另一模式留下的锚点 → 新视图的初始状态与滚动:顶部可见行滚到视口顶;有光标行(来自编辑模式)则光标移到该行行首
 *(只改选区,文档与撤销历史不变)。
 */
export function applySourceModeAnchor(
  state: EditorState,
  anchor: MarkdownModeAnchor,
): { state: EditorState; scrollTo: StateEffect<unknown> } {
  const lineFrom = (n: number) => state.doc.line(Math.min(Math.max(1, n), state.doc.lines)).from;
  const next =
    anchor.cursorLine === undefined
      ? state
      : state.update({ selection: EditorSelection.cursor(lineFrom(anchor.cursorLine)) }).state;
  return { state: next, scrollTo: EditorView.scrollIntoView(lineFrom(anchor.topLine), { y: 'start' }) };
}

// ── 跨重启恢复的滚动(BDD: src/__tests__/editor-state-restart/)────────────────

/** restoredTopLineScroll 发出的滚动目标(选区 range 对象)→ 行内偏移(undefined = 旧快照没记)。 */
const restoredOffsets = new WeakMap<SelectionRange, number | undefined>();

/**
 * pos 所在行的行顶,按 scrollTop 的坐标(不含内容区上内边距,同 lineBlockAt().top)。该行已渲染且视图有高度 → 按 DOM
 * 实际位置(视口外的行按估算高度占位,高度表与 DOM 可差 1~2px);否则按高度表。已渲染时读布局。
 */
export function renderedLineTop(view: EditorView, pos: number): number {
  const scroller = view.scrollDOM;
  if (scroller.clientHeight > 0) {
    let el: Node | null = view.domAtPos(pos).node;
    while (el && el.parentNode !== view.contentDOM) el = el.parentNode;
    // 不用 instanceof:popout 子窗的元素属于另一个 realm
    if (el && el.nodeType === Node.ELEMENT_NODE && (el as Element).classList.contains('cm-line')) {
      const top = (el as Element).getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      return top + scroller.scrollTop - view.documentPadding.top;
    }
  }
  return view.lineBlockAt(pos).top;
}

/**
 * 上次会话的顶部可见行 + 视口顶在该行里的偏移 → 初始滚动:scrollTop = 该行行顶 + 偏移(VSCode restoreViewState 的
 * firstPosition 行位置 + firstPositionDeltaTop;不经字符矩形与默认 5px 边距)。由 restoredTopLineScrollHandler 执行
 *(CodeMirror 在视图有高度后应用)。偏移缺省(旧快照只记了行):第 1 行 → 0(文件顶),其余行行顶贴视口顶。行号收进文档范围。
 */
export function restoredTopLineScroll(state: EditorState, topLine: number, topOffset?: number): StateEffect<unknown> {
  const range = EditorSelection.cursor(state.doc.line(Math.min(Math.max(1, topLine), state.doc.lines)).from);
  restoredOffsets.set(range, topOffset);
  return EditorView.scrollIntoView(range, { y: 'start' });
}

interface Pin {
  readonly pos: number;
  readonly offset: number;
}

/** 已还原的视图 → 钉住的位置(该行行首 + 行内偏移);用户滚动 / 文档修改后解除。 */
const pins = new WeakMap<EditorView, Pin>();

const pinnedTop = (view: EditorView, pin: Pin): number => renderedLineTop(view, pin.pos) + pin.offset;

/**
 * 只接手 restoredTopLineScroll 的目标(其它滚动请求照常;目标被文档修改映射成新对象后也退回普通的 y: 'start')。
 * 滚过去后视口附近的行陆续量出实际高度、上方未渲染行的估算占位随之变化,该行会微移(CodeMirror 的滚动锚定只补 > 1px 的
 * 单次变化,多次小变化会累积):还原后高度每变一次就按钉住的位置再对齐,直到用户滚动或文档被修改。
 */
export const restoredTopLineScrollHandler = [
  EditorView.scrollHandler.of((view, range) => {
    if (!restoredOffsets.has(range)) return false;
    const pin = { pos: range.head, offset: restoredOffsets.get(range) ?? (range.head === 0 ? 0 : view.documentPadding.top) };
    pins.set(view, pin);
    view.scrollDOM.scrollTop = pinnedTop(view, pin);
    return true;
  }),
  EditorView.updateListener.of((update) => {
    const pin = pins.get(update.view);
    if (!pin) return;
    if (update.docChanged) pins.delete(update.view);
    else if (update.heightChanged) {
      update.view.requestMeasure({
        read: (v) => pinnedTop(v, pin),
        write: (top, v) => {
          if (pins.get(v) === pin && Math.abs(v.scrollDOM.scrollTop - top) > 0.25) v.scrollDOM.scrollTop = top;
        },
      });
    }
  }),
  // 离钉住位置超过 1px 的滚动 = 用户滚动(自己的对齐与 CodeMirror 的锚定补偿都落在钉住位置附近)
  EditorView.domEventObservers({
    scroll: (_e, view) => {
      const pin = pins.get(view);
      if (pin && Math.abs(view.scrollDOM.scrollTop - pinnedTop(view, pin)) > 1) pins.delete(view);
    },
  }),
];
