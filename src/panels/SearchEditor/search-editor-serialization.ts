/*---------------------------------------------------------------------------------------------
 *  Ported from microsoft/vscode:
 *  - src/vs/workbench/contrib/searchEditor/browser/searchEditorSerialization.ts(serializeSearchConfiguration /
 *    extractSearchQueryFromLines / defaultSearchConfig / parseSerializedSearchEditor / matchesToSearchResultFormat /
 *    serializeSearchResultForEditor / flattenSearchResultSerializations)
 *  - src/vs/workbench/contrib/searchEditor/browser/searchEditor.ts(RESULT_LINE_REGEX / FILE_LINE_REGEX / findNextRange /
 *    findPrevRange)、searchEditorInput.ts(getName / suggestFileName)
 *  - extensions/search-result/src/extension.ts(parseSearchResults / provideDefinition 的位置换算、ELISION_REGEX、relativePathToUri 的
 *    无标题路径)
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See https://github.com/microsoft/vscode/blob/main/LICENSE.txt
 *--------------------------------------------------------------------------------------------*/
// 搜索编辑器(VSCode Search Editor)的 `.code-search` 文本格式:`# Query:` 等头部 + 空行 + 「N results - M files」摘要 +
// 按文件分组的结果(`路径:` 行,命中行 `  12: 文本`,上下文行 `  11  文本`,不相邻的行之间空一行)。与 VSCode 互通:
// 这里写出的文件 VSCode 能打开,VSCode 存的文件这里能打开。另含结果文本 → 文件位置的换算(双击 / ⌘ 单击跳转)、
// 命中高亮区间(按查询在命中行上重算)、F4 上 / 下一个命中、tab 标题与另存为建议文件名。纯函数。BDD: src/__tests__/search-editor/

import { compareSearchPaths } from '../../../electron/shared/compare-file-names';
import { buildSearchRegExp } from '../../../electron/shared/workspace-search';
import { isAbsolutePath, joinPath } from '@/lib/path-cross';
import { searchEditorUntitledNumberOf, untitledNumberOf } from '../../../electron/shared/untitled';
import { sliceCodeUnits } from '../../../electron/shared/slice-code-units';

export const SEARCH_EDITOR_EXT = '.code-search';

/** VSCode SearchConfiguration(去掉 notebook 选项)。onlyOpenEditors 只为读写往返保留,搜索时不使用。 */
export interface SearchEditorConfig {
  readonly query: string;
  readonly filesToInclude: string;
  readonly filesToExclude: string;
  readonly contextLines: number;
  readonly matchWholeWord: boolean;
  readonly isCaseSensitive: boolean;
  readonly isRegexp: boolean;
  readonly useExcludeSettingsAndIgnoreFiles: boolean;
  readonly showIncludesExcludes: boolean;
  readonly onlyOpenEditors: boolean;
}

// Using \r\n on Windows inserts an extra newline between results.(VSCode 同:一律 \n)
const LINE_DELIMITER = '\n';

export const defaultSearchConfig = (): SearchEditorConfig => ({
  query: '',
  filesToInclude: '',
  filesToExclude: '',
  isRegexp: false,
  isCaseSensitive: false,
  useExcludeSettingsAndIgnoreFiles: true,
  matchWholeWord: false,
  contextLines: 0,
  showIncludesExcludes: false,
  onlyOpenEditors: false,
});

