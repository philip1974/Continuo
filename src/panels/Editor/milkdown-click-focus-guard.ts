// 点击进编辑区后马上把光标移到文首(Home / ⌘↑ 等浏览器默认移动)不被退回的守卫。
// prosemirror-view 在获焦后 200ms 内读到「收起在文首」的 DOM 选区时,当作浏览器获焦时把选区重置到了文首,按 state 写回。
// 1.42 对点击后 300ms 内的选区变化不套用这条(`lastClick.time`);1.43 起鼠标选区改由库处理、mousedown 里自己 focus,这一排除
// 被去掉,点击获焦后 200ms 内按 Home 回到了点击处(随后的 → 跳进下一段)。鼠标抬起时点击选区已由库写进 state,
// 此后不会再有获焦重置:清掉获焦时间(内部 `view.input.lastFocus`),恢复 1.42 的语义。mousedown 到抬起之间仍受保护。
// BDD: src/__tests__/editor-markdown-writing-keys/(key-after-selection.spec)
import { $prose } from '@milkdown/kit/utils';
import { Plugin } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';

export const clickFocusGuard = $prose(
  () =>
    new Plugin({
      props: {
        handleDOMEvents: {
          mouseup: (view: EditorView) => {
            const input = (view as unknown as { input?: { lastFocus?: number } }).input;
            if (input && typeof input.lastFocus === 'number') input.lastFocus = 0;
            return false;
          },
        },
      },
    }),
);
