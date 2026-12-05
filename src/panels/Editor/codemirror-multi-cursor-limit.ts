// 多光标数量上限(VSCode editor.multiCursorLimit:cursor.ts setStates 里光标数超过上限 → 截断为前 N 个并提示「光标数量已被限制为
// N」;所有产生光标的入口都经 setStates,都受约束)。这里在选区层统一兜底:任何事务(⇧⌥ 列选择、⌥⌘↑ / ↓、⌥ 单击 / 拖动、程序化
// 设置选区 …)结果的选区数超过上限就截断,同一手势(连续超限的事务)只提示一次。
// 刻意差异:
// - 上限取 1000(同查找 / ⇧⌘L 的选中全部 SELECT_ALL_MAX),VSCode 默认 10000:CodeMirror 多光标输入走 changeByRange(逐选区映射
//   前面所有改动,O(n²)),一万个光标输入一个字符仍冻结数秒;不加设置项。
// - 保留哪些:VSCode 保留光标状态列表的前 N 个(主光标在首,原有光标在新加的之前 → 列选择留起始行起的 N 行、⌥⌘↓ / ⌥ 单击新加的
//   被截掉)。CodeMirror 选区按文档位置排序、没有添加顺序 → 依次保留主选区、事务前已有的选区、按文档顺序离主选区近的,结果相同。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/common/cursor/cursor.ts(CursorsController.setStates 的 multiCursorLimit 截断)、
// src/vs/editor/browser/widget/codeEditor/codeEditorWidget.ts(reachedMaxCursorCount 提示)。
// BDD: src/__tests__/editor-mouse-multicursor/

import { EditorSelection, EditorState, StateEffect, type Extension } from '@codemirror/state';
import { ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { t } from '@/i18n';
import { notify } from '@/notifications/notify';
import { SELECT_ALL_MAX } from './codemirror-find';

export const MULTI_CURSOR_LIMIT = SELECT_ALL_MAX;

/** 本事务的选区被截断过(提示用)。 */
const cursorLimitReached = StateEffect.define<null>();

/**
 * 截断到 limit 个选区(纯函数;未超出 → null):主选区、previous 里已有的选区优先,其余按文档顺序离主选区近的优先;保留的按原顺序。
 */
export function limitSelection(selection: EditorSelection, previous: EditorSelection, limit: number): EditorSelection | null {
  const { ranges, mainIndex } = selection;
  if (ranges.length <= limit) return null;
  const old = new Set(previous.ranges.map((r) => `${r.anchor}:${r.head}`));
  const rank = (i: number): number => (i === mainIndex ? 0 : old.has(`${ranges[i]!.anchor}:${ranges[i]!.head}`) ? 1 : 2);
  const ranks = ranges.map((_, i) => rank(i));
  const keep = ranges
    .map((_, i) => i)
    .sort((a, b) => ranks[a]! - ranks[b]! || Math.abs(a - mainIndex) - Math.abs(b - mainIndex) || a - b)
    .slice(0, limit)
    .sort((a, b) => a - b);
  return EditorSelection.create(
    keep.map((i) => ranges[i]!),
    keep.indexOf(mainIndex),
  );
}

const limitFilter = EditorState.transactionFilter.of((tr) => {
  // 只有显式设置选区的事务会增加选区数(文档改动的映射只会合并);未超出时 O(1)
  if (!tr.selection || tr.selection.ranges.length <= MULTI_CURSOR_LIMIT) return tr;
  const limited = limitSelection(tr.selection, tr.startState.selection.map(tr.changes), MULTI_CURSOR_LIMIT)!;
  return [tr, { selection: limited, effects: cursorLimitReached.of(null), sequential: true }];
});

/** 截断时提示一次;之后有未截断的选区变化才算新的一次手势。 */
const limitNotice = ViewPlugin.define(() => {
  let notified = false;
  return {
    update(update: ViewUpdate) {
      if (!update.selectionSet) return;
      const reached = update.transactions.some((tr) => tr.effects.some((e) => e.is(cursorLimitReached)));
      if (!reached) {
        notified = false;
        return;
      }
      if (notified) return;
      notified = true;
      notify.warn(t('editor.cursors.limited', { count: MULTI_CURSOR_LIMIT }), { replaceKey: 'editor.cursors.limited' });
    },
  };
});

export const multiCursorLimit: Extension = [limitFilter, limitNotice];
