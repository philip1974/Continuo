// 多光标数量上限(VSCode editor.multiCursorLimit:cursor.ts setStates 里光标数超过上限 → 截断为前 N 个并提示「光标数量已被限制为
// N」;所有产生光标的入口都经 setStates,都受约束)。这里在选区层统一兜底:任何事务(⇧⌥ 列选择、⌥⌘↑ / ↓、⌥ 单击 / 拖动、程序化
// 设置选区 …)结果的选区数超过上限就截断,同一手势(连续超限的事务)只提示一次。
// 刻意差异:
// - 上限取 1000(同查找 / ⇧⌘L 的选中全部 SELECT_ALL_MAX),VSCode 默认 10000:CodeMirror 多光标输入走 changeByRange(逐选区映射
//   前面所有改动,O(n²)),一万个光标输入一个字符仍冻结数秒;不加设置项。
// - 保留哪些:VSCode 保留光标状态列表的前 N 个(追加光标时主光标在首、原有光标在新加的之前 → ⌥⌘↓ / ⌥ 单击新加的被截掉、主光标
//   不变;列选择等整体替换时列表从起始行起 → 留起始行起的 N 行)。CodeMirror 选区按文档位置排序、没有添加顺序 → 事务是追加(事务前
//   的选区都还在)时,依次保留事务前的主选区、事务前已有的选区、按文档顺序离它近的新选区,且事务前的主选区仍为主(CodeMirror ⌥ 单击
//   addRange 把新选区设为主;transactionFilter 从后往前执行,本过滤先于 keepPrimaryOnPointerAdd,不能依赖它);整体替换时从事务后
//   的主选区起按文档顺序就近连续保留,结果相同。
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
 * 截断到 limit 个选区(纯函数;未超出 → null)。previous 的选区都还在(追加)→ 以 previous 的主选区为锚点且仍为主,previous 里已有的
 * 优先;否则(整体替换)以 selection 的主选区为锚点。其余按文档顺序离锚点近的优先;保留的按原顺序。
 */
export function limitSelection(selection: EditorSelection, previous: EditorSelection, limit: number): EditorSelection | null {
  const { ranges } = selection;
  if (ranges.length <= limit) return null;
  const indexOf = new Map(ranges.map((r, i) => [`${r.anchor}:${r.head}`, i]));
  const oldIndexes = previous.ranges.map((r) => indexOf.get(`${r.anchor}:${r.head}`));
  const appended = oldIndexes.every((i) => i !== undefined);
  const anchor = appended ? oldIndexes[previous.mainIndex]! : selection.mainIndex;
  const old = new Set(appended ? oldIndexes : []);
  const rank = (i: number): number => (i === anchor ? 0 : old.has(i) ? 1 : 2);
  const keep = ranges
    .map((_, i) => i)
    .sort((a, b) => rank(a) - rank(b) || Math.abs(a - anchor) - Math.abs(b - anchor) || a - b)
    .slice(0, limit)
    .sort((a, b) => a - b);
  return EditorSelection.create(
    keep.map((i) => ranges[i]!),
    keep.indexOf(anchor),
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
