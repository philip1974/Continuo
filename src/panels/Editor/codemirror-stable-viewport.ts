// 折行布局变化(⌥Z 切换自动换行 / 字体 / 字号 / 行高)前后保持视口顶部那一视觉行不动。
//
// Ported from microsoft/vscode src/vs/editor/common/viewModel/viewModelImpl.ts(`_captureStableViewport` /
// `StableViewport.recoverViewportStart`,MIT):变化前记下视口顶部视觉行开头的文档位置与顶部相对该视觉行行顶的偏移
//(startLineDelta),变化后把包含该位置的视觉行放回顶部再加同样的偏移;滚动在最顶(scrollTop 0)时不记。
// CodeMirror 自己的滚动锚点是顶部整条逻辑行的行顶 + 像素偏移:顶部落在长折行中间时关换行,该行变矮、偏移不变 → 视口跳到
// 下面几十行。
//
// 换行切换时布局与 DOM 一致,当场记;字体 / 行高经 CSS 生效,到 CodeEditor 的 effect 时 DOM 已按新字体排版,只能用最近一次
// 滚动后记下的(随编辑映射)。恢复走 scrollIntoView 效果 + 本模块的 scrollHandler:CodeMirror 在新布局量完高度、视口稳定后
// 调用(不再叠加它自己的锚点修正),先按高度表对齐逻辑行,测量阶段再按坐标对到所在视觉行,之后几帧再核对(见 checkRecovered)。
// BDD: src/__tests__/editor-word-wrap-viewport/
import { EditorSelection, type Extension, type SelectionRange, type StateEffect } from '@codemirror/state';
import { BlockType, EditorView, ViewPlugin, type BlockInfo } from '@codemirror/view';

/** 视口顶部:所在视觉行开头的文档位置 + 顶部相对该视觉行行顶的偏移(px)。 */
export interface StableViewport {
  readonly pos: number;
  readonly delta: number;
}

/**
 * 滚动容器屏幕上的纵向缩放(祖先 CSS 变换;面板进场动画曾 scale 0.98→1,现只淡入,见 shell/motion/PanelMount):矩形高 / offsetHeight;
 * 差不到 1px 视为取整 → 1(同 CodeMirror getScale,但不取它 ±0.5% 当 1 的容差)。
 */
export function layoutScaleY(scroller: HTMLElement, box = scroller.getBoundingClientRect()): number {
  const scale = box.height / scroller.offsetHeight;
  return Number.isFinite(scale) && scale > 0 && Math.abs(box.height - scroller.offsetHeight) >= 1 ? scale : 1;
}

/**
 * 视口顶部在文档高度坐标里的位置(lineBlockAtHeight 的坐标;同 CodeMirror 自己的 getScrollOffset:scrollTop × scaleY,
 * 再扣内容区上内边距)。不用「滚动容器屏幕矩形顶 − documentTop」:屏幕距离含祖先缩放,而 CodeMirror 把 ±0.5% 内的缩放当 1、
 * 高度表仍是布局像素 —— 祖先缩放 s 时差 (1 − s) × scrollTop,文件深处达上千像素(几十行)。
 */
export function viewportTopHeight(view: EditorView): number {
  const scroller = scrollerOf(view);
  // 外层滚动容器里没有自己的 scrollTop 可用:按屏幕上「滚动容器顶 − 文档顶」(祖先缩放的误差同上,并排差异视图不在缩放中)
  if (scroller !== view.scrollDOM) return scroller.getBoundingClientRect().top - view.documentTop;
  return view.scrollDOM.scrollTop * view.scaleY - view.documentPadding.top;
}

/**
 * 视图实际滚动的元素:@codemirror/merge 并排时两侧编辑器随内容撑高(自身 scrollDOM 不滚动),在外层 .cm-mergeView 里一起
 * 滚动;其余为自身 scrollDOM。
 */
function scrollerOf(view: EditorView): HTMLElement {
  return view.dom.parentElement?.closest<HTMLElement>('.cm-mergeView') ?? view.scrollDOM;
}

/** 屏幕上的纵向距离 → 文档高度坐标(只用于同一行块内的短距离)。 */
function screenToHeight(view: EditorView, d: number): number {
  return (d * view.scaleY) / layoutScaleY(view.scrollDOM);
}

