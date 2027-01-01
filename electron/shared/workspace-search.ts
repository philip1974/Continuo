// 工作区文本搜索(在文件中查找 ⇧⌘F,对齐 VSCode Search 视图)的跨进程契约:通道、上限、结果形态、查询 → 正则、
// 包含 / 排除 glob。纯函数,无 node / zod 依赖:main(worker 引擎 / IPC)、preload(推送守卫)、renderer 共用。
// BDD: src/__tests__/workspace-search/

import { SEARCH_CONTEXT_LINES_MAX, SEARCH_EDITOR_LINE_TEXT_MAX, SEARCH_EDITOR_MATCHES_PER_FILE } from './search-editor-lines';
import { searchLineBreakAt } from './search-line-break';

export const SEARCH_CHANNELS = {
  /**
   * renderer → main(invoke,入参带 `root` = renderer 当前的工作区根):发起搜索;同一 webContents 的在途搜索被取消。
   * root 与本窗口登记的根不符(换根后 window:notify-root 尚未到达 / 从「未打开文件夹」首次打开)→ SEARCH_START_STALE,
   * 不搜(renderer 稍后重试)。搜索只用 main 登记的根,入参只用于比对,renderer 不能借此指定任意目录。
   */
  START: 'search:start',
  /** renderer → main(invoke):取消该 searchId(已结束 / 不是当前搜索 → no-op)。 */
  CANCEL: 'search:cancel',
  /** main → renderer:分批结果 / 结束 / 失败(带 searchId)。 */
  EVENT: 'search:event',
} as const;

/** 总结果上限(超出停止搜索并标记 limitHit;= VSCode search.maxResults 默认 DEFAULT_MAX_SEARCH_RESULTS)。 */
export const SEARCH_MAX_RESULTS = 20_000;
/** 单文件结果上限(超出该文件标记 truncated,继续搜下一个文件)。 */
export const SEARCH_MAX_RESULTS_PER_FILE = SEARCH_EDITOR_MATCHES_PER_FILE;
/**
 * 只搜不超过该大小的文件(VSCode / ripgrep 无上限;这里取编辑器能打开的上限 fs:read-file MAX_READ_BYTES = MAX_WRITE_BYTES,
 * 搜得到的都能点开)。超过 SEARCH_WHOLE_READ_BYTES 的文件按块流式读、按完整行匹配,内存不随文件大小增长。
 */
export const SEARCH_MAX_FILE_BYTES = 64 * 1024 * 1024;
/** 不超过该大小的文件整读整搜;更大的流式读(见 SEARCH_MAX_FILE_BYTES)。 */
export const SEARCH_WHOLE_READ_BYTES = 1024 * 1024;
/** 枚举的文件数上限(超出只搜前这么多个,标记 filesLimitHit)。 */
export const SEARCH_MAX_FILES = 50_000;
/** 预览行最长字符数。 */
export const SEARCH_PREVIEW_MAX = 250;
/** 命中前至少保留的上下文字符数(VSCode Match.preview 的 `lcut(before, 26, '…')`:更前的按词边界截掉并加「…」)。 */
export const SEARCH_PREVIEW_LEAD = 26;
/** 按词边界截后命中前文仍超过该长度(长串无词边界,如整行 CJK / base64)→ 按码点硬截到末 SEARCH_PREVIEW_LEAD 个字符。 */
export const SEARCH_PREVIEW_BEFORE_MAX = 125;
/** 结果分批推送的时间窗(ms)。 */
export const SEARCH_BATCH_MS = 50;
/** done 事件里报告的「因过大跳过」文件路径数上限(总数另报 skippedLargeCount)。 */
export const SEARCH_SKIPPED_LARGE_REPORT_MAX = 1_000;
/** 查询串长度上限(= renderer 查询框截断上限 MAX_SEARCH_QUERY_LEN,IPC schema 用)。 */
export const SEARCH_PATTERN_MAX = 1024;
/** searchId / glob 输入的长度上限(IPC schema 与 renderer 共用)。 */
export const SEARCH_ID_MAX = 64;
export const SEARCH_GLOB_MAX = 1024;
/** 查询 / 包含 / 排除各自的历史条数上限(= 编辑器查找框历史 FIND_HISTORY_LIMIT,VSCode HistoryNavigator 50)。 */
export const SEARCH_HISTORY_MAX = 50;

