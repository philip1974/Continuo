// 区分用户滚动与非用户滚动(面板弹出到 popout 子窗 / 收回主窗、同组切走再切回时浏览器把 scrollTop 归零,keepScrollWhileHidden
// 写回)。跟随底部的输出区(输出面板、调试控制台)只按用户滚动改「是否跟随」—— VSCode outputView.ts 只有显式光标移动
//(CursorChangeReason.Explicit)才改 scrollLock。用户滚动 = 滚轮 / 按键 / 指针按下(含拖滚动条、拖选越界自动滚动)之后的
// scroll 事件;平滑滚动 / 惯性的后续 scroll 事件接力延长窗口。

/** 让视图往上滚的按键(滚动区本身聚焦时):按下即停止跟随底部(不等平滑滚动的 scroll 事件)。 */
export const UP_SCROLL_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'PageUp', 'Home']);

/** 用户滚动输入之后这么久内的 scroll 事件算用户滚动(后续 scroll 事件接力)。 */
export const USER_SCROLL_SETTLE_MS = 250;

export interface UserScrollIntent {
  /** 滚轮 / 按键等用户滚动输入。 */
  input(): void;
  /** 指针按下:到同一文档里指针抬起 / 取消为止都算用户滚动(拖滚动条可能停顿超过窗口)。 */
  pointerDown(doc: Document): void;
  /** 此刻是否在用户滚动中(不接力)。 */
  recent(): boolean;
  /** 一个 scroll 事件是否由用户引起;是 → 接力延长窗口。 */
  isUserScroll(): boolean;
}

export function createUserScrollIntent(): UserScrollIntent {
  let at = Number.NEGATIVE_INFINITY;
  let pointerDoc: Document | null = null;
  const release = (): void => {
    const doc = pointerDoc;
    pointerDoc = null;
    at = performance.now();
    doc?.removeEventListener('pointerup', release, true);
    doc?.removeEventListener('pointercancel', release, true);
  };
  const recent = (): boolean => pointerDoc !== null || performance.now() - at < USER_SCROLL_SETTLE_MS;
  return {
    input() {
      at = performance.now();
    },
    pointerDown(doc) {
      if (pointerDoc !== null) release();
      pointerDoc = doc;
      at = performance.now();
      doc.addEventListener('pointerup', release, true);
      doc.addEventListener('pointercancel', release, true);
    },
    recent,
    isUserScroll() {
      if (!recent()) return false;
      at = performance.now();
      return true;
    },
  };
}