export function serializeSearchConfiguration(config: Partial<SearchEditorConfig>): string {
  const escapeNewlines = (str: string) => str.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
  const flags = [
    config.isCaseSensitive && 'CaseSensitive',
    config.matchWholeWord && 'WordMatch',
    config.isRegexp && 'RegExp',
    config.onlyOpenEditors && 'OpenEditors',
    config.useExcludeSettingsAndIgnoreFiles === false && 'IgnoreExcludeSettings',
  ].filter((f): f is string => typeof f === 'string');
  const lines: (string | false | undefined)[] = [
    `# Query: ${escapeNewlines(config.query ?? '')}`,
    // VSCode 同:只有 OpenEditors 时不写 Flags 行
    (config.isCaseSensitive || config.matchWholeWord || config.isRegexp || config.useExcludeSettingsAndIgnoreFiles === false) &&
      `# Flags: ${flags.join(' ')}`,
    config.filesToInclude ? `# Including: ${config.filesToInclude}` : undefined,
    config.filesToExclude ? `# Excluding: ${config.filesToExclude}` : undefined,
    config.contextLines ? `# ContextLines: ${String(config.contextLines)}` : undefined,
    '',
  ];
  return lines.filter((l): l is string => typeof l === 'string').join(LINE_DELIMITER);
}

/** 查询串里的反斜杠没有转义(VSCode 同一报错:「All backslashes in Query string must be escaped (\\)」)。 */
export class SearchEditorQueryEscapeError extends Error {}

function unescapeNewlines(str: string): string {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '\\') {
      i++;
      const escaped = str[i];
      if (escaped === 'n') out += '\n';
      else if (escaped === '\\') out += '\\';
      else throw new SearchEditorQueryEscapeError('All backslashes in Query string must be escaped (\\\\)');
    } else {
      out += str[i];
    }
  }
  return out;
}

const PARSE_YML = /^# ([^:]*): (.*)$/;

/** 头部行 → 配置;查询串转义非法 → 抛 SearchEditorQueryEscapeError(VSCode 同)。 */
export function extractSearchQueryFromLines(lines: readonly string[]): SearchEditorConfig {
  const query = { ...defaultSearchConfig() } as { -readonly [K in keyof SearchEditorConfig]: SearchEditorConfig[K] };
  for (const line of lines) {
    const parsed = PARSE_YML.exec(line);
    if (!parsed) continue;
    const [, key, value] = parsed as unknown as [string, string, string];
    switch (key) {
      case 'Query':
        query.query = unescapeNewlines(value);
        break;
      case 'Including':
        query.filesToInclude = value;
        break;
      case 'Excluding':
        query.filesToExclude = value;
        break;
      case 'ContextLines':
        query.contextLines = +value;
        break;
      case 'Flags':
        query.isRegexp = value.includes('RegExp');
        query.isCaseSensitive = value.includes('CaseSensitive');
        query.useExcludeSettingsAndIgnoreFiles = !value.includes('IgnoreExcludeSettings');
        query.matchWholeWord = value.includes('WordMatch');
        query.onlyOpenEditors = value.includes('OpenEditors');
    }
  }
  query.showIncludesExcludes = !!(query.filesToInclude || query.filesToExclude || !query.useExcludeSettingsAndIgnoreFiles);
  return query;
}

/** `.code-search` 全文 → 头部配置 + 结果文本(头部到第一个空行为止;VSCode parseSerializedSearchEditor)。 */
export function parseSerializedSearchEditor(text: string): { config: SearchEditorConfig; text: string } {
  const headerLines: string[] = [];
  const bodyLines: string[] = [];
  let inHeader = true;
  for (const line of text.split(/\r?\n/g)) {
    if (inHeader) {
      headerLines.push(line);
      if (line === '') inHeader = false;
    } else {
      bodyLines.push(line);
    }
  }
  return { config: extractSearchQueryFromLines(headerLines), text: bodyLines.join('\n') };
}

/** 搜索编辑器 tab 内容 → 配置 + 结果区文本(查询串转义非法 → 默认配置,结果照常;结果视图与状态栏共用)。 */
export function parseSearchEditorContent(content: string): { config: SearchEditorConfig; text: string } {
  try {
    return parseSerializedSearchEditor(content);
  } catch {
    const end = content.indexOf('\n\n');
    return { config: defaultSearchConfig(), text: end < 0 ? '' : content.slice(end + 2) };
  }
}