/** search:start 期望的根与本窗口登记的根不符:不搜,renderer 稍后重试(与 git:status 的 GIT_STATUS_STALE 同一约定)。 */
export const SEARCH_START_STALE = { stale: true } as const;
/** search:start 的返回:null = 已开始(结果经 search:event 推送);STALE = 根未就绪。 */
export type SearchStartResult = typeof SEARCH_START_STALE | null;

export interface SearchQuery {
  readonly pattern: string;
  readonly isRegex: boolean;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  /** 包含的文件(逗号分隔 glob,空 = 全部)。 */
  readonly include: string;
  /** 排除的文件(逗号分隔 glob)。 */
  readonly exclude: string;
  /**
   * 不用忽略文件(VSCode disregardIgnoreFiles):设置 search.useIgnoreFiles 关、或搜索视图「使用排除设置与忽略文件」关。
   * 缺省 = 遵从工作区内的 .gitignore / .ignore。
   */
  readonly disregardIgnoreFiles?: boolean;
  /**
   * 不用排除设置(VSCode disregardExcludeSettings,搜索视图「使用排除设置与忽略文件」关):只排除版本控制元数据等
   *(LIST_DIR_DEFAULT_EXCLUDE),bower_components 等照常搜。缺省 = SEARCH_DEFAULT_EXCLUDE。
   */
  readonly disregardExcludeSettings?: boolean;
  /**
   * 搜索编辑器(VSCode Search Editor surroundingContext):给出时每个命中文件附带结果行(SearchFileResult.lines:命中行的
   * 整行预览 + 命中前后各这么多行上下文,0 = 只要命中行;0..SEARCH_CONTEXT_LINES_MAX)。缺省 = 搜索视图,不带。
   */
  readonly contextLines?: number;
}

export interface SearchMatch {
  /** 行号(1 起)。 */
  readonly line: number;
  /** 列号(1 起,UTF-16 code unit,与编辑器定位一致)。 */
  readonly column: number;
  /** 命中长度(UTF-16)。 */
  readonly length: number;
  /** 预览文本(去行首空白,过长截断)。 */
  readonly preview: string;
  /** 命中在 preview 中的起点与长度(高亮用)。 */
  readonly previewStart: number;
  readonly previewLength: number;
}

export interface SearchFileResult {
  readonly path: string;
  /**
   * 相对工作区根,分隔符 `/`。工作区根外的已打开编辑器(见 outsideRoot):根外文件 = 绝对路径(`/` 分隔),无标题 = 其标识
   *(`untitled:Untitled-N`,同 path)。
   */
  readonly relPath: string;
  /**
   * 不在工作区根下的已打开编辑器(根外文件 / 无标题;只来自视图的内存搜索,VSCode FolderMatchNoRoot「其他文件」):排在工作区结果之后。
   */
  readonly outsideRoot?: true;
  readonly matches: readonly SearchMatch[];
  /** 该文件结果超过 SEARCH_MAX_RESULTS_PER_FILE 被截断。 */
  readonly truncated?: true;
  /** 查询带 contextLines 时:命中行与上下文行的 [行号, 文本](行号升序;见 search-editor-lines)。 */
  readonly lines?: readonly (readonly [number, string])[];
}

