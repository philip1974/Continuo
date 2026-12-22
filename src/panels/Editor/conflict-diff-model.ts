// 保存冲突差异视图的纯逻辑(不依赖 CodeMirror / React,可单测)。BDD: src/__tests__/editor-save-conflict-compare/

import { basename, dirname, pathEquals } from '@/lib/path-cross';
import { lowerIfNeeded } from '../../../electron/shared/lower-if-needed';

/**
 * 两侧合计超过这么多字符不计算差异(只显示提示,接受 / 使用磁盘版本照常可用)。差异在渲染进程主线程上算(@codemirror/merge),
 * 另有单次计算超时(CONFLICT_DIFF_TIMEOUT_MS,超时给出较粗的差异);上限挡住几十 MB 的文档在打开 / 每次编辑时卡住界面。
 */
export const CONFLICT_DIFF_MAX_CHARS = 4_000_000;

/** 单次差异计算的时间上限(@codemirror/merge DiffConfig.timeout,毫秒)。 */
export const CONFLICT_DIFF_TIMEOUT_MS = 1000;

export function isConflictDiffTooLarge(diskChars: number, mineChars: number): boolean {
  return diskChars + mineChars > CONFLICT_DIFF_MAX_CHARS;
}

/** 差异块在两侧文档里的范围(@codemirror/merge Chunk 的子集)。 */
export interface DiffChunkRange {
  readonly fromA: number;
  readonly endA: number;
  readonly fromB: number;
  readonly endB: number;
}

/**
 * 上一处 / 下一处差异的块序号(VSCode diffEditorWidget.goToDiff:按修改侧的行号 —— 下一处取起始行大于光标行的第一块,没有则回到
 * 第一块;上一处取起始行小于光标行的最后一块,没有则回到最后一块)。lineOf:修改侧位置 → 行号。没有差异 → -1。
 * 此前用 @codemirror/merge goToNextChunk:按字符位置判断,光标在块后一行行首时被当成在块内,跳错 / 只有一块时不动。
 */
export function chunkToGoTo(
  chunks: readonly DiffChunkRange[],
  head: number,
  dir: 1 | -1,
  lineOf: (pos: number) => number,
): number {
  if (chunks.length === 0) return -1;
  const current = lineOf(head);
  if (dir > 0) {
    const i = chunks.findIndex((c) => lineOf(c.fromB) > current);
    return i >= 0 ? i : 0;
  }
  for (let i = chunks.length - 1; i >= 0; i--) if (lineOf(chunks[i]!.fromB) < current) return i;
  return chunks.length - 1;
}

/** 光标 pos 所在的差异块序号(0 起;side = 光标所在侧);不在任何块里 → -1。 */
export function chunkIndexAt(chunks: readonly DiffChunkRange[], pos: number, side: 'a' | 'b'): number {
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]!;
    const from = side === 'a' ? c.fromA : c.fromB;
    const end = side === 'a' ? c.endA : c.endB;
    if (pos >= from && pos <= end) return i;
  }
  return -1;
}

/** 文件名比较键(同外部同步:大小写 + Unicode NFC 折叠,宁多读不漏读)。 */
function foldName(name: string): string {
  return lowerIfNeeded(name.normalize('NFC'));
}

/**
 * fs:dir-changed(changedDir + 可选变更文件名集合)是否可能涉及 filePath(或其链接目标 realPath):直接父目录相同,且无集合或
 * 集合含该文件名。差异视图据此重读磁盘版本(误命中只多读一次)。
 */
export function dirChangeTouchesFile(
  changedDir: string,
  files: readonly string[] | undefined | null,
  filePath: string,
  realPath?: string,
): boolean {
  const names = files ? new Set(files.map(foldName)) : null;
  const hit = (p: string): boolean =>
    pathEquals(dirname(p), changedDir) && (names === null || names.has(foldName(basename(p))));
  return hit(filePath) || (realPath !== undefined && hit(realPath));
}

/**
 * 差异视图宽度 ≤ 该值时改单栏内联显示(VSCode diffEditor.useInlineViewWhenSpaceIsLimited 默认开 +
 * renderSideBySideInlineBreakpoint 默认 900,判定 `width <= breakpoint`)。
 */
export const CONFLICT_DIFF_INLINE_BREAKPOINT = 900;

/** 左右并排(MergeView)/ 单栏内联(unifiedMergeView)。 */
export type ConflictDiffLayout = 'split' | 'unified';

/**
 * 并排两侧行号 gutter 共用的宽度占位文本:两侧较长文档行数的位数个「9」(CodeMirror 行号 gutter 自己的占位同样是「位数个 9」)。
 * 两侧 gutter 都按它撑宽 → 宽度相同 → 文本区等宽,同一未改动长行两侧折行数相同(@codemirror/merge 只在差异块边界对齐)。
 */
export function lineNumberSpacerFor(linesA: number, linesB: number): string {
  return '9'.repeat(String(Math.max(linesA, linesB, 1)).length);
}

/**
 * 并排一侧行高 / 视口变化后,让 MergeView 下一帧一定重算对齐占位。@codemirror/merge 6.13.0 在这种更新里同步重算,但已排着
 * 一帧测量(它自己派发占位也会排一帧,mustMeasure = false)时直接跳过,那一帧到了又因 mustMeasure 为假不测 —— 大跨度滚动后
 * 留下按另一侧旧视口算的占位(视口顶的同步占位缺失,两侧错开约千像素,直到下一次行高变化)。scheduleMeasure 是私有 API
 *(升级时核对;不存在则不做)。
 */
export function remeasureMergeOnLayoutChange(
  update: { readonly heightChanged: boolean; readonly viewportChanged: boolean },
  merge: unknown,
): void {
  if (!update.heightChanged && !update.viewportChanged) return;
  const m = merge as { scheduleMeasure?: (must: boolean) => void } | null;
  if (typeof m?.scheduleMeasure === 'function') m.scheduleMeasure(true);
}

/** 按差异区宽度选布局;宽度未知(0:尚未布局 / 所在 dock tab 隐藏)→ 保持当前布局。 */
export function conflictDiffLayoutFor(width: number, current: ConflictDiffLayout): ConflictDiffLayout {
  if (!(width > 0)) return current;
  return width <= CONFLICT_DIFF_INLINE_BREAKPOINT ? 'unified' : 'split';
}