/** 存盘文本 = 头部 + 空行 + 结果(VSCode SearchEditorInput.serializeForDisk)。 */
export function serializeSearchEditor(config: Partial<SearchEditorConfig>, resultsText: string): string {
  return `${serializeSearchConfiguration(config)}\n${resultsText}`;
}

// ── 结果 → 文本 ───────────────────────────────────────────────────────────────

/**
 * 一个文件的结果:label = 文件行显示的路径(相对工作区根;根外的已打开文件 = 绝对路径,无标题 = `/Untitled-N`,见
 * searchEditorFileLabel);relPath = 排序键,同搜索视图结果的 relPath(`/` 分隔;无标题 = `untitled:Untitled-N`,见 openEditorRelPath);
 * outsideRoot = 不在工作区根下(排在工作区结果之后);lines = 命中行与上下文行的文本(行号 1 起)。
 */
export interface SearchEditorFileResult {
  readonly label: string;
  readonly relPath: string;
  readonly outsideRoot?: true;
  readonly matches: readonly { readonly line: number; readonly column: number }[];
  readonly lines: ReadonlyMap<number, string>;
}

/** 摘要行文案(调用方按界面语言给;VSCode 同为本地化文本)。 */
export interface SearchEditorSummaryText {
  readonly results: (count: number) => string;
  readonly files: (count: number) => string;
  readonly noResults: string;
  readonly limitHit: string;
}

function matchesToSearchResultFormat(file: SearchEditorFileResult): string[] {
  const sortedMatches = [...file.matches].sort((a, b) => a.line - b.line || a.column - b.column);
  const longestLineNumber = String(sortedMatches[sortedMatches.length - 1]?.line ?? 0).length;
  const matchLines = new Set(sortedMatches.map((m) => m.line));
  const text: string[] = [`${file.label}:`];
  const context: { line: string; lineNumber: number }[] = [];
  for (const [lineNumber, line] of file.lines) if (!matchLines.has(lineNumber)) context.push({ line, lineNumber });
  context.sort((a, b) => a.lineNumber - b.lineNumber);

  let lastLine: number | undefined;
  const seenLines = new Set<number>();
  for (const match of sortedMatches) {
    if (seenLines.has(match.line)) continue;
    while (context.length && context[0]!.lineNumber < match.line) {
      const { line, lineNumber } = context.shift()!;
      if (lastLine !== undefined && lineNumber !== lastLine + 1) text.push('');
      text.push(`  ${' '.repeat(longestLineNumber - String(lineNumber).length)}${String(lineNumber)}  ${line}`);
      lastLine = lineNumber;
    }
    seenLines.add(match.line);
    const lineNumber = String(match.line);
    text.push(`  ${' '.repeat(longestLineNumber - lineNumber.length)}${lineNumber}: ${file.lines.get(match.line) ?? ''}`);
    lastLine = match.line;
  }
  // VSCode 同:命中之后的上下文行不补齐行号宽度、不按间断空行
  while (context.length) {
    const { line, lineNumber } = context.shift()!;
    text.push(`  ${String(lineNumber)}  ${line}`);
  }
  return text;
}

/**
 * 结果 → 搜索编辑器文本(VSCode serializeSearchResultForEditor):摘要行(「N results - M files」/「No Results」,结果被截断时另起一行
 * 提示)+ 空行 + 各文件块(文件按路径排序,工作区根外的排在后面 —— VSCode 遍历 folderMatches(),「其他文件」在工作区文件夹之后;
 * 块后空一行)。排序按 relPath 而非标签,与搜索视图同序(VSCode 两者共用 searchMatchComparer;Windows 根外标签是 `\` 分隔的
 * 绝对路径,按标签会被 `/` 分段的比较当成一个文件名)。
 */