export type SearchEvent =
  | { readonly searchId: string; readonly kind: 'files'; readonly files: readonly SearchFileResult[] }
  | {
      readonly searchId: string;
      readonly kind: 'done';
      /** 总结果达上限,停止搜索。 */
      readonly limitHit: boolean;
      /** 文件数达上限,只搜了一部分文件。 */
      readonly filesLimitHit: boolean;
      /** 因超过 SEARCH_MAX_FILE_BYTES 跳过的文件数(缺省 0)。 */
      readonly skippedLargeCount?: number;
      /** 被跳过的大文件绝对路径(至多 SEARCH_SKIPPED_LARGE_REPORT_MAX 个)。 */
      readonly skippedLargePaths?: readonly string[];
      /** 枚举时因无法读取而跳过的子目录数(缺省 0)。 */
      readonly skippedUnreadableDirs?: number;
    }
  | { readonly searchId: string; readonly kind: 'error'; readonly code: string; readonly message: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isNonNegInt = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) >= 0;

function isSearchMatch(v: unknown): boolean {
  return (
    isObj(v) &&
    isNonNegInt(v.line) &&
    isNonNegInt(v.column) &&
    isNonNegInt(v.length) &&
    typeof v.preview === 'string' &&
    v.preview.length <= SEARCH_PREVIEW_MAX + 1 &&
    isNonNegInt(v.previewStart) &&
    isNonNegInt(v.previewLength)
  );
}

/** 结果行:每个命中至多带 1 + 2 × SEARCH_CONTEXT_LINES_MAX 行;文本长度有上限。 */
function isResultLines(v: unknown): boolean {
  return (
    Array.isArray(v) &&
    v.length <= SEARCH_MAX_RESULTS_PER_FILE * (1 + 2 * SEARCH_CONTEXT_LINES_MAX) &&
    v.every(
      (e) =>
        Array.isArray(e) &&
        e.length === 2 &&
        isNonNegInt(e[0]) &&
        typeof e[1] === 'string' &&
        (e[1] as string).length <= SEARCH_EDITOR_LINE_TEXT_MAX,
    )
  );
}

function isSearchFileResult(v: unknown): boolean {
  return (
    isObj(v) &&
    typeof v.path === 'string' &&
    typeof v.relPath === 'string' &&
    Array.isArray(v.matches) &&
    v.matches.length <= SEARCH_MAX_RESULTS_PER_FILE &&
    v.matches.every(isSearchMatch) &&
    (v.truncated === undefined || v.truncated === true) &&
    (v.lines === undefined || isResultLines(v.lines))
  );
}

/** main → renderer 推送的形态守卫(preload 据此丢弃畸形事件)。 */
export function isSearchEvent(v: unknown): v is SearchEvent {
  if (!isObj(v) || typeof v.searchId !== 'string' || v.searchId.length > SEARCH_ID_MAX) return false;
  switch (v.kind) {
    case 'files':
      return Array.isArray(v.files) && v.files.every(isSearchFileResult);
    case 'done':
      return (
        typeof v.limitHit === 'boolean' &&
        typeof v.filesLimitHit === 'boolean' &&
        (v.skippedLargeCount === undefined || isNonNegInt(v.skippedLargeCount)) &&
        (v.skippedUnreadableDirs === undefined || isNonNegInt(v.skippedUnreadableDirs)) &&
        (v.skippedLargePaths === undefined ||
          (Array.isArray(v.skippedLargePaths) &&
            v.skippedLargePaths.length <= SEARCH_SKIPPED_LARGE_REPORT_MAX &&
            v.skippedLargePaths.every((p) => typeof p === 'string')))
      );
    case 'error':
      return typeof v.code === 'string' && typeof v.message === 'string';
    default:
      return false;
  }
}

/**
 * 整篇预检用的正则(`regex` 加 `m`:`^` / `$` 在每行首尾成立,与逐行匹配同口径);不能安全预检的返回 null(不预检、直接逐行):
 * 含否定环视 `(?!` / `(?<!` 时整篇里相邻行的换行符可能让它不成立,而单独一行里成立(如 `foo(?!\s)` 在行尾)。
 */
