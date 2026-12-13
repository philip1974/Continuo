// 输入法组字期间不弹出 / 不更新补全,组字结束后按普通键入重查。BDD: src/__tests__/editor-completion-ime/
//
// VSCode SuggestModel(src/vs/editor/contrib/suggest/browser/suggestModel.ts)组字中不因光标 / 内容变化触发或重新过滤补全,
// compositionend 后没开就触发快速建议、开着就重新过滤。上游 @codemirror/autocomplete 把组字事务(userEvent input.type.compose)
// 当普通键入:拼音字母一出来就弹列表(与输入法候选窗重叠)、开着的列表随拼音重新过滤。这里组字改动后关掉补全(在途查询的结果
// 随之作废),组字结束、最后一次改动落定后派发一次空的键入事务,走上游普通键入的激活路径(非显式查询:有没有、弹不弹由各补全源
// 按光标前文字决定,同键入一个字)。刻意差异:组字前已开的列表组字中关闭而非保持原样(上游没有冻结列表的公开 API),组字结束后
// 重查,效果同 VSCode 的重新过滤。

import { Transaction } from '@codemirror/state';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';
import { closeCompletion, completionStatus } from '@codemirror/autocomplete';

/** compositionend 之后等组字的最后一次改动落定(CodeMirror 在微任务里冲刷,上游组字结束重查同取 20ms)。 */
const SETTLE_MS = 20;

export const compositionCompletionGuard = ViewPlugin.fromClass(
  class {
    /** 本次组字改过文档。 */
    composed = false;
    timer: ReturnType<typeof setTimeout> | null = null;
    destroyed = false;
    constructor(readonly view: EditorView) {}
    update(update: ViewUpdate): void {
      if (!update.transactions.some((tr) => tr.docChanged && tr.isUserEvent('input.type.compose'))) return;
      this.composed = true;
      // 更新中不能派发:微任务里关(早于上游 activateOnTypingDelay 发起查询,也早于绘制,不闪)
      if (completionStatus(update.state) !== null) queueMicrotask(() => !this.destroyed && closeCompletion(this.view));
    }
    destroy(): void {
      this.destroyed = true;
      if (this.timer !== null) clearTimeout(this.timer);
    }
  },
  {
    eventHandlers: {
      compositionend() {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.timer = null;
          // 又开始了新的组字 → 等它结束
          if (!this.composed || this.view.composing) return;
          this.composed = false;
          this.view.dispatch({ userEvent: 'input.type', annotations: Transaction.addToHistory.of(false) });
        }, SETTLE_MS);
      },
    },
  },
);
