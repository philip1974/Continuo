// Markdown 源码视图(CodeMirror)一侧的切模式锚点:卸载时记下顶部可见行与光标行,挂载时取用另一模式留下的锚点。
// BDD: src/__tests__/markdown-mode-position/
// 另含跨重启恢复的滚动(顶部可见行 + 行内偏移;BDD: src/__tests__/editor-state-restart/)。
import { EditorSelection, Prec, type EditorState, type SelectionRange, type StateEffect } from '@codemirror/state';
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
 * 屏幕矩形含祖先的 CSS 变换(面板进场动画 scale 0.98→1,见 shell/motion/PanelMount):屏幕距离除以纵向缩放换回布局像素,
 * 与 scrollTop 同一坐标(同 CodeMirror getScale:矩形高 / offsetHeight,差不到 1px 视为取整、不缩放;不取它 ±0.5% 当 1 的
 * 容差 —— 视口顶之上数百像素时那也有 2px 级误差)。
 */
export function renderedLineTop(view: EditorView, pos: number): number {
  const scroller = view.scrollDOM;
  if (scroller.clientHeight > 0) {
    let el: Node | null = view.domAtPos(pos).node;
    while (el && el.parentNode !== view.contentDOM) el = el.parentNode;
    // 不用 instanceof:popout 子窗的元素属于另一个 realm
    if (el && el.nodeType === Node.ELEMENT_NODE && (el as Element).classList.contains('cm-line')) {
      const box = scroller.getBoundingClientRect();
      const top = ((el as Element).getBoundingClientRect().top - box.top) / layoutScaleY(scroller, box);
      return top + scroller.scrollTop - view.documentPadding.top;
    }
  }
  return view.lineBlockAt(pos).top;
}

/** 滚动容器屏幕上的纵向缩放(矩形高 / offsetHeight;差不到 1px 视为取整 → 1)。 */
function layoutScaleY(scroller: HTMLElement, box = scroller.getBoundingClientRect()): number {
  const scale = box.height / scroller.offsetHeight;
  return Number.isFinite(scale) && scale > 0 && Math.abs(box.height - scroller.offsetHeight) >= 1 ? scale : 1;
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
  /** 上次自己写入后读回的 scrollTop;scrollTop 不再等于它 = 别人(用户 / 跳转 / CodeMirror 锚定)滚过了。 */
  written: number;
  /** 还剩几次行高变化可以再对齐。 */
  left: number;
  /** 还剩几次缩放中的再对齐可以不占 left。 */
  scaledLeft: number;
}

/** 还原后最多再对齐几次(只覆盖首次挂载后头几轮行高测量)。 */
const MAX_REALIGNS = 4;
/**
 * 面板进场动画(shell/motion/PanelMount,scale 0.98→1、220ms)期间 CodeMirror 每帧按新缩放量一轮、高度表与上方占位随之变
 *(实测整段几百到上千像素),这些不占 MAX_REALIGNS,否则次数在动画中途耗尽、动画末段的变化不再对齐。另设上限保证终止。
 */
const MAX_SCALED_REALIGNS = 60;

/** 已还原、仍可再对齐的视图 → 钉住的位置(该行行首 + 行内偏移);一旦停止永不恢复。 */
const pins = new WeakMap<EditorView, Pin>();

const pinnedTop = (view: EditorView, pin: Pin): number => renderedLineTop(view, pin.pos) + pin.offset;

const writeScrollTop = (view: EditorView, pin: Pin, top: number): void => {
  view.scrollDOM.scrollTop = top;
  pin.written = view.scrollDOM.scrollTop;
};

/** scrollTop 仍是自己上次写入的值(读回值,亚像素取整不算变化)。 */
const stillOwnScroll = (view: EditorView, pin: Pin): boolean => Math.abs(view.scrollDOM.scrollTop - pin.written) < 0.5;

/**
 * 只接手 restoredTopLineScroll 的目标(其它滚动请求照常;目标被文档修改映射成新对象后也退回普通的 y: 'start')。
 * 照 VSCode restoreViewState 只设一次 scrollTop;滚过去后视口附近的行陆续量出实际高度、上方未渲染行的估算占位随之变化,
 * 该行会微移(自动换行的长段落里可达整屏),因此在之后最多 MAX_REALIGNS 次行高变化里(面板进场动画缩放中的不计,见
 * MAX_SCALED_REALIGNS)按钉住的位置再对齐。写回前 scrollTop
 * 必须仍等于上次自己写入的值,唯一例外是 CodeMirror 自己测量轮次里的锚定补偿(接受补偿后的值);出现任何别的滚动(用户滚动、
 * 别的 scrollIntoView 目标)、选区 / 文档变化或带滚动的事务即永久停止 —— 宁可差 1~2px 也不把用户的跳转拉回来。
 */
export const restoredTopLineScrollHandler = [
  EditorView.scrollHandler.of((view, range) => {
    if (!restoredOffsets.has(range)) {
      pins.delete(view);
      return false;
    }
    const offset = restoredOffsets.get(range) ?? (range.head === 0 ? 0 : view.documentPadding.top);
    const pin: Pin = { pos: range.head, offset, written: 0, left: MAX_REALIGNS, scaledLeft: MAX_SCALED_REALIGNS };
    pins.set(view, pin);
    writeScrollTop(view, pin, pinnedTop(view, pin));
    return true;
  }),
  EditorView.updateListener.of((update) => {
    const { view } = update;
    const pin = pins.get(view);
    if (!pin) return;
    if (update.docChanged || update.selectionSet || update.transactions.some((tr) => tr.scrollIntoView)) {
      pins.delete(view);
      return;
    }
    if (!stillOwnScroll(view, pin)) {
      // CodeMirror 量出行高后的锚定补偿:发生在它自己的测量轮次里(无事务、带行高变化),早于对应的 scroll 事件;用户 / 别处的
      // 滚动先经 scroll 事件(本观察器优先于其它 scroll 观察器)停止。补偿只按高度表平移,而还原后头几帧 DOM 里上方的占位
      // 还会再变(实测整行几百像素),停在这里会错开到别的屏幕行 —— 接受补偿后的位置,照常再对齐。
      if (update.heightChanged && update.transactions.length === 0) pin.written = view.scrollDOM.scrollTop;
      else {
        pins.delete(view);
        return;
      }
    }
    if (update.heightChanged) {
      if (pin.left-- <= 0) {
        pins.delete(view);
        return;
      }
      view.requestMeasure({
        read: (v) => ({ top: pinnedTop(v, pin), scaled: layoutScaleY(v.scrollDOM) !== 1 }),
        write: ({ top, scaled }, v) => {
          if (pins.get(v) !== pin) return;
          if (scaled && pin.scaledLeft-- > 0) pin.left++;
          if (!stillOwnScroll(v, pin)) pins.delete(v);
          else if (Math.abs(v.scrollDOM.scrollTop - top) > 0.25) writeScrollTop(v, pin, top);
        },
      });
    }
  }),
  // 最高优先级:先于 CodeEditor 的 scroll 观察器(它同步读布局,可能冲刷排着的测量、触发上面的补偿判断)认出用户滚动
  Prec.highest(
    EditorView.domEventObservers({
      scroll: (_e, view) => {
        const pin = pins.get(view);
        if (pin && !stillOwnScroll(view, pin)) pins.delete(view);
      },
    }),
  ),
];