const preflightCache = new WeakMap<RegExp, RegExp | null>();
function preflightRegExp(regex: RegExp): RegExp | null {
  let pre = preflightCache.get(regex);
  if (pre === undefined) {
    pre = /\(\?<?!/.test(regex.source) ? null : new RegExp(regex.source, regex.flags.includes('m') ? regex.flags : `${regex.flags}m`);
    preflightCache.set(regex, pre);
  }
  return pre;
}

const isHighSurrogateAt = (s: string, i: number) => {
  const c = s.charCodeAt(i);
  return c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && isLowSurrogate(s.charCodeAt(i + 1));
};

/**
 * 逐行匹配(`\r\n` / `\r` / `\n`,同编辑器,见 search-line-break),至多 budget 条;more = 还有更多命中(被截断)。列 / 长度为 UTF-16;零长度命中跳过。
 * main worker(磁盘文件)与 renderer(已打开编辑器的内存内容,含未保存修改)共用,两边结果口径一致。
 * lineBase:text 第一行之前已有的行数(大文件流式分块匹配时传入,行号接着数)。
 */
export function matchSearchText(
  text: string,
  regex: RegExp,
  budget: number,
  lineBase = 0,
): { matches: SearchMatch[]; more: boolean } {
  const matches: SearchMatch[] = [];
  // 整篇预检:无命中的文件(绝大多数)不逐行拆分。
  const pre = preflightRegExp(regex);
  if (pre !== null) {
    pre.lastIndex = 0;
    if (!pre.test(text)) return { matches, more: false };
  }
  let lineNo = lineBase;
  let start = 0;
  while (start <= text.length) {
    const [end, next] = searchLineBreakAt(text, start);
    lineNo += 1;
    const line = text.slice(start, end);
    regex.lastIndex = 0;
    for (let m = regex.exec(line); m !== null; m = regex.exec(line)) {
      if (m[0].length === 0) {
        // 零长度命中跳过;`u` 模式下按码点前进(落在代理对中间会被引擎退回到同一位置,死循环)
        regex.lastIndex = m.index + (isHighSurrogateAt(line, m.index) ? 2 : 1);
        continue;
      }
      if (matches.length >= budget) return { matches, more: true };
      matches.push(makeMatch(line, lineNo, m.index, m[0].length));
    }
    start = next;
  }
  return { matches, more: false };
}

/**
 * VSCode strings.lcut(原样照抄语义):去前导空白;不足 n 个字符原样返回;否则在「保留至少 n 个字符」的最后一个词边界(`\b`)处
 * 截掉前文、加 prefix 并再去前导空白;找不到可截的词边界 → 原样返回。`\b` 两侧必有 ASCII 单词字符,截点不会落在代理对中间。
 */
export function lcut(text: string, n: number, prefix = ''): string {
  const trimmed = text.trimStart();
  if (trimmed.length < n) return trimmed;
  const re = /\b/g;
  let i = 0;
  while (re.test(trimmed)) {
    if (trimmed.length - re.lastIndex < n) break;
    i = re.lastIndex;
    re.lastIndex += 1;
  }
  if (i === 0) return trimmed;
  return prefix + trimmed.substring(i).trimStart();
}

const isLowSurrogate = (c: number) => c >= 0xdc00 && c <= 0xdfff;
const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;

/** 命中前文(VSCode Match.preview):lcut 按词边界截到约 SEARCH_PREVIEW_LEAD 字符;仍过长(无词边界)按码点硬截。 */
function previewBefore(fullBefore: string): string {
  const before = lcut(fullBefore, SEARCH_PREVIEW_LEAD, '…');
  if (before.length <= SEARCH_PREVIEW_BEFORE_MAX) return before;
  let from = before.length - SEARCH_PREVIEW_LEAD;
  if (isLowSurrogate(before.charCodeAt(from))) from -= 1; // 不拆代理对(emoji / 扩展区汉字)
  return '…' + before.slice(from);
}

function makeMatch(line: string, lineNo: number, index: number, length: number): SearchMatch {
  // 预览 = 前文(去前导空白、按词边界截掉过长部分并加「…」)+ 命中 + 后文,总长封顶 SEARCH_PREVIEW_MAX(VSCode MAX_PREVIEW_CHARS)。
  // 前文先截到封顶长度的窗口再交给 lcut(VSCode TextSearchMatch 先按 charsPerLine 截预览窗口):lcut 扫整段前文的词边界,
  // 一行里分散的命中按「命中数 × 行长」算 —— 2MB 的压缩代码一行 200 处命中要 3.5 秒(已打开的文件在渲染进程里同步搜,整个界面卡住)。
  // 窗口(250)比前文上限(125)长,截在窗口里的词边界与整段相同;窗口里没有词边界时整段同样落到按码点硬截
  let from = Math.max(0, index - SEARCH_PREVIEW_MAX);
  if (from > 0 && isLowSurrogate(line.charCodeAt(from))) from -= 1;
  const before = previewBefore(line.slice(from, index));
  let preview = before + line.slice(index, index + SEARCH_PREVIEW_MAX - before.length);
  if (isHighSurrogate(preview.charCodeAt(preview.length - 1))) preview = preview.slice(0, -1); // 封顶处不留半个代理对
  const previewStart = before.length;
  return {
    line: lineNo,
    column: index + 1,
    length,
    preview,
    previewStart,
    previewLength: Math.max(0, Math.min(length, preview.length - previewStart)),
  };
}

const REGEX_SPECIALS = /[\\^$.*+?()[\]{}|/-]/g;
/** 查询字面量要转义的字符(VSCode strings.escapeRegExpCharacters):`u` 模式下 `\-` 等多余转义是语法错误,不能多转。 */
const LITERAL_SPECIALS = /[\\{}*+?|^$.[\]()]/g;

/** 字面文本 → 匹配它本身的正则源(VSCode strings.escapeRegExpCharacters;同 searchRegExpSource 的字面量转义)。 */
export function escapeSearchLiteral(text: string): string {
  return text.replace(LITERAL_SPECIALS, '\\$&');
}

/**
 * 正则 flags:全局逐个命中 + `u`(VSCode strings.createRegExp 的 unicode,`\p{…}` / 码点语义,与编辑器查找框 `gmu` 同);
 * 不区分大小写加 i。`^` / `$` 按行:逐行匹配,整篇预检另加 `m`(matchSearchText)。
 */
export function searchRegExpFlags(matchCase: boolean): string {
  return matchCase ? 'gu' : 'giu';
}

/**
 * 查询 → 正则源(VSCode strings.createRegExp):字面量转义元字符;全词在首 / 尾是单词字符时加 `\b`。
 * 非法正则由调用方 `new RegExp` 时抛出(renderer 先用 regexSyntaxError 拦下)。
 */
export function searchRegExpSource(q: Pick<SearchQuery, 'pattern' | 'isRegex' | 'wholeWord'>): string {
  let source = q.isRegex ? q.pattern : escapeSearchLiteral(q.pattern);
  if (q.wholeWord) {
    if (!/\B/.test(source.charAt(0))) source = `\\b${source}`;
    if (!/\B/.test(source.charAt(source.length - 1))) source = `${source}\\b`;
  }
  return source;
}

export function buildSearchRegExp(q: Pick<SearchQuery, 'pattern' | 'isRegex' | 'wholeWord' | 'matchCase'>): RegExp {
  return new RegExp(searchRegExpSource(q), searchRegExpFlags(q.matchCase));
}

/** 单个 glob → 正则源(`*` 不跨目录、`**` 跨目录、`?`、`{a,b}`、`[...]`)。 */
function globSource(glob: string): string {
  let out = '';
  let inBraces = false;
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i]!;
    if (c === '*') {
      // `**` 只有独占一段(前是开头 / `/`,后是结尾 / `/`)才跨目录;段内的 `**`(`s/**.ts`)同两个 `*`,不跨 `/`(VSCode glob.ts
      // parseRegExp、ripgrep globset 同)
      // 花括号里的 `{**/a,b}` 同样(`{` `,` `}` 也是段边界);before 在 `{` 之后读时 inBraces 已置位
      const before = i === 0 ? '/' : glob[i - 1]!;
      const after = i + 2 === glob.length ? '/' : glob[i + 2]!;
      const globstar =
        glob[i + 1] === '*' &&
        (before === '/' || (inBraces && (before === '{' || before === ','))) &&
        (after === '/' || (inBraces && (after === '}' || after === ',')));
      if (!globstar && glob[i + 1] === '*') {
        i += 1;
        out += '[^/]*';
      } else if (globstar) {
        i += 1;
        if (glob[i + 1] === '/') {
          i += 1;
          // 连续的 `**/` 与一个等价:折叠掉,否则每多一个,不命中的深路径回溯高一次幂(8 个 × 40 级目录 ≈ 6 秒)
          while (glob.startsWith('**/', i + 1)) i += 3;
          out += '(?:.*/)?'; // `**/`:零或多级目录
        } else {
          out += '.*';
        }
      } else {
        out += '[^/]*';
      }
    } else if (c === '?') {
      out += '[^/]';
    } else if (c === '{' && !inBraces) {
      inBraces = true;
      out += '(?:';
    } else if (c === '}' && inBraces) {
      inBraces = false;
      out += ')';
    } else if (c === ',' && inBraces) {
      out += '|';
    } else if (c === '[') {
      const end = glob.indexOf(']', i + 2);
      if (end < 0) {
        out += '\\[';
      } else {
        // 紧跟 `[` 的 `]` 是字面字符(`[]]` 匹配 `]`,VSCode escapeGlobPattern 即这样转义);在正则字符类里须写成 `\]`。
        let body = glob.slice(i + 1, end).replace(/\\/g, '\\\\').replace(/]/g, '\\]');
        if (body.startsWith('!')) body = `^${body.slice(1)}`;
        out += `[${body}]`;
        i = end;
      }
    } else {
      out += c.replace(REGEX_SPECIALS, '\\$&');
    }
  }
  if (inBraces) out += ')';
  return out;
}