export function serializeSearchResultForEditor(
  files: readonly SearchEditorFileResult[],
  summary: SearchEditorSummaryText,
  limitHit: boolean,
): string {
  let count = 0;
  for (const f of files) count += f.matches.length;
  const info = [count ? `${summary.results(count)} - ${summary.files(files.length)}` : summary.noResults];
  if (limitHit) info.push(summary.limitHit);
  info.push('');
  const text: string[] = [];
  const outside = (f: SearchEditorFileResult) => Number(f.outsideRoot === true);
  for (const file of [...files].sort((a, b) => outside(a) - outside(b) || compareSearchPaths(a.relPath, b.relPath))) {
    if (file.matches.length === 0) continue;
    text.push(...matchesToSearchResultFormat(file), '');
  }
  return info.concat(text).join(LINE_DELIMITER);
}

// ── 文本 → 位置 / 高亮 ────────────────────────────────────────────────────────

export const RESULT_LINE_REGEX = /^(\s+)(\d+)(: | {2})(\s*)(.*)$/;
export const FILE_LINE_REGEX = /^(\S.*):$/;
const ELISION_REGEX = /⟪ ([0-9]+) characters skipped ⟫/g;

/** 结果行的元信息:行号(1 起)、是不是命中行、正文起点(行内偏移)。不是结果行 → null。 */
export function parseResultLine(line: string): { line: number; isMatch: boolean; textStart: number } | null {
  const m = RESULT_LINE_REGEX.exec(line);
  if (!m) return null;
  const [, indentation, lineNumber, separator] = m as unknown as [string, string, string, string];
  return { line: +lineNumber, isMatch: separator === ': ', textStart: (indentation + lineNumber + separator).length };
}

/** 结果文本第 lineIndex 行(0 起)所属文件行的路径(向上找最近的文件行);找不到 → null。 */
function fileLabelAbove(lines: readonly string[], lineIndex: number): string | null {
  for (let i = lineIndex; i >= 0; i--) {
    const f = FILE_LINE_REGEX.exec(lines[i]!);
    if (f) return f[1]!;
  }
  return null;
}

/** 无标题编辑器的文件行路径(VSCode search-result 扩展 relativePathToUri 按它认回 `untitled:` 资源)。 */
const UNTITLED_LABEL_REGEX = /^[\\/]Untitled-\d*$/;

/**
 * 搜索结果文件 → 文件行显示的路径(VSCode labelService.getUriLabel(resource, { relative: true })):工作区根下 = 相对路径;根外的
 * 已打开文件 = 绝对路径(不缩写 `~`,同 tab 悬停提示);无标题 `untitled:Untitled-N` = `/Untitled-N`(VSCode untitled 资源的路径标签)。
 */
export function searchEditorFileLabel(file: { readonly path: string; readonly relPath: string; readonly outsideRoot?: true }): string {
  if (file.outsideRoot !== true) return file.relPath;
  const n = untitledNumberOf(file.path);
  return n === null ? file.path : `/Untitled-${String(n)}`;
}

/**
 * 文件行的路径 → 打开目标(VSCode relativePathToUri 的单根部分:`/Untitled-N` → 无标题 `untitled:Untitled-N`;绝对路径原样,
 * 否则相对工作区根;`~/` 等不支持 → null)。
 */
function resolveLabel(label: string, root: string | null): string | null {
  if (UNTITLED_LABEL_REGEX.test(label)) return `untitled:${label.slice(1)}`;
  if (isAbsolutePath(label)) return label;
  if (root === null || label.startsWith('~/')) return null;
  return joinPath(root, label);
}

export interface SearchEditorLocation {
  readonly path: string;
  /** 1 起;文件行 → 无(打开文件)。 */
  readonly line?: number;
  readonly column?: number;
}

/**
 * 结果文本里某一处(行 0 起、行内偏移 0 起)→ 文件位置(VSCode search-result 扩展的 provideDefinition):文件行 → 该文件;
 * 结果行 → 对应源文件行,列 = 点在正文里的偏移(跨过省略标记时加上被跳过的字符数);点在行号前缀上 → 同 VSCode 按偏移算列。
 */
