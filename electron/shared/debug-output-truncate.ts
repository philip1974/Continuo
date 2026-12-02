// 调试输出单条(一个 DAP output 事件)按字节上限截断,保留换行结构(VSCode 不设单条上限;这里为环形缓冲与 IPC 设上限)。
// BDD: src/__tests__/debug-user-controls/
import { truncateUtf8, utf8ByteLength } from './utf8-byte-length';

/** 截断标记:被截短的行在截掉的一侧加它(末行在行首,其余行在行尾换行之前);中间整行被省略时插入一行只有它的行。 */
export const DEBUG_OUTPUT_TRUNCATION_MARK = '…';
const MARK_BYTES = utf8ByteLength(DEBUG_OUTPUT_TRUNCATION_MARK);

/** value 结尾 ≤ maxBytes 字节的最长后缀(不切开代理对;口径同 truncateUtf8:孤立代理按 U+FFFD 3 字节)。 */
function utf8Suffix(value: string, maxBytes: number): string {
  let bytes = 0;
  let start = value.length;
  while (start > 0) {
    const c = value.charCodeAt(start - 1);
    let units = 1;
    let size: number;
    if (c < 0x80) size = 1;
    else if (c < 0x800) size = 2;
    else if (c >= 0xdc00 && c <= 0xdfff && start > 1) {
      const h = value.charCodeAt(start - 2);
      if (h >= 0xd800 && h <= 0xdbff) {
        size = 4;
        units = 2;
      } else size = 3;
    } else size = 3;
    if (bytes + size > maxBytes) break;
    bytes += size;
    start -= units;
  }
  return value.slice(start);
}

/**
 * 把一行(可能以 \n 结尾)截到 budget 字节内,原有的 \n 保留;放不下标记 → null。
 * keepEnd:留结尾、标记在行首(末行:`\r` 进度条 / 打点输出最新内容在结尾,同 renderer 拼接后单行超长只留尾部);
 * 否则留开头、标记在换行之前。
 */
function fitLine(line: string, budget: number, keepEnd: boolean): string | null {
  const bytes = utf8ByteLength(line);
  if (bytes <= budget) return line;
  const newline = line.endsWith('\n') ? '\n' : '';
  const room = budget - MARK_BYTES - newline.length;
  if (room < 0) return null;
  const body = line.slice(0, line.length - newline.length);
  return keepEnd
    ? DEBUG_OUTPUT_TRUNCATION_MARK + utf8Suffix(body, room) + newline
    : truncateUtf8(body, room).value + DEBUG_OUTPUT_TRUNCATION_MARK + newline;
}

/**
 * 超过 maxBytes 时按行截断,结果 ≤ maxBytes:
 * - 每行的结尾换行都保留(否则下一条输出会被控制台拼进同一行);
 * - 末行(含只有一行)被截短时留结尾、行首加「…」(进度条最新内容在结尾);其余被截短的行留开头、换行前加「…」;
 * - 先从尾部收行(最多用一半预算,至少留第一行给头部),再从头部收行用掉剩余预算;中间放不下的行用一行「…」标出,不静默丢行。
 */
export function truncateDebugOutput(text: string, maxBytes: number): string {
  if (utf8ByteLength(text) <= maxBytes) return text;
  const lines = text.split(/(?<=\n)/);
  if (lines.length === 1) return fitLine(text, maxBytes, true) ?? '';
  const omitted = `${DEBUG_OUTPUT_TRUNCATION_MARK}\n`;
  const omittedBytes = utf8ByteLength(omitted);
  const tail: string[] = [];
  let tailBytes = 0;
  let tailStart = lines.length;
  while (tailStart > 1) {
    const fitted = fitLine(lines[tailStart - 1]!, Math.floor(maxBytes / 2) - tailBytes, tailStart === lines.length);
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
    const fitted = fitLine(lines[headEnd]!, maxBytes - tailBytes - headBytes - reserve, false);
    if (fitted === null) break;
    head.push(fitted);
    headBytes += utf8ByteLength(fitted);
    headEnd += 1;
    if (fitted !== lines[headEnd - 1]) break;
  }
  return [...head, ...(headEnd < tailStart ? [omitted] : []), ...tail].join('');
}
