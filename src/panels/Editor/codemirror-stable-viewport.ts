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
// 调用(不再叠加它自己的锚点修正),先按高度表对齐逻辑行,折行时下一轮测量再按坐标对到所在视觉行。
// BDD: src/__tests__/editor-word-wrap-viewport/
import { EditorSelection, type Extension, type SelectionRange, type StateEffect } from '@codemirror/state';
import { BlockType, EditorView, ViewPlugin, type BlockInfo } from '@codemirror/view';

/** 视口顶部:所在视觉行开头的文档位置 + 顶部相对该视觉行行顶的偏移(px)。 */
export interface StableViewport {
  readonly pos: number;
  readonly delta: number;
}

/** 视口顶部在文档高度坐标里的位置(lineBlockAtHeight 的坐标)。 */
function viewportTopHeight(view: EditorView): number {
  return view.scrollDOM.getBoundingClientRect().top - view.documentTop;
}

/** 该行块是否折成了多个视觉行(只有这种行需要在行内找视觉行)。 */
function isWrappedBlock(view: EditorView, block: BlockInfo): boolean {
  return view.lineWrapping && block.type === BlockType.Text && block.height >= view.defaultLineHeight * 1.5;
}

/** 记下视口顶部(布局须与 DOM 一致)。滚动在最顶时返回 null(VSCode 同:不恢复)。 */
export function captureStableViewport(view: EditorView): StableViewport | null {
  if (view.scrollDOM.scrollTop <= 0) return null;
  const h = viewportTopHeight(view);
  const block = view.lineBlockAtHeight(h);
  if (!isWrappedBlock(view, block)) return { pos: block.from, delta: h - block.top };
  const lh = view.defaultLineHeight;
  const top = block.top + Math.max(0, Math.floor((h - block.top) / lh)) * lh;
  // 该视觉行最左侧 → 视觉行开头的位置
  const hit = view.posAtCoords({ x: view.contentDOM.getBoundingClientRect().left, y: view.documentTop + top + lh / 2 }, false);
  return { pos: Math.min(Math.max(hit, block.from), block.to), delta: h - top };
}

/** 包含 pos 的视觉行行顶相对其逻辑行行顶的距离(按当前布局;须在测量阶段读,读坐标)。 */
function visualLineOffset(view: EditorView, pos: number): number {
  const block = view.lineBlockAt(pos);
  if (!isWrappedBlock(view, block)) return 0;
  const rect = view.coordsAtPos(pos, 1);
  if (!rect) return 0;
  const lh = view.defaultLineHeight;
  return Math.max(0, Math.floor(((rect.top + rect.bottom) / 2 - view.documentTop - block.top) / lh)) * lh;
}

/**
 * 在当前(新)布局里把包含 sv.pos 的视觉行放回视口顶部,再加原偏移。scrollHandler 在 CodeMirror 的更新阶段调用(不许读
 * 坐标):先按高度表把该逻辑行行顶 + 偏移对到顶部(该行随之渲染),折行时再在下一轮测量里按坐标下移到所在视觉行。
 */
export function recoverStableViewport(view: EditorView, sv: StableViewport): void {
  const pos = Math.min(sv.pos, view.state.doc.length);
  view.scrollDOM.scrollTop += view.lineBlockAt(pos).top + sv.delta - viewportTopHeight(view);
  if (!isWrappedBlock(view, view.lineBlockAt(pos))) return;
  view.requestMeasure({
    read: (v) => v.lineBlockAt(pos).top + visualLineOffset(v, pos) + sv.delta - viewportTopHeight(v),
    write: (diff, v) => {
      if (Math.abs(diff) >= 0.5) v.scrollDOM.scrollTop += diff;
    },
  });
}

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
    if (!sv) return false;
    recoverStableViewport(view, sv);
    return true;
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
      const sv = tracked.get(update.view);
      if (sv && update.docChanged) tracked.set(update.view, { pos: update.changes.mapPos(sv.pos, 1), delta: sv.delta });
    },
  })),
];