export function searchEditorLocationAt(
  resultsText: string,
  lineIndex: number,
  offset: number,
  root: string | null,
): SearchEditorLocation | null {
  const lines = resultsText.split('\n');
  const line = lines[lineIndex];
  if (line === undefined) return null;
  const label = fileLabelAbove(lines, lineIndex);
  if (label === null) return null;
  const path = resolveLabel(label, root);
  if (path === null) return null;
  if (FILE_LINE_REGEX.test(line)) return { path };
  const parsed = parseResultLine(line);
  // 行号 0(手改结果文本 / 加载的 .code-search):不定位(VSCode search-result 扩展 new Position(-1) 抛错、什么都不做)。此前打开时
  // 夹取沿用「转到行」≤ 0 从文末倒数,跳到末行
  if (parsed === null || parsed.line < 1) return null;
  const targetLine = parsed.line;
  // 正文分段(被省略标记隔开);每段的源偏移起点
  const segments: { from: number; to: number; source: number }[] = [];
  let lastEnd = parsed.textStart;
  let sourceOffset = 0;
  ELISION_REGEX.lastIndex = parsed.textStart;
  for (let m = ELISION_REGEX.exec(line); m !== null; m = ELISION_REGEX.exec(line)) {
    segments.push({ from: lastEnd, to: ELISION_REGEX.lastIndex - m[0].length, source: sourceOffset });
    sourceOffset += ELISION_REGEX.lastIndex - lastEnd - m[0].length + Number(m[1]);
    lastEnd = ELISION_REGEX.lastIndex;
  }
  if (lastEnd < line.length) segments.push({ from: lastEnd, to: line.length, source: sourceOffset });
  // 行号前缀:VSCode convenienceLocation(偏移原样当列)
  segments.push({ from: 0, to: parsed.textStart - 1, source: 0 });
  const seg = segments.find((s) => offset >= s.from && offset <= s.to);
  if (!seg) return null;
  return { path, line: targetLine, column: seg.source + (offset - seg.from) + 1 };
}

/**
 * 正则里有「带量词的分组,其内部又含量词或 `|`」(`(a+)+`、`(a|aa)*`、`(\\w*)*` …:指数回溯的常见形状)。保守判定:
 * 宁可多判(只是不重算高亮)。转义与字符类里的符号不算。
 */
export function hasNestedQuantifier(pattern: string): boolean {
  return regexBacktrackingProfile(pattern).nested;
}

/**
 * 正则的回溯形状(保守的静态估计;转义与字符类里的符号不算):
 * - nested:带量词的分组内部又含量词或 `|`;
 * - optionalGroups:内部含量词的可选分组(`(a+)?`)个数 —— 串联起来同样指数回溯;
 * - unbounded:无界量词(`*`、`+`、`{n,}` / `{n,m}`)个数 —— 不命中时的回溯次幂。
 */
export function regexBacktrackingProfile(pattern: string): { nested: boolean; optionalGroups: number; unbounded: number } {
  const stack: boolean[] = []; // 各层未闭合分组:内部是否已见量词 / `|`
  let inClass = false;
  let nested = false;
  let optionalGroups = 0;
  let unbounded = 0;
  const mark = (): void => {
    if (stack.length > 0) stack[stack.length - 1] = true;
  };
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i]!;
    if (c === '\\') i += 1;
    else if (inClass) inClass = c !== ']';
    else if (c === '[') inClass = true;
    else if (c === '(') stack.push(false);
    else if (c === ')') {
      const inner = stack.pop() ?? false;
      const next = pattern[i + 1];
      const quantified = next === '*' || next === '+' || next === '{';
      if (inner && quantified) nested = true;
      if (inner && next === '?') optionalGroups += 1;
      if (inner || quantified) mark();
    } else if (c === '*' || c === '+') {
      unbounded += 1;
      mark();
    } else if (c === '{') {
      const close = pattern.indexOf('}', i);
      if (close > i && pattern.slice(i, close).includes(',')) unbounded += 1;
      mark();
    } else if (c === '|') mark();
  }
  return { nested, optionalGroups, unbounded };
}

