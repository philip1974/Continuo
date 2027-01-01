import { Fragment, type ReactNode } from 'react';
import { PICKER_MATCH_CLASS_NAME } from './picker-row';
import { revealInvisibleChars } from '@/lib/untrusted-text';

/**
 * 把 text 里命中的字符包成 <mark>(连续下标合成一段)。indices 是升序的命中下标,按 offset 换算到 text 内
 *(text 是匹配源 [offset, offset + text.length) 那一段,如命令的分类 / 标题、文件的目录 / 文件名);落在段外的忽略。
 * 只换样式,文字内容与顺序不变 —— 行的读屏名称照旧连贯。
 */
export function highlightMatches(raw: string, indices: readonly number[] | null, offset = 0): ReactNode {
  // 双向控制 / 零宽字符可见化(等长替换,下标不变;Quick Open 的文件名 / 目录、命令、符号都经这里显示)
  const text = revealInvisibleChars(raw);
  if (!indices || indices.length === 0) return text;
  const parts: ReactNode[] = [];
  let pos = 0;
  let i = 0;
  while (i < indices.length) {
    const start = indices[i]! - offset;
    if (start < 0 || start >= text.length) {
      i++;
      continue;
    }
    let end = start + 1;
    while (i + 1 < indices.length && indices[i + 1]! - offset === end && end < text.length) {
      i++;
      end++;
    }
    i++;
    // 匹配按 UTF-16 码元(同 VSCode),下标可落在代理对一半:段边界扩到完整码点,不把 emoji 劈成两个孤立代理(显示成乱码)
    let from = isLowSurrogate(text, start) && isHighSurrogate(text, start - 1) ? start - 1 : start;
    if (isHighSurrogate(text, end - 1) && isLowSurrogate(text, end)) end++;
    from = Math.max(from, pos);
    if (from >= end) continue;
    if (from > pos) parts.push(text.slice(pos, from));
    parts.push(
      <mark key={from} className={PICKER_MATCH_CLASS_NAME}>
        {text.slice(from, end)}
      </mark>,
    );
    pos = end;
  }
  if (parts.length === 0) return text;
  if (pos < text.length) parts.push(text.slice(pos));
  return <Fragment>{parts}</Fragment>;
}

const isHighSurrogate = (text: string, i: number): boolean => i >= 0 && (text.charCodeAt(i) & 0xfc00) === 0xd800;
const isLowSurrogate = (text: string, i: number): boolean => i < text.length && (text.charCodeAt(i) & 0xfc00) === 0xdc00;
