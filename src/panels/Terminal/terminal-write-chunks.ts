// 发往终端的数据按 terminal:write 单次上限切块(「在终端中运行所选文本」与终端里的粘贴 / 输入共用)。
import { TERMINAL_WRITE_MAX_BYTES } from '../../../electron/shared/terminal-session-limits';
import { utf8BytesExceed } from '../../../electron/shared/utf8-byte-length';

const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';

/**
 * 把发往终端的数据切成按顺序写入的块,每块 UTF-8 字节数 ≤ maxBytes(terminal:write 单次上限):只在码点边界切(代理对
 * 不拆开,否则两半各编码成 U+FFFD),bracketed paste 标记整体留在一块里。不超限 → 原样一块。
 */
export function chunkTerminalWrite(data: string, maxBytes: number = TERMINAL_WRITE_MAX_BYTES): string[] {
  if (!utf8BytesExceed(data, maxBytes)) return [data];
  const chunks: string[] = [];
  let start = 0;
  let bytes = 0;
  for (let i = 0; i < data.length; ) {
    const c = data.charCodeAt(i);
    let units = 1;
    let size: number;
    if (c === 0x1b && (data.startsWith(PASTE_START, i) || data.startsWith(PASTE_END, i))) {
      units = PASTE_START.length;
      size = units;
    } else if (c < 0x80) size = 1;
    else if (c < 0x800) size = 2;
    else if (c >= 0xd800 && c <= 0xdbff && (data.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      units = 2;
      size = 4;
    } else size = 3; // 其它 BMP 字符;lone surrogate 同 main 按 U+FFFD 计
    if (bytes + size > maxBytes && i > start) {
      chunks.push(data.slice(start, i));
      start = i;
      bytes = 0;
    }
    bytes += size;
    i += units;
  }
  chunks.push(data.slice(start));
  return chunks;
}