/** 一行结果上重算高亮的回溯步数估计上限(超过的行不算;约对应 1 秒以内)。 */
const HIGHLIGHT_LINE_STEPS_MAX = 1e7;
/** 一次重算高亮的总时间预算(超过后余下的行不算)。 */
const HIGHLIGHT_BUDGET_MS = 250;

/** k 个无界量词对 n 个字符不命中时的回溯步数量级:n^k / k!。 */
function backtrackingSteps(n: number, k: number): number {
  let steps = 1;
  for (let i = 1; i <= k; i += 1) steps = (steps * n) / i;
  return steps;
}

/** 命中高亮区间(结果文本内的绝对偏移,升序):按查询在每个命中行的正文上重算(省略标记内的不算)。查询无效 → 空。 */
export function searchEditorMatchRanges(resultsText: string, config: SearchEditorConfig): { from: number; to: number }[] {
  if (config.query === '') return [];
  // 查询来自文件头(工作区内容),重算在界面线程、打开文件即跑:嵌套量词的正则(`(a+)+$`)对几十个字符的行就指数回溯、
  // 冻结界面 → 这类查询不重算高亮(结果文本照常显示)
  // 其余写法(`a*a*a*a*a*b`:多项式回溯)按行长估步数,超限的行不算;再加总时间预算兜底。正常正则每行微秒级,不受影响
  const profile = config.isRegexp ? regexBacktrackingProfile(config.query) : { nested: false, optionalGroups: 0, unbounded: 0 };
  if (profile.nested || profile.optionalGroups >= 3) return [];
  const started = performance.now();
  let regex: RegExp;
  try {
    regex = buildSearchRegExp({
      pattern: config.query,
      isRegex: config.isRegexp,
      matchCase: config.isCaseSensitive,
      wholeWord: config.matchWholeWord,
    });
  } catch {
    return [];
  }
  const ranges: { from: number; to: number }[] = [];
  let lineStart = 0;
  let inFile = false;
  for (const line of resultsText.split('\n')) {
    if (FILE_LINE_REGEX.test(line)) inFile = true;
    const parsed = inFile ? parseResultLine(line) : null;
    if (parsed?.isMatch) {
      if (performance.now() - started > HIGHLIGHT_BUDGET_MS) break;
      const body = line.slice(parsed.textStart);
      const risky = profile.unbounded >= 3 && backtrackingSteps(body.length, profile.unbounded) > HIGHLIGHT_LINE_STEPS_MAX;
      const elided: { from: number; to: number }[] = [];
      ELISION_REGEX.lastIndex = 0;
      for (let e = ELISION_REGEX.exec(body); e !== null; e = ELISION_REGEX.exec(body)) elided.push({ from: e.index, to: ELISION_REGEX.lastIndex });
      regex.lastIndex = 0;
      for (let m = risky ? null : regex.exec(body); m !== null; m = regex.exec(body)) {
        if (m[0].length === 0) {
          // `u` 模式下按码点前进(同 matchSearchText:落在代理对中间会被退回原处)
          const c = body.charCodeAt(m.index);
          regex.lastIndex = m.index + (c >= 0xd800 && c <= 0xdbff && m.index + 1 < body.length ? 2 : 1);
          continue;
        }
        const from = m.index;
        const to = from + m[0].length;
        if (elided.some((e) => from < e.to && to > e.from)) continue;
        ranges.push({ from: lineStart + parsed.textStart + from, to: lineStart + parsed.textStart + to });
      }
    }
    lineStart += line.length + 1;
  }
  return ranges;
}

export type SearchEditorMarkKind = 'file' | 'match-prefix' | 'context-prefix' | 'match';

/**
 * 结果文本的着色区间(文档序,不重叠):文件行(VSCode search-result 语法 meta.path.search)、命中行 / 上下文行的行号前缀
 *(命中行加粗、上下文行淡化,VSCode search-result 扩展的装饰)与命中(matchRanges)。
 */
