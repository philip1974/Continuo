// 历史回放按录制时的 PTY 尺寸分段写入(对齐 VSCode BasePty.handleReplay:每段先 OverrideDimensions 到录制尺寸、
// 等写入提交,全部回放完再撤掉覆盖;录制侧见 main 的 recordPtyDimensions / VSCode TerminalRecorder)。
// 原始输出里的自动换行、光标定位都按产生时的宽度编码:按当前宽度回放(popout 里的终端崩溃恢复后回到主窗、
// 窗口宽度变了之后重新挂载)会整屏错位;按原宽度写入后再 resize,由 xterm 重排。见 src/__tests__/terminal-replay-dimensions。
// 用户清除过终端(⌘K)时同样在清除点处分段,写到该处后 clear()(src/__tests__/terminal-clear-buffer)。

import type { Terminal } from '@xterm/xterm';
import type { TerminalHistorySnapshot } from '../../../electron/shared/terminal-channels';

export interface ReplaySegment {
  readonly data: string;
  readonly cols: number;
  readonly rows: number;
  /** 写完本段后对 xterm 调 clear():此处是用户清除终端(⌘K)的位置(快照 clearOffsets,见 src/__tests__/terminal-clear-buffer)。 */
  readonly clearAfter?: true;
}

/**
 * 快照 → 按尺寸与清除点切开的段。不需要分段(没有清除点,且无尺寸记录 / 只有一段且与当前尺寸相同 / 坐标缺失)→ null,
 * 调用方照常整段写入。只有清除点时按当前尺寸分段(不 resize)。截断快照开头的 reset 前缀(不计入坐标)归入第一段。
 */
export function replaySegments(
  snapshot: TerminalHistorySnapshot,
  current: { readonly cols: number; readonly rows: number },
): ReplaySegment[] | null {
  const { data, startOffset, endOffset, dimensions } = snapshot;
  if (startOffset === undefined || endOffset === undefined) return null;
  const prefix = data.length - (endOffset - startOffset);
  if (prefix < 0) return null;
  const clears = (snapshot.clearOffsets ?? []).filter((o) => o > startOffset && o <= endOffset);
  const only = dimensions?.length === 1 ? dimensions[0]! : null;
  const sizesValid = !!dimensions && dimensions.length > 0 && dimensions.every((d) => d.cols > 0 && d.rows > 0);
  const sizesNeeded = sizesValid && !(only && only.cols === current.cols && only.rows === current.rows);
  if (!sizesNeeded && clears.length === 0) return null;
  const sizes = sizesNeeded ? dimensions! : [{ offset: startOffset, cols: current.cols, rows: current.rows }];
  const at = (offset: number) => Math.min(data.length, prefix + Math.max(0, offset - startOffset));
  const segments: ReplaySegment[] = [];
  let from = 0;
  let size = sizes[0]!;
  const cut = (to: number, clearAfter: boolean) => {
    const piece = data.slice(from, to);
    if (piece || clearAfter) segments.push({ data: piece, cols: size.cols, rows: size.rows, ...(clearAfter ? { clearAfter: true as const } : {}) });
    from = to;
  };
  // 尺寸边界与清除点按偏移交织;同一偏移先清除(清除时的尺寸是之前那段的)。
  let si = 1;
  let ci = 0;
  while (si < sizes.length || ci < clears.length) {
    const nextSize = sizes[si]?.offset ?? Infinity;
    const nextClear = clears[ci] ?? Infinity;
    if (nextClear <= nextSize) {
      cut(at(nextClear), true);
      ci++;
    } else {
      cut(at(nextSize), false);
      size = sizes[si++]!;
    }
  }
  cut(data.length, false);
  return segments.length > 0 ? segments : null;
}

/**
 * 逐段:resize 到录制尺寸 → 写入并等 xterm 解析完 →(清除点)clear() → 下一段;最后恢复回放前的尺寸(调用方随后按容器 fit)。
 * clear() 与实时 ⌘K 同一调用:只清活动缓冲(备用屏幕里清除不动主缓冲)、保留光标所在的显示行。
 * isCancelled:面板已卸载 / term 已 dispose → 立即停止(不再碰 term)。
 */
export async function replayWithDimensions(
  term: Pick<Terminal, 'cols' | 'rows' | 'resize' | 'write' | 'clear'>,
  segments: readonly ReplaySegment[],
  isCancelled: () => boolean,
): Promise<void> {
  const restore = { cols: term.cols, rows: term.rows };
  for (const segment of segments) {
    if (isCancelled()) return;
    if (term.cols !== segment.cols || term.rows !== segment.rows) term.resize(segment.cols, segment.rows);
    if (segment.data) await new Promise<void>((resolve) => term.write(segment.data, resolve));
    if (segment.clearAfter && !isCancelled()) term.clear();
  }
  if (isCancelled()) return;
  if (term.cols !== restore.cols || term.rows !== restore.rows) term.resize(restore.cols, restore.rows);
}
