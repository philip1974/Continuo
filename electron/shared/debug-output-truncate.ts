// 调试输出单条(一个 DAP output 事件)按字节上限截断,保留换行结构(VSCode 不设单条上限;这里为环形缓冲与 IPC 设上限)。
// BDD: src/__tests__/debug-user-controls/
import { truncateUtf8, utf8ByteLength } from './utf8-byte-length';

/** 截断标记:行内被截短的行在行尾(换行之前)加它;中间整行被省略时插入一行只有它的行。 */
export const DEBUG_OUTPUT_TRUNCATION_MARK = '…';
const MARK_BYTES = utf8ByteLength(DEBUG_OUTPUT_TRUNCATION_MARK);

/** 把一行(可能以 \n 结尾)截到 budget 字节内:正文留开头 + 截断标记 + 原有的 \n;放不下标记 → null。 */
function fitLine(line: string, budget: number): string | null {
  const bytes = utf8ByteLength(line);
  if (bytes <= budget) return line;
  const newline = line.endsWith('\n') ? '\n' : '';
  const room = budget - MARK_BYTES - newline.length;
  if (room < 0) return null;
  return truncateUtf8(line.slice(0, line.length - newline.length), room).value + DEBUG_OUTPUT_TRUNCATION_MARK + newline;
}

/**
 * 超过 maxBytes 时按行截断,结果 ≤ maxBytes:
 * - 每行的结尾换行都保留(否则下一条输出会被控制台拼进同一行);被截短的行在换行前加「…」;
 * - 先从尾部收行(最多用一半预算,至少留第一行给头部),再从头部收行用掉剩余预算;中间放不下的行用一行「…」标出,不静默丢行。
 */
export function truncateDebugOutput(text: string, maxBytes: number): string {
  if (utf8ByteLength(text) <= maxBytes) return text;
  const lines = text.split(/(?<=\n)/);
  const omitted = `${DEBUG_OUTPUT_TRUNCATION_MARK}\n`;
  const omittedBytes = utf8ByteLength(omitted);
  const tail: string[] = [];
  let tailBytes = 0;
  let tailStart = lines.length;
  while (tailStart > 1) {
    const fitted = fitLine(lines[tailStart - 1]!, Math.floor(maxBytes / 2) - tailBytes);
    if (fitted === null) break;
    tail.unshift(fitted);
    tailBytes += utf8ByteLength(fitted);
    tailStart -= 1;
    if (fitted !== lines[tailStart]) break; // 这一行已被截短:预算用完
  }
  const head: string[] = [];
  let headBytes = 0;
  let headEnd = 0;
  while (headEnd < tailStart) {
    const reserve = headEnd + 1 < tailStart ? omittedBytes : 0; // 后面还有行没收 → 给省略行留位置
    const fitted = fitLine(lines[headEnd]!, maxBytes - tailBytes - headBytes - reserve);
    if (fitted === null) break;
    head.push(fitted);
    headBytes += utf8ByteLength(fitted);
    headEnd += 1;
    if (fitted !== lines[headEnd - 1]) break;
  }
  return [...head, ...(headEnd < tailStart ? [omitted] : []), ...tail].join('');
}