/** 该行块是否折成了多个视觉行(只有这种行需要在行内找视觉行)。 */
function isWrappedBlock(view: EditorView, block: BlockInfo): boolean {
  return view.lineWrapping && block.type === BlockType.Text && block.height >= view.defaultLineHeight * 1.5;
}

/** 记下视口顶部(布局须与 DOM 一致)。滚动在最顶时返回 null(VSCode 同:不恢复)。 */
export function captureStableViewport(view: EditorView): StableViewport | null {
  if (scrollerOf(view).scrollTop <= 0) return null;
  const h = viewportTopHeight(view);
  const block = view.lineBlockAtHeight(h);
  if (!isWrappedBlock(view, block)) return { pos: block.from, delta: h - block.top };
  const lh = view.defaultLineHeight;
  const pos = visualLineStart(view, block, h - block.top);
  // 该视觉行的行顶按渲染坐标(超长行占位块之后、长段折行累积下来的视觉行不一定在「行顶 + 整数个行高」的格上);
  // 没有坐标 → 按格估计
  const off = offsetInBlock(view, block, pos);
  const top = block.top + (off ?? Math.max(0, Math.floor((h - block.top) / lh)) * lh);
  return { pos, delta: h - top };
}

interface Segment {
  readonly from: number;
  readonly to: number;
}

/**
 * 行块内的已渲染片段(visibleRanges 截到行块内,按文档顺序)。CodeMirror 只渲染超长折行(2 万字符以上)视口附近约 1 万
 * 字符,行内其余部分换成按字符比例估计高度的占位块(LineGap,LG.MarginWrap);占位里的位置只有占位块边沿的坐标。片段终点
 * 紧挨占位时取不到其后字符的坐标,不算在片段内(行尾除外)。
 */
function renderedSegments(view: EditorView, block: BlockInfo): Segment[] {
  const out: Segment[] = [];
  for (const r of view.visibleRanges) {
    const from = Math.max(r.from, block.from);
    const to = Math.min(r.to, block.to);
    if (from < to || (from === to && to === block.to)) out.push({ from, to });
  }
  return out;
}

/** 片段内可取坐标的位置。 */
function inSegment(block: BlockInfo, seg: Segment, pos: number): boolean {
  return seg.from <= pos && (pos < seg.to || (pos === seg.to && seg.to === block.to));
}

