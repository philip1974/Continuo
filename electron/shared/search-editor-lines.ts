/*---------------------------------------------------------------------------------------------
 *  elideSearchLine Ported from microsoft/vscode src/vs/workbench/services/search/common/search.ts
 *  (TextSearchMatch 的单行预览截取:SEARCH_ELIDED_PREFIX / SEARCH_ELIDED_SUFFIX / SEARCH_ELIDED_MIN_LEN)
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See https://github.com/microsoft/vscode/blob/main/LICENSE.txt
 *--------------------------------------------------------------------------------------------*/
// 搜索编辑器(VSCode Search Editor)要的「整行」结果:命中行的文本(VSCode previewOptions { matchLines: 1, charsPerLine: 1000 }:
// 行太长时按命中位置截取,被跳过的部分写成「⟪ N characters skipped ⟫」,搜索编辑器据此换算列号)与命中前后的上下文行
//(VSCode surroundingContext,ripgrep --before/--after-context)。main worker(磁盘文件,整读 / 流式分块)与 renderer
//(已打开编辑器的内存内容)共用同一实现。纯函数,无 node 依赖。BDD: src/__tests__/search-editor/

import type { SearchMatch } from './workspace-search';
import { countSearchLines, searchLineBreakAt } from './search-line-break';

/** 命中行预览的字符数(VSCode 搜索编辑器 previewOptions.charsPerLine)。 */
export const SEARCH_EDITOR_CHARS_PER_LINE = 1000;
/** 上下文行数上限(VSCode 不设上限;这里限制结果体积:每个命中至多带 2 × 该值行)。 */
export const SEARCH_CONTEXT_LINES_MAX = 20;
const SEARCH_ELIDED_PREFIX = '⟪ ';
const SEARCH_ELIDED_SUFFIX = ' characters skipped ⟫';
const SEARCH_ELIDED_MIN_LEN = (SEARCH_ELIDED_PREFIX.length + SEARCH_ELIDED_SUFFIX.length + 5) * 2;

/** 每文件命中数上限(= workspace-search SEARCH_MAX_RESULTS_PER_FILE;那边从这里取,免循环引用)。 */
export const SEARCH_EDITOR_MATCHES_PER_FILE = 1_000;
/**
 * 结果行文本长度上限(守卫用),按 elideSearchLine 的最坏情况推:相邻命中间隔不超过 charsPerLine + 2 × charsPerLine / 5 +
 * SEARCH_ELIDED_MIN_LEN 时不写省略标记、原样拼进来,每个命中至多贡献这么多字符(写省略标记的分支更短)。
 */
export const SEARCH_EDITOR_LINE_TEXT_MAX =
  SEARCH_EDITOR_MATCHES_PER_FILE *
  (SEARCH_EDITOR_CHARS_PER_LINE + 2 * Math.floor(SEARCH_EDITOR_CHARS_PER_LINE / 5) + SEARCH_ELIDED_MIN_LEN);

/** 省略标记(搜索编辑器换算列号用;格式改了要同时改 search-editor-serialization 的 ELISION_REGEX)。 */
export function searchElision(skipped: number): string {
  return `${SEARCH_ELIDED_PREFIX}${String(skipped)}${SEARCH_ELIDED_SUFFIX}`;
}

/**
 * 命中行的预览文本(VSCode TextSearchMatch 单行预览,原样照抄):每个命中前留 charsPerLine / 5 个字符、往后取到命中起点 + charsPerLine;
 * 两段之间跳过的部分足够长才写成省略标记,否则原样保留;最后一个命中窗口之后的内容丢弃。ranges 为 0 起的 UTF-16 偏移,按起点升序。
 */
export function elideSearchLine(
  text: string,
  ranges: readonly { readonly start: number }[],
  charsPerLine: number = SEARCH_EDITOR_CHARS_PER_LINE,
): string {
  let result = '';
  let lastEnd = 0;
  const leadingChars = Math.floor(charsPerLine / 5);
  for (const range of ranges) {
    const previewStart = Math.max(range.start - leadingChars, 0);
    const previewEnd = range.start + charsPerLine;
    if (previewStart > lastEnd + leadingChars + SEARCH_ELIDED_MIN_LEN) {
      result += searchElision(previewStart - lastEnd) + text.slice(previewStart, previewEnd);
    } else {
      result += text.slice(lastEnd, previewEnd);
    }
    lastEnd = previewEnd;
  }
  return result;
}

/** 上下文行:超过 charsPerLine 的截断并以省略标记结尾(VSCode 原样给整行;这里限制体积)。 */
function contextLineText(text: string): string {
  return text.length <= SEARCH_EDITOR_CHARS_PER_LINE
    ? text
    : text.slice(0, SEARCH_EDITOR_CHARS_PER_LINE) + searchElision(text.length - SEARCH_EDITOR_CHARS_PER_LINE);
}

