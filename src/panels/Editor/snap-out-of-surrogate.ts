import type { Text } from '@codemirror/state';

/**
 * 位置落在代理对(emoji 等)中间 → 退到该字符之前(VSCode TextModel.validatePosition)。按 UTF-16 列 / 偏移算出的光标
 *(跨行沿用列、按码点报列号的工具、上次会话的偏移)都会落进去,之后输入把它拆成两个孤立代理,文件按 UTF-8 存不下。
 */
export function snapOutOfSurrogate(doc: Text, pos: number): number {
  if (pos <= 0 || pos >= doc.length) return pos;
  const line = doc.lineAt(pos);
  return line.from + snapColumnOutOfSurrogate(line.text, pos - line.from);
}

/** 行内偏移版本(行文本 + 0 起偏移):偏移落在代理对中间 → 减 1。 */
export function snapColumnOutOfSurrogate(text: string, offset: number): number {
  if (offset <= 0 || offset >= text.length) return offset;
  const hi = text.charCodeAt(offset - 1);
  const lo = text.charCodeAt(offset);
  return hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff ? offset - 1 : offset;
}