/** 行块(逻辑行)行顶的屏幕 y:取该行的 .cm-line 元素(行首在占位里时也有)。 */
function lineTopOnScreen(view: EditorView, block: BlockInfo): number | null {
  const { node } = view.domAtPos(block.from);
  const el = (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest('.cm-line');
  return el && view.contentDOM.contains(el) ? el.getBoundingClientRect().top : null;
}

/**
 * 包含 pos 的视觉行行顶相对其逻辑行(第一视觉行)行顶的距离;pos 没渲染(在超长行的占位里)→ null。按同一行块内的屏幕
 * 坐标差算(不经 documentTop:屏幕到行块的距离含祖先缩放,见 viewportTopHeight):相对 pos 所在已渲染片段开头字符的矩形中线;
 * 片段从行首开始即为结果,否则(前面是占位块)再加片段第一视觉行行顶(开头字符中线 − 半行高)到 .cm-line 行顶的距离。读坐标。
 */
function offsetInBlock(view: EditorView, block: BlockInfo, pos: number): number | null {
  const seg = renderedSegments(view, block).find((s) => inSegment(block, s, pos));
  if (!seg) return null;
  const first = view.coordsAtPos(seg.from, 1);
  const rect = view.coordsAtPos(pos, 1);
  if (!first || !rect) return null;
  const firstMid = (first.top + first.bottom) / 2;
  const inSeg = Math.max(0, screenToHeight(view, (rect.top + rect.bottom) / 2 - firstMid));
  if (seg.from === block.from) return inSeg;
  const lineTop = lineTopOnScreen(view, block);
  if (lineTop === null) return null;
  return Math.max(0, screenToHeight(view, firstMid - lineTop) - view.defaultLineHeight / 2) + inSeg;
}

/**
 * 行块内包含 offset(相对行块顶)处的视觉行开头的位置:在已渲染片段里二分找第一个所在视觉行不整个在它之上的位置(取第一个
 * 末尾够到该处的片段;都够不到取最后一个)。不用 posAtCoords:它先按「屏幕 y − documentTop」在高度表里找行块,祖先缩放时会
 * 落到别的行块。读坐标。
 */
function visualLineStart(view: EditorView, block: BlockInfo, offset: number): number {
  const above = (pos: number): boolean | null => {
    const off = offsetInBlock(view, block, pos);
    // 亚像素误差:视觉行底边在 offset 之下不到 1px 也算在它之上
    return off === null ? null : off + view.defaultLineHeight <= offset + 1;
  };
  let seg: Segment | undefined;
  for (const s of renderedSegments(view, block)) {
    seg = s;
    if (above(s.to === block.to ? s.to : s.to - 1) === false) break;
  }
  if (!seg) return block.from;
  let lo = seg.from;
  let hi = seg.to;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const a = above(mid);
    if (a === null) return seg.from;
    if (a) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 包含 pos 的视觉行行顶相对其逻辑行行顶的距离(按当前布局;须在测量阶段读,读坐标);pos 没渲染 → null。 */
function visualLineOffset(view: EditorView, pos: number): number | null {
  const block = view.lineBlockAt(pos);
  if (!isWrappedBlock(view, block)) return 0;
  return offsetInBlock(view, block, pos);
}

/** 恢复后核对 / 校正的轮数上限:第一轮在恢复所在的这轮测量里,其余各在之后一帧。 */
const MAX_CHECKS = 4;

/**
 * 在当前(新)布局里把包含 sv.pos 的视觉行放回视口顶部,再加原偏移。scrollHandler 在 CodeMirror 的更新阶段调用(不许读
 * 坐标):先按高度表把该逻辑行行顶 + 行内按字符比例估计的偏移(同 CodeMirror 给超长行占位块定高的估计,让目标位置落在
 * 视口附近的已渲染部分,不落进占位)+ 原偏移对到顶部,再在测量阶段按坐标对到所在视觉行(仍没渲染则保持估计)。
 */
export function recoverStableViewport(view: EditorView, sv: StableViewport): void {
  const pos = Math.min(sv.pos, view.state.doc.length);
  const block = view.lineBlockAt(pos);
  const wrapped = isWrappedBlock(view, block);
  const estimate = wrapped && block.to > block.from ? (block.height * (pos - block.from)) / (block.to - block.from) : 0;
  // 高度坐标的差 / scaleY = scrollTop 的差
  const scroller = scrollerOf(view);
  scroller.scrollTop += (block.top + estimate + sv.delta - viewportTopHeight(view)) / view.scaleY;
  const token = {};
  checking.set(scroller, token);
  checkRecovered(view, token, pos, sv.delta, 0);
}

/**
 * 正在复核的滚动容器 → 本次恢复的标记;一旦停止永不恢复(新的恢复换新标记)。同 codemirror-mode-anchor 的
 * restoredTopLineScrollHandler:复核期间出现选区 / 文档变化、带滚动的事务、别的滚动目标或用户滚动(滚轮 / 按键 / 指针)
 * 即停止 —— 宁可差几个像素也不把用户的跳转拉回来(第 296 轮:恢复后同一帧跳到文末,下一帧被拉回原位置)。
 * 按实际被复核滚动的容器记(不按视图):@codemirror/merge 并排时两侧共用外层 .cm-mergeView,恢复只对一侧发起,另一侧的
 * 跳转 / 输入同样滚动这个容器,也要停止(第 297 轮 A1 复审:冲突比较左侧跳到文末被右侧的复核拉回)。
 */
const checking = new WeakMap<HTMLElement, object>();

/**
 * 测量阶段核对包含 pos 的视觉行行顶 + delta 是否在视口顶部,不在则校正。这一轮测量末尾 CodeMirror 还会按本轮开始时的滚动
 * 锚点(恢复前视口顶部所在的行)修正:恢复滚到的位置上方刚渲染的行量出实际高度(与按字号估计的不同)时,锚点行跟着动,
 * CodeMirror 把视口挪开 1–4 个视觉行(第 295 轮 B 组:视口上方多行折行时改字号)。所以第一轮之后、以及每次校正之后在下一帧
 * (新一轮测量,锚点是视口顶部当前的行)再核对,直到对齐;有轮数上限。被停止(见 checking)则不再核对。
 */
function checkRecovered(view: EditorView, token: object, pos: number, delta: number, round: number): void {
  view.requestMeasure({
    read: (v) => {
      if (checking.get(scrollerOf(v)) !== token) return null;
      const off = visualLineOffset(v, pos);
      return off === null ? null : (v.lineBlockAt(pos).top + off + delta - viewportTopHeight(v)) / v.scaleY;
    },
    write: (diff, v) => {
      const scroller = scrollerOf(v);
      if (checking.get(scroller) !== token) return;
      const moved = diff !== null && Math.abs(diff) >= 0.5;
      if (moved) scroller.scrollTop += diff;
      if ((moved || round === 0) && round + 1 < MAX_CHECKS) {
        (v.dom.ownerDocument.defaultView ?? window).requestAnimationFrame(() => {
          if (checking.get(scrollerOf(v)) === token) checkRecovered(v, token, pos, delta, round + 1);
        });
      } else checking.delete(scroller);
    },
  });
}

/** 用户滚动 / 跳转的输入:出现即停止复核。 */
const USER_SCROLL_EVENTS = ['wheel', 'keydown', 'pointerdown', 'touchstart'] as const;

/** stableViewportEffect 发出的滚动目标(选区 range 对象)→ 要恢复的视口(被文档修改映射成新对象后退回普通的 y: 'start')。 */
const targets = new WeakMap<SelectionRange, StableViewport>();
/** 最近一次滚动后记下的视口顶部(随编辑映射),供字体 / 行高变化时用。 */
const tracked = new WeakMap<EditorView, StableViewport | null>();

/** 恢复视口的效果:与改变布局的重配放在同一事务里派发(或单独派发),在新布局稳定后生效。 */
export function stableViewportEffect(sv: StableViewport): StateEffect<unknown> {
  const range = EditorSelection.cursor(sv.pos, 1);
  targets.set(range, sv);
  return EditorView.scrollIntoView(range, { y: 'start' });
}

/** 最近一次滚动后记下的视口顶部(还没滚动过 / 在最顶时为 null)。 */
export function trackedStableViewport(view: EditorView): StableViewport | null {
  return tracked.get(view) ?? null;
}

/** 切换换行等改变折行布局的重配:当场记下视口顶部,与重配同一事务派发恢复(视图须挂 stableViewport)。 */
export function reconfigureKeepingViewport(view: EditorView, reconfigure: StateEffect<unknown>): void {
  const sv = captureStableViewport(view);
  view.dispatch({ effects: sv ? [reconfigure, stableViewportEffect(sv)] : reconfigure });
}

/** 字体 / 字号 / 行高已经 CSS 生效(DOM 已按新字体排版):按最近一次滚动后记下的顶部恢复。 */
export function restoreTrackedViewport(view: EditorView): void {
  const sv = trackedStableViewport(view);
  if (sv) view.dispatch({ effects: stableViewportEffect(sv) });
}

const trackKey = {};

export const stableViewport: Extension = [
  EditorView.scrollHandler.of((view, range) => {
    const sv = targets.get(range);
    if (!sv) {
      checking.delete(scrollerOf(view)); // 别的滚动目标:停止复核
      return false;
    }
    recoverStableViewport(view, sv);
    return true;
  }),
  // 用户滚动 / 跳转的输入(滚动容器上捕获:含滚动条、行号栏、内容区按键;并排差异视图为外层 .cm-mergeView,含两侧与共用
  // 滚动条):停止复核
  ViewPlugin.define((view) => {
    const scroller = scrollerOf(view);
    const stop = () => checking.delete(scroller);
    for (const type of USER_SCROLL_EVENTS) scroller.addEventListener(type, stop, { capture: true, passive: true });
    return {
      destroy() {
        for (const type of USER_SCROLL_EVENTS) scroller.removeEventListener(type, stop, { capture: true });
      },
    };
  }),
  EditorView.domEventObservers({
    scroll: (_e, view) => {
      view.requestMeasure({
        key: trackKey,
        read: (v) => captureStableViewport(v),
        write: (sv, v) => tracked.set(v, sv),
      });
    },
  }),
  ViewPlugin.define(() => ({
    update(update) {
      // 复核期间的选区 / 文档变化、带滚动的事务(并排时任一侧):停止复核(恢复自己的事务在复核开始前已处理完)
      if (update.docChanged || update.selectionSet || update.transactions.some((tr) => tr.scrollIntoView)) {
        checking.delete(scrollerOf(update.view));
      }
      const sv = tracked.get(update.view);
      if (sv && update.docChanged) tracked.set(update.view, { pos: update.changes.mapPos(sv.pos, 1), delta: sv.delta });
    },
  })),
];