/** 逗号分隔(花括号、方括号内的逗号不算;VSCode glob.splitGlobAware —— `e[,]f.txt` 是写进框里匹配 `e,f.txt` 的唯一办法)。 */
function splitGlobList(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inBrackets = false;
  let cur = '';
  for (const c of text) {
    if (c === '{') depth += 1;
    else if (c === '}' && depth > 0) depth -= 1;
    else if (c === '[') inBrackets = true;
    else if (c === ']') inBrackets = false;
    if (c === ',' && depth === 0 && !inBrackets) {
      parts.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  parts.push(cur);
  return parts;
}

/*---------------------------------------------------------------------------------------------
 *  Ported from microsoft/vscode src/vs/workbench/services/search/common/queryBuilder.ts(parseSearchPaths 的
 *  isSearchPath 判定与 `.ext` → `*.ext`;expandOneSearchPath 的绝对 / `../` 路径解析,改为锚定到唯一的工作区根)
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See https://github.com/microsoft/vscode/blob/main/LICENSE.txt
 *--------------------------------------------------------------------------------------------*/
/** 绝对路径(`/…`、`//…` UNC、`X:/…`;已统一成 `/`)。 */
function isAbsoluteSearchPath(p: string): boolean {
  return p.startsWith('/') || /^[a-z]:(?:\/|$)/i.test(p);
}

/** 解析 `.` / `..` 段、合并重复的 `/`(`/` 分隔;不越过开头的盘符 / 根)。 */
function normalizeSearchPath(p: string): string {
  const head = /^[a-z]:/i.exec(p)?.[0] ?? '';
  const out: string[] = [];
  for (const seg of p.slice(head.length).split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return `${head}/${out.join('/')}`;
}

/**
 * 搜索路径(VSCode queryBuilder.parseSearchPaths 的 isSearchPath:绝对路径,或 `.` / `..` / `./` / `../` 开头)→ 相对工作区根的
 * 锚定模式;不在根下 → null(只搜工作区根,根外的路径什么也匹配不到)。不传 root 时(无工作区上下文)只认 `./` 开头。
 */
function searchPathToRootPattern(g: string, root: string | undefined): string | null {
  if (root === undefined) return g.startsWith('./') ? g.slice(2) : null;
  const base = normalizeSearchPath(root.replace(/\\/g, '/'));
  const resolved = normalizeSearchPath(isAbsoluteSearchPath(g) ? g : `${base}/${g}`);
  // 与 glob 匹配同口径不区分大小写;按段比较 —— 小写可能改变长度(İ → i̇),不能拿小写串的前缀长度去切原串
  const bs = base.split('/').filter((x) => x !== '');
  const rs = resolved.split('/').filter((x) => x !== '');
  if (rs.length < bs.length) return null;
  for (let i = 0; i < bs.length; i++) if (bs[i]!.toLowerCase() !== rs[i]!.toLowerCase()) return null;
  return rs.slice(bs.length).join('/');
}

/**
 * 包含 / 排除匹配前的 Unicode 规范化:只在 macOS 两侧归一 NFC(磁盘名可能是 NFD,VSCode macOS 上文件名读出即 NFC);其余平台原样 ——
 * 只差规范化的两个名字是不同文件(VSCode 在 Linux / Windows 上按原样匹配)。main 与 renderer 共用:都按 navigator.platform
 *(Node 21+ 也有,'MacIntel' / 'Win32' / 'Linux …'),没有时按 process.platform。
 */
function nfcOnMacRuntime(s: string): string {
  const nav = typeof navigator !== 'undefined' ? navigator.platform : undefined;
  const mac =
    typeof nav === 'string' && nav !== '' ? /^mac/i.test(nav) : typeof process !== 'undefined' && process.platform === 'darwin';
  return mac ? s.normalize('NFC') : s;
}

/**
 * 「包含 / 排除的文件」输入 → 相对路径匹配器;空输入 → null(不过滤)。语义同 VSCode(queryBuilder.parseSearchPaths):
 * 搜索路径(`./` / `../` 开头或绝对路径)按工作区根解析、锚定在根下(根外的不匹配任何文件);其余在任意层级匹配(前面补「任意多级
 * 目录」),以 `.` 开头的段是扩展名简写(`.ts` ≡ `*.ts`);匹配到目录时其下所有文件都算(后面补「目录下任意路径」)。分隔符统一 `/`,
 * 大小写不敏感。root:工作区根(解析绝对路径与 `../`;缺省时这类路径不匹配任何文件)。
 */
export function compileGlobList(text: string, root?: string): ((relPath: string) => boolean) | null {
  const sources: string[] = [];
  let any = false;
  // 模式与路径两侧都按 NFC 比(VSCode macOS 上文件名读出即 normalizeNFC):磁盘上 NFD 的韩文 / 带重音名与键入的 NFC 模式对得上。
  for (const raw of splitGlobList(nfcOnMacRuntime(text))) {
    let g = raw.trim().replace(/\\/g, '/');
    if (g === '') continue;
    any = true;
    if (isAbsoluteSearchPath(g) || /^\.\.?(?:\/|$)/.test(g)) {
      const anchored = searchPathToRootPattern(g, root === undefined ? undefined : nfcOnMacRuntime(root));
      if (anchored === null) continue; // 根外:不匹配
      g = anchored;
    } else if (!g.startsWith('**/')) {
      g = `**/${g.startsWith('.') ? `*${g}` : g}`;
    }
    g = g.replace(/\/+$/, '');
    if (g === '' || g === '**') return () => true;
    const src = globSource(g);
    // 写反的字符范围(`[z-a]`)等编译不了的项永不匹配(VSCode glob toRegExp 同),不让整个列表、整次搜索失败
    try {
      new RegExp(src, 'i');
    } catch {
      continue;
    }
    sources.push(src);
  }
  if (!any) return null;
  if (sources.length === 0) return () => false;
  const re = new RegExp(`^(?:${sources.join('|')})(?:/.*)?$`, 'i');
  return (relPath) => re.test(nfcOnMacRuntime(relPath));
}

/**
 * 包含框里搜索路径(`./dist/sub`、绝对路径)的各级上级目录(`dist`)的匹配器;没有搜索路径 → null。在文件中查找据此让被忽略文件忽略的
 * 上级目录照常下钻(VSCode ripgrepTextSearchEngine spreadGlobComponents:`./dist/sub` 展开成 `/dist`、`/dist/sub`、`/dist/sub/**`
 * 一并作 `-g` 传入,上级目录同样盖过忽略规则)。relDir:`/` 分隔的相对路径。
 */
export function compileIncludeAncestorDirs(text: string, root?: string): ((relDir: string) => boolean) | null {
  const sources: string[] = [];
  for (const raw of splitGlobList(nfcOnMacRuntime(text))) {
    const g = raw.trim().replace(/\\/g, '/');
    if (!(isAbsoluteSearchPath(g) || /^\.\.?(?:\/|$)/.test(g))) continue;
    const anchored = searchPathToRootPattern(g, root === undefined ? undefined : nfcOnMacRuntime(root))?.replace(/\/+$/, '');
    if (!anchored) continue;
    const segs = anchored.split('/');
    // 到 `**` 段为止(含):`./dist/**/*.js` 展开出 `dist`、`dist/**`,后者放行 dist 下任意深度的目录(同 spreadGlobComponents)
    for (let i = 1; i < segs.length; i++) {
      const src = globSource(segs.slice(0, i).join('/'));
      try {
        new RegExp(src, 'i');
        sources.push(src);
      } catch {
        break;
      }
      if (segs[i - 1] === '**') break;
    }
  }
  if (sources.length === 0) return null;
  const re = new RegExp(`^(?:${sources.join('|')})$`, 'i');
  return (relDir) => re.test(nfcOnMacRuntime(relDir));
}

/**
 * VSCode search.exclude 默认的 `**\/*.code-search`:搜索编辑器存下的结果文件不进在文件中查找的结果(否则每次搜索都命中上次存的结果);
 * 「使用排除设置与忽略文件」关闭时照常搜。relPath 为 `/` 分隔的相对路径。
 */
export function isSearchExcludedFile(relPath: string): boolean {
  return relPath.endsWith('.code-search');
}

/** 包含 + 排除 → 文件过滤器(排除优先;都空 → null)。root:工作区根(见 compileGlobList)。 */
export function compileSearchPathFilter(
  include: string,
  exclude: string,
  root?: string,
): ((relPath: string) => boolean) | null {
  const inc = compileGlobList(include, root);
  const exc = compileGlobList(exclude, root);
  if (!inc && !exc) return null;
  return (relPath) => (inc === null || inc(relPath)) && (exc === null || !exc(relPath));
}

/**
 * 工作区根外的资源(根外的已打开文件、无标题编辑器)的包含 / 排除判定,语义同 VSCode createQueryResourceFilter 对「不在任何搜索文件夹内」
 * 的资源(`!inSearchFolder && included`):排除框的 glob(全局 excludePattern)匹配资源路径 → 否;包含框有 glob → 按 glob 匹配资源路径;
 * 包含框只有搜索路径(`./` / `../` / 绝对路径,只作用于文件夹)→ 否;包含框空 → 是。排除框里的搜索路径与工作区排除表只作用于文件夹内,
 * 这里不用。path:绝对路径(`/` 分隔)或无标题编辑器的资源名(`Untitled-1`)。
 */
export function compileOutsideRootFilter(include: string, exclude: string): (path: string) => boolean {
  const globsOnly = (text: string) =>
    splitGlobList(text)
      .filter((raw) => {
        const g = raw.trim().replace(/\\/g, '/');
        return g !== '' && !isAbsoluteSearchPath(g) && !/^\.\.?(?:\/|$)/.test(g);
      })
      .join(',');
  const hasInclude = splitGlobList(include).some((raw) => raw.trim() !== '');
  const inc = compileGlobList(globsOnly(include));
  const exc = compileGlobList(globsOnly(exclude));
  return (path) => {
    if (exc !== null && exc(path)) return false;
    return !hasInclude || (inc !== null && inc(path));
  };
}
