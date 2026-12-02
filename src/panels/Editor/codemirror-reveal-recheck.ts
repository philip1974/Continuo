// 带 scrollIntoView 标志的事务(⌘↓ / ⌘↑ / PageDown / 撤销重做 / 查找面板里的 ⇧⌘L 等)把光标跳到未渲染区域之后,下一帧复查主光标是否
// 完整落在视口内,不在就补滚到最近的一边(VSCode revealPosition 按精确行高一次滚到位;CodeMirror 按估算高度)。只发
// EditorView.scrollIntoView 效果的跳转(转到行、查找、冲突导航、⌘D 等)不经此复查。跳转之后用户自己滚动(滚轮 /
// 指针按下,含拖动滚动条 / 触摸)即不补滚,不把用户拉回(同 markdown-scroll-hold 的「用户操作即停」)。
// BDD: src/__tests__/editor-state-restart/
//
// CodeMirror 的高度表把视口外的行整段估成间隙,间隙高度按估算当时量到的行高记下,之后行高再变也只在间隙被拆开时重估。编辑器
// 面板挂载时曾有带缩放的进场动画(shell/motion/PanelMount 祖先 scale 0.98→1;2026-12-03 起只淡入,估算间隙与实测行高的
// 差别仍可能来自字体 / 换行等,复查保留),CodeMirror 把 ±0.5% 内的缩放当 1、行高变化不到 0.3px
// 不整表重建,动画结束后间隙仍按缩小时的行高估算(每行少约 0.1px)。跳到远处时途中的大间隙被拆开重估,与跳转的
// scrollIntoView 落在同一轮测量里,目标在滚动之后又被挤动:重启恢复到文件深处后 ⌘↓,末行停在视口下沿之外约 10px
//(负载下更常见:动画里测量的帧更少,停在离 1 更远的缩放)。
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { layoutScaleY } from './codemirror-stable-viewport';

/** 同 CodeMirror scrollIntoView 的默认 yMargin。 */
const MARGIN = 5;
/** 用户自己滚动的输入(pointerdown 在滚动容器上即含拖动滚动条)。 */
const USER_EVENTS = ['wheel', 'pointerdown', 'touchstart'] as const;

/** 视图所在窗口(popout 子窗的编辑器用子窗的动画帧)。 */
const winOf = (view: EditorView): Window => view.dom.ownerDocument.defaultView ?? window;

class RevealRecheck {
  /** 上一次更新后的渲染范围(跳转目标在它之内 → 行高都已量过,不用复查)。 */
  private rendered: { from: number; to: number };
  private frame = -1;
  /** 最近一次跳转之后用户自己滚动过(滚轮 / 指针按下 / 触摸)。 */
  private userScrolled = false;
  private readonly onUserScroll = (): void => {
    this.userScrolled = true;
  };

  constructor(private readonly view: EditorView) {
    this.rendered = view.viewport;
    // 挂在滚动容器上(捕获):滚动条与行号栏不在 contentDOM 内
    for (const type of USER_EVENTS) view.scrollDOM.addEventListener(type, this.onUserScroll, { capture: true, passive: true });
  }

  update(update: ViewUpdate): void {
    const { from, to } = this.rendered;
    this.rendered = update.view.viewport;
    // 只认事务的 scrollIntoView 标志;只带 EditorView.scrollIntoView 效果的跳转(转到行 / 查找等)不复查
    if (!update.transactions.some((tr) => tr.scrollIntoView)) return;
    const { state } = update;
    const head = state.selection.main.head;
    if (head >= from && head <= to) return;
    this.userScrolled = false;
    // 本次跳转的滚动在接下来那轮测量的末尾执行:先排一个空请求随那轮测量走,写阶段再约下一帧量
    this.view.requestMeasure({
      key: this,
      read: () => null,
      write: (_r, v) => {
        if (this.frame >= 0) winOf(v).cancelAnimationFrame(this.frame);
        this.frame = winOf(v).requestAnimationFrame(() => {
          this.frame = -1;
          if (!this.userScrolled && v.state.selection.main.head === head && v.state.doc === state.doc) this.recheck(head);
        });
      },
    });
  }

  private recheck(head: number): void {
    this.view.requestMeasure({
      key: this,
      read: (v) => {
        const rect = v.coordsAtPos(head);
        const box = v.scrollDOM.getBoundingClientRect();
        if (!rect) return 0;
        const over = rect.bottom - (box.bottom - MARGIN);
        const under = box.top + MARGIN - rect.top;
        // 屏幕距离 → scrollTop 的布局像素(祖先 CSS 缩放中同样成立)
        const scale = layoutScaleY(v.scrollDOM, box);
        return under > 0 ? -under / scale : over > 0 ? over / scale : 0;
      },
      write: (delta, v) => {
        if (delta !== 0 && !this.userScrolled) v.scrollDOM.scrollTop += delta;
      },
    });
  }

  destroy(): void {
    if (this.frame >= 0) winOf(this.view).cancelAnimationFrame(this.frame);
    for (const type of USER_EVENTS) this.view.scrollDOM.removeEventListener(type, this.onUserScroll, true);
  }
}

export const revealRecheck = ViewPlugin.fromClass(RevealRecheck);