export interface SearchLineCollector {
  /**
   * 喂一段文本(整篇,或大文件流式匹配的一块完整行):lineBase = 这段之前已有的行数,matches = 这段里的命中(行号是全文行号)。
   * 按顺序调用;跨块的上下文(前一块末尾的行、下一块开头的行)也能取到。last = 这是全文最后一段:末尾换行之后的空串不算一行
   *(matchSearchText 把它数成一行,但它不是文件里的行,不作上下文)。
   */
  feed(block: string, lineBase: number, matches: readonly SearchMatch[], last?: boolean): void;
  /** 收集到的行(命中行 + 上下文行,行号升序)。 */
  lines(): [number, string][];
}

/** 结果行收集器(contextLines = 命中前后各取几行,0 = 只要命中行)。 */
export function createSearchLineCollector(contextLines: number): SearchLineCollector {
  const context = Math.max(0, Math.min(SEARCH_CONTEXT_LINES_MAX, Math.floor(contextLines)));
  const out = new Map<number, string>();
  /** 最近处理过的至多 context 行(取「命中前」的上下文)。 */
  let ring: { readonly line: number; readonly text: string }[] = [];
  /** 「命中后」的上下文要取到第几行。 */
  let afterUntil = 0;

  const remember = (line: number, text: string): void => {
    if (context === 0) return;
    ring.push({ line, text });
    if (ring.length > context) ring.shift();
  };

  return {
    feed(block, lineBase, matches, last = false) {
      const byLine = new Map<number, { start: number }[]>();
      for (const m of matches) {
        let list = byLine.get(m.line);
        if (!list) byLine.set(m.line, (list = []));
        list.push({ start: m.column - 1 });
      }
      if (byLine.size === 0 && afterUntil <= lineBase) {
        // 没有要取的行:只记下这块的末尾几行(下一块开头若有命中,它们是「命中前」的上下文)
        if (context > 0) ring = lastLines(block, lineBase, context, ring);
        return;
      }
      let lineNo = lineBase;
      let start = 0;
      while (start <= block.length) {
        const [end, next] = searchLineBreakAt(block, start);
        lineNo += 1;
        const text = block.slice(start, end);
        // 末尾换行之后。流式读的最后一段可能就是这个空串(start = 0 但 lineBase > 0):同样不算一行;
        // 只有整篇为空(lineBase = 0 的空串)才是文件的第 1 行
        if (last && start === block.length && (start > 0 || lineBase > 0)) break;
        const ranges = byLine.get(lineNo);
        if (ranges) {
          ranges.sort((a, b) => a.start - b.start);
          out.set(lineNo, elideSearchLine(text, ranges));
          for (const r of ring) if (r.line >= lineNo - context && !out.has(r.line)) out.set(r.line, contextLineText(r.text));
          afterUntil = Math.max(afterUntil, lineNo + context);
        } else if (lineNo <= afterUntil && !out.has(lineNo)) {
          out.set(lineNo, contextLineText(text));
        }
        remember(lineNo, text);
        start = next;
      }
    },
    lines() {
      return [...out.entries()].sort((a, b) => a[0] - b[0]);
    },
  };
}

/** block 的末尾 n 行(并入 prev 里更早的行,总数至多 n);行切分同 matchSearchText(`\r\n` / `\r` / `\n`)。 */
function lastLines(
  block: string,
  lineBase: number,
  n: number,
  prev: readonly { readonly line: number; readonly text: string }[],
): { line: number; text: string }[] {
  const total = countSearchLines(block);
  const tail: { line: number; text: string }[] = [];
  let end = block.length; // 当前行的结尾(不含)
  for (let k = 0; k < n && k < total; k += 1) {
    let brk = end - 1; // 本行之前的换行(-1 = 本行是第一行)
    while (brk >= 0 && block.charCodeAt(brk) !== 10 && block.charCodeAt(brk) !== 13) brk -= 1;
    tail.unshift({ line: lineBase + total - k, text: block.slice(brk + 1, end) });
    end = brk > 0 && block.charCodeAt(brk) === 10 && block.charCodeAt(brk - 1) === 13 ? brk - 1 : brk;
  }
  return [...prev, ...tail].slice(-n);
}

/** 整篇文本的结果行(renderer 搜已打开编辑器、main 整读的小文件用)。 */
export function collectSearchEditorLines(text: string, matches: readonly SearchMatch[], contextLines: number): [number, string][] {
  const c = createSearchLineCollector(contextLines);
  c.feed(text, 0, matches, true);
  return c.lines();
}