export function searchEditorMarks(
  resultsText: string,
  matchRanges: readonly { from: number; to: number }[],
): { from: number; to: number; kind: SearchEditorMarkKind }[] {
  const marks: { from: number; to: number; kind: SearchEditorMarkKind }[] = [];
  let lineStart = 0;
  let m = 0;
  let inFile = false;
  for (const line of resultsText.split('\n')) {
    const lineEnd = lineStart + line.length;
    if (FILE_LINE_REGEX.test(line)) {
      inFile = true;
      if (line.length > 0) marks.push({ from: lineStart, to: lineEnd, kind: 'file' });
    } else {
      const parsed = inFile ? parseResultLine(line) : null;
      if (parsed) {
        marks.push({ from: lineStart, to: lineStart + parsed.textStart, kind: parsed.isMatch ? 'match-prefix' : 'context-prefix' });
      }
    }
    while (m < matchRanges.length && matchRanges[m]!.from < lineEnd + 1) {
      const r = matchRanges[m]!;
      if (r.from >= lineStart) marks.push({ from: r.from, to: r.to, kind: 'match' });
      m += 1;
    }
    lineStart = lineEnd + 1;
  }
  return marks;
}

/** F4 / ⇧F4(VSCode findNextRange / findPrevRange):光标之后 / 之前的第一个命中,到头循环。 */
export function nextMatchRange<T extends { from: number }>(ranges: readonly T[], pos: number, reverse: boolean): T | null {
  if (ranges.length === 0) return null;
  if (!reverse) return ranges.find((r) => pos < r.from) ?? ranges[0]!;
  for (let i = ranges.length - 1; i >= 0; i--) if (ranges[i]!.from < pos) return ranges[i]!;
  return ranges[ranges.length - 1]!;
}

// ── 标题 / 文件名 ─────────────────────────────────────────────────────────────

/** 头部的查询串(标题用;不完整 / 转义非法 → 原样)。 */
export function searchEditorQueryOf(content: string): string {
  const end = content.indexOf('\n\n');
  const header = (end < 0 ? content : content.slice(0, end)).split(/\r?\n/);
  for (const line of header) {
    if (!line.startsWith('# Query: ')) continue;
    const raw = line.slice('# Query: '.length);
    try {
      return unescapeNewlines(raw);
    } catch {
      return raw;
    }
  }
  return '';
}

/**
 * tab 标题里冒号后的部分(VSCode SearchEditorInput.getName):已存盘 → 文件名去掉 `.code-search`;未保存 → 查询串去首尾空白、
 * 超过 12 个字符截成 9 个加「...」;没有查询 → null(标题只写「搜索」)。
 */
export function searchEditorTitleDetail(fileName: string | null, content: string): string | null {
  if (fileName !== null) return fileName.endsWith(SEARCH_EDITOR_EXT) ? fileName.slice(0, -SEARCH_EDITOR_EXT.length) : fileName;
  const query = searchEditorQueryOf(content).trim();
  if (!query) return null;
  const maxLength = 12;
  return query.length < maxLength ? query : `${sliceCodeUnits(query, maxLength - 3)}...`; // 不切开代理对
}

/** 另存为的建议文件名(VSCode SearchEditorInput.suggestFileName)。 */
export function searchEditorSuggestedFileName(content: string): string {
  return (searchEditorQueryOf(content).replace(/[^\w \-_]+/g, '_') || 'Search') + SEARCH_EDITOR_EXT;
}

/** 路径是 `.code-search` 文件(打开即为搜索编辑器;VSCode 按扩展名注册编辑器)。 */
export function isSearchEditorFilePath(path: string): boolean {
  return path.endsWith(SEARCH_EDITOR_EXT);
}

/** tab 显示为搜索编辑器:未保存的(`untitled:Search-N`)或 `.code-search` 文件。 */
export function isSearchEditorTabPath(path: string): boolean {
  return searchEditorUntitledNumberOf(path) !== null || isSearchEditorFilePath(path);
}
