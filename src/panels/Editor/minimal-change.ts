// 把文档换成另一版本时的差异:
//   - documentChanges:细粒度多段差异(@codemirror/merge 的 diff),外部重载 / 还原 / 「不保存」关闭 / 同一文档的视图之间对不上版本时用 ——
//     只替换真正改了的区段,撤销历史与光标按区段映射。VSCode ModelService._computeEdits 取单段(按行去公共前后缀);它的撤销栈属于
//     text model、各编辑器共享,单段替换不影响别的编辑器的撤销。这里每个编辑器组各一个撤销栈,单段替换会把别组的输入卷进重载区段,
//     撤重载时被搬走 / 重复(第 91 轮审计),故取细粒度(刻意差异)。
//   - minimalChange:单段最小替换(去掉公共前后缀),冲突对比视图用。

import { diff } from '@codemirror/merge';
import { EditorSelection, type ChangeSet } from '@codemirror/state';

/** 单次差异计算的时间上限(毫秒;超时 @codemirror/merge 退回较粗但仍正确的差异,挡住很大且差别很大的文档卡住界面)。 */
export const DOCUMENT_DIFF_TIMEOUT_MS = 100;

/**
 * prev → next 的细粒度差异(文档坐标,即 LF 拼接后的文本;相同 → 空)。整行的插入 / 删除统一写成「上一行行尾的换行 + 该行」
 *(`\nB` 插在 A 的行尾,而不是 `B\n` 插在下一行行首;两种写法结果相同):别的组之后在该行行尾输入(最常见)落在区段之外,
 * 撤销这次重载时整行连同换行撤掉,不把那段输入拼到下一行。
 */
export function documentChanges(prev: string, next: string): { from: number; to: number; insert: string }[] {
  if (prev === next) return [];
  return diff(prev, next, { timeout: DOCUMENT_DIFF_TIMEOUT_MS }).map((c) => {
    const insert = next.slice(c.fromB, c.toB);
    if (c.fromA > 0 && prev.charCodeAt(c.fromA - 1) === 10) {
      if (c.fromA === c.toA && insert.endsWith('\n')) return { from: c.fromA - 1, to: c.fromA - 1, insert: `\n${insert.slice(0, -1)}` };
      if (insert === '' && prev.charCodeAt(c.toA - 1) === 10) return { from: c.fromA - 1, to: c.toA - 1, insert };
    }
    return { from: c.fromA, to: c.toA, insert };
  });
}

/**
 * prev → next 的单段最小替换(去掉公共前缀与后缀;文档坐标,即 LF 拼接后的文本)。无公共前后缀(整篇不同)/ 无变化
 * → null(调用方整篇替换)。
 */
export function minimalChange(
  prev: string,
  next: string,
): { from: number; to: number; insert: string } | null {
  if (prev === next) return null;
  const max = Math.min(prev.length, next.length);
  let p = 0;
  while (p < max && prev.charCodeAt(p) === next.charCodeAt(p)) p++;
  let s = 0;
  while (s < max - p && prev.charCodeAt(prev.length - 1 - s) === next.charCodeAt(next.length - 1 - s)) s++;
  // 不把代理对拆在两半(前缀停在高位代理之后 / 后缀起点是低位代理)
  if (p > 0 && isHighSurrogate(prev.charCodeAt(p - 1))) p--;
  if (s > 0 && isLowSurrogate(prev.charCodeAt(prev.length - s))) s--;
  if (p === 0 && s === 0) return null;
  return { from: p, to: prev.length - s, insert: next.slice(p, next.length - s) };
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * 外部改动(重读磁盘 / 另一编辑器组改了同一文件)后的选区:对齐 VSCode 光标的 TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges
 *(oneCursor.ts):每个选区各自判断,恰在选区边上插入的文本并入选区;空光标并入后折叠到末尾(readSelectionFromMarkers
 * collapseToEnd)—— 光标停在文件末尾时外部追加,光标跟到新末尾(日志跟随);在别处的光标照常随改动映射。不滚动(VSCode 从标记恢复
 * 选区时不 reveal)。CodeMirror 默认映射把边上的插入放到光标 / 选区之外。
 */
export function selectionGrowingAtEdges(selection: EditorSelection, changes: ChangeSet): EditorSelection {
  return EditorSelection.create(
    selection.ranges.map((r) => {
      if (r.empty) return EditorSelection.cursor(changes.mapPos(r.head, 1));
      const from = changes.mapPos(r.from, -1);
      const to = changes.mapPos(r.to, 1);
      return r.anchor <= r.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from);
    }),
    selection.mainIndex,
  );
}
