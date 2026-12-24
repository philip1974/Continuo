// 终端本地文件链接(对齐 VSCode TerminalLocalLinkDetector + TerminalLinkResolver):从输出识别相对 / 绝对路径与
// `:line` / `:line:col` / `(line,col)` 后缀,交给 main 按终端当前 cwd(OSC 7 跟踪)/ 工作区根解析,确认是**存在的普通
// 文件**才显示为链接(不存在的不划线,避免大量误报);修饰键 + 单击(同 URL 链接:mac ⌘,其它 Ctrl)在编辑器打开并定位行列。
// 性能:xterm 只在鼠标悬停到某行时才向 provider 要链接(不随输出扫描);每行最多 MAX_LINKS_PER_LINE 个候选、超长行不扫,
// 解析结果按 (cwd, 路径) 缓存 RESOLVE_CACHE_TTL_MS,同一次悬停的候选合并成一次 IPC。
// BDD: src/__tests__/terminal-file-links/

import type { IBufferCell, ILink, ILinkProvider, Terminal } from '@xterm/xterm';
import { CJK_TERMINATORS } from './terminal-url-regex';

/** 每行最多解析的候选数(VSCode TerminalLocalLinkDetector MaxResolvedLinksInLine)。 */
export const MAX_LINKS_PER_LINE = 10;
/** 超过此长度的(逻辑)行不扫描(VSCode MaxLineLength)。 */
export const MAX_LINK_LINE_LENGTH = 2000;
/** 链接最长长度:软换行的长逻辑行只取悬停行前后能放下一条这么长的链接的几行(VSCode TerminalLinkDetectorAdapter maxLinkLength)。 */
const MAX_LINK_LENGTH = 500;
/** 路径解析结果缓存时长(VSCode TerminalLinkResolver 同为 10s)。 */
export const RESOLVE_CACHE_TTL_MS = 10_000;
const RESOLVE_CACHE_MAX_ENTRIES = 500;

export interface ParsedTerminalLink {
  /** 路径部分(未解析,可能相对)。 */
  readonly path: string;
  readonly line?: number;
  readonly column?: number;
  /** 整个链接(路径 + 行列后缀)在行文本中的 [start, end)。 */
  readonly start: number;
  readonly end: number;
}

/**
 * 识别中的候选:bare = `Makefile:12` 一类无扩展名无分隔符的词(多是 `localhost:3000` 之类的误报,名额排在像路径的之后);
 * spare = 含不配对全角左括号时的整段候选(多半不是真实路径,名额排在括号后那段与其它路径之后、裸词之前);末尾带 `.` `"` `]` 等、
 * 已另有剥掉它们的候选的原串同此。
 */
const MAX_TRIMMED_END_CHARS = 4;
/** 剥尾之后仍不像路径:带双引号、不在词中的单引号(`file='main.py`;`don't.md` 不算)、没有配对的左方括号。 */
const NOT_A_PATH_RE = /"|(?<![\p{L}\p{N}])'|'(?![\p{L}\p{N}])|\[(?![^[\]]*\])/u;
const SPECIAL_END_RE = /[[\]"'.]$/;
type Candidate = ParsedTerminalLink & { readonly bare?: true; readonly spare?: true };

// 无后缀路径:可选前缀(盘符 / ~/ / ./ / ../ / 根)+ 不含空白、引号、括号、分隔符与冒号的字符。带行列后缀的链接先按
// LINK_SUFFIX_RE 找后缀、再向前取路径(VSCode detectLinksViaSuffix),无后缀的路径再补上不重叠的(detectPathsNoSuffix)。
// 排除字符含 VSCode ExcludedPathCharactersClause 的 `\0 ? ! * &`(`Did you mean src/a.ts?` 的 `?` 不算进路径)。
// 中文全角句读与引号(`已修改 src/a.ts。`、`见 src/a.ts，然后`、`“src/a.ts”`)不属于路径。全角括号 / `～` / `…` 可以在文件名中间
//(`报告（终版）.md`、`第1～3章.md`),只在两端剥掉:开头的左括号、末尾的 `…` `～` 与多出来(没有配对)的右括号(`（src/a.ts）`)。
const SENTENCE_STOP = '、。｡､，．；：！？“”‘’｀';
const CJK_BRACKETS: Readonly<Record<string, string>> = { '）': '（', '」': '「', '』': '『', '〕': '〔', '］': '［', '｝': '｛', '｣': '｢', '〉': '〈', '】': '【' };
const CJK_OPENERS = Object.values(CJK_BRACKETS).join('');
/** 含全角右括号或空白:截断点前一段不会是同一个路径的一部分。 */
const CJK_CLOSED_BEFORE_RE = new RegExp(`[\\s${Object.keys(CJK_BRACKETS).join('')}]`);
// `[ ] { }` 不能开头,中间可以(VSCode ExcludedStartPathCharactersClause / ExcludedPathCharactersClause:Next.js 的 `app/[slug]/page.tsx`、
// `src/pages/[...slug].tsx`);末尾多出来(没有配对)的 `]` `}` 剥掉(`[见 src/a.ts]`)。
const PATH_RE = new RegExp(
  `(?:[A-Za-z]:[\\\\/]|~[\\\\/]|\\.{1,2}[\\\\/]|[\\\\/])?[^\\0\\s'"\`<>()[\\]{}|,;:?!*&${SENTENCE_STOP}][^\\0\\s'"\`<>()|,;:?!*&${SENTENCE_STOP}]*`,
  'g',
);

/** 末尾没有配对的 `]` / `}`(路径中间可以有成对的方括号 / 花括号)。 */
function trimUnmatchedClosers(path: string): string {
  for (;;) {
    const last = path[path.length - 1];
    if (last !== ']' && last !== '}') return path;
    const open = last === ']' ? '[' : '{';
    let depth = 0;
    for (const ch of path) {
      if (ch === open) depth += 1;
      else if (ch === last) depth -= 1;
    }
    if (depth >= 0) return path;
    path = path.slice(0, -1);
  }
}

/** 无后缀路径两端的全角括号 / 省略号(见 SENTENCE_STOP 注释):返回剥掉后的 [起点, 路径]。 */
function trimCjkEdges(start: number, path: string): readonly [number, string] {
  let from = 0;
  while (from < path.length && CJK_OPENERS.includes(path[from]!)) from += 1;
  let to = path.length;
  // 各括号的个数先数一遍,剥一个减一个(此前每剥一个字符都重数整串:病态的长括号串上悬停卡住主线程)
  const counts = new Map<string, number>();
  for (let i = from; i < to; i++) counts.set(path[i]!, (counts.get(path[i]!) ?? 0) + 1);
  for (;;) {
    const last = path[to - 1];
    if (last === undefined || to <= from) break;
    const opener = CJK_BRACKETS[last];
    if (last === '…' || last === '～' || (opener !== undefined && counts.get(last)! > (counts.get(opener) ?? 0))) {
      counts.set(last, counts.get(last)! - 1);
      to -= 1;
    } else break;
  }
  return [start + from, path.slice(from, to)];
}

/** 无后缀路径两端:句末的点与全角括号 / 省略号交替剥到不再变化(`（src/a.ts.）`、`src/a.ts.…`)。 */
function trimPathEdges(start: number, path: string): readonly [number, string] {
  for (;;) {
    const [s, p] = trimCjkEdges(start, trimUnmatchedClosers(path.replace(/\.+$/, '')));
    if (s === start && p === path) return [s, p];
    [start, path] = [s, p];
  }
}

const CJK_OPENER_RE = new RegExp(`[${CJK_OPENERS}]`, 'g');

/**
 * 中文字紧贴包住路径的全角括号 / 书名号(`修改了（src/a.ts）`、`修改了（src/a.ts）和（src/b.ts）`、`见「src/a.ts:3」`):每个不在开头的左括号
 * 按同类括号配对找右括号,其间(两端剥过)像路径、且右括号之后不是接着的路径字符(`.md`)→ 一个候选;没有配对的右括号 → 括号之后到末尾。
 * `报告（终版）.md` 的括号在文件名中间(之间不像路径 / 之后接 `.md`),不算。左括号在开头的由 trimCjkEdges 剥。
 */
function wrappedPaths(start: number, path: string): { readonly start: number; readonly path: string; readonly closed: boolean }[] {
  const out: { start: number; path: string; closed: boolean }[] = [];
  for (const b of path.matchAll(CJK_OPENER_RE)) {
    const i = b.index;
    const closer = Object.keys(CJK_BRACKETS).find((c) => CJK_BRACKETS[c] === b[0])!;
    let depth = 0;
    let j = -1;
    for (let k = i + 1; k < path.length && j < 0; k++) {
      if (path[k] === b[0]) depth += 1;
      else if (path[k] === closer) {
        if (depth === 0) j = k;
        else depth -= 1;
      }
    }
    if (j >= 0 && /[\w./\\~-]/.test(path[j + 1] ?? '')) continue;
    const [s, p] = trimPathEdges(start + i + 1, path.slice(i + 1, j >= 0 ? j : path.length));
    if (isPathCandidate(p)) out.push({ start: s, path: p, closed: j >= 0 });
  }
  // 只有开头一对括号包住整串(`（src/a.ts）`)不算:交给 trimCjkEdges(同一结果)
  return out.length === 1 && out[0]!.start === start + 1 && out[0]!.closed && /^[（「『〔［｛｢〈【]/.test(path) ? [] : out;
}
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// terminalLinkParsing.ts 的 diffFilePrefix / gitDiffLineRegex(`--- a/foo`、`+++ b/foo`,diff.mnemonicPrefix 的 c/i/o/w,
// `--no-index` 的 1/ 2/)与 `diff --git a/foo b/foo`:路径去掉这两字符前缀。
const GIT_DIFF_LINE_RE = /^[-+]{3} [abciow12]\//;
const GIT_DIFF_PREFIX_RE = /^[abciow12]\//;
const HAS_SEPARATOR = /[\\/]/;
// `:行号` 后缀前的无扩展名文件名(`Makefile`、`LICENSE`)
const BARE_FILE_NAME = /^[A-Za-z][\w-]*$/;
// 带扩展名(以字母开头)的裸文件名,如 `long.ts`;排除 `3.14` / `v1.2` 一类数字。
const HAS_EXTENSION = /\.[A-Za-z][\w-]*$/;

// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/workbench/contrib/terminalContrib/links/browser/terminalLinkParsing.ts 的 generateLinkSuffixRegex(非行尾版)
// 与 linkWithSuffixPathCharacters。三类子句(339 = 行,12 = 列,341 / 789 = 行尾 / 列尾,本实现只取行列):
// - `foo:339` `foo:339:12` `foo:339.12` `foo:339:12-789` `foo:339.12-341.789` `foo#339` `foo 339` `foo 339:12` `foo, 339`
//   `"foo",339` `"foo",339:12`
// - 引号可选:`"foo", line 339` `, col 12` `, column 12` `"foo":line 339` `"foo": line 339` `"foo" on line 339`
//   `"foo" line 339 column 12` `"foo", line 339, character 12` `characters 12-789` `"foo", lines 339-341`
//   (Python traceback `File "x.py", line 3`、bash `./run.sh: line 3:`)
// - () 与 [] 互换:`foo(339)` `foo(339,12)` `foo(339, 12)` `foo (339)` `foo: (339, 12)` `foo(339:12)` `foo[339]`
// 子句里的空格同时匹配不间断空格(U+00A0)。
const LINK_SUFFIX_RE = (() => {
  let ri = 0;
  let ci = 0;
  let rei = 0;
  let cei = 0;
  const r = () => `(?<row${ri++}>\\d+)`;
  const c = () => `(?<col${ci++}>\\d+)`;
  const re = () => `(?<rowEnd${rei++}>\\d+)`;
  const ce = () => `(?<colEnd${cei++}>\\d+)`;
  const clauses = [
    `(?::|#| |['"],|, )${r()}([:.]${c()}(?:-(?:${re()}\\.)?${ce()})?)?`,
    `['"]?(?:,? |: ?| on )lines? ${r()}(?:-${re()})?(?:,? (?:col(?:umn)?|characters?) ${c()}(?:-${ce()})?)?`,
    `:? ?[\\[\\(]${r()}(?:(?:, ?|:)${c()})?[\\]\\)]`,
  ];
  return new RegExp(`(${clauses.join('|').replace(/ /g, '[\u00A0 ]')})`, 'g');
})();
/** 后缀之前的路径:首字符不能是空白 | < > [ ( {,之后不含空白 | < >(到后缀为止)。 */
const PATH_BEFORE_SUFFIX_RE = new RegExp(`(?<path>(?:file:///)?[^\\s|<>[({${SENTENCE_STOP}${CJK_OPENERS}][^\\s|<>${SENTENCE_STOP}]*)$`);

function positiveInt(s: string | undefined): number | undefined {
  if (s === undefined) return undefined;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** 候选是否像文件路径:含分隔符或带扩展名;不是 URL(`https://…` 交给 WebLinksAddon)。 */
function isPathCandidate(path: string): boolean {
  return (HAS_SEPARATOR.test(path) || HAS_EXTENSION.test(path)) && !path.includes('://');
}

// 无后缀的 file:// URI(Node ESM 报错 / 栈帧):主机只能为空或 localhost;盘符冒号之外不含冒号(行列后缀交给 linksViaSuffix)。
// 不排除 `& ! *`(pathToFileURL 不编码它们;VSCode 的 ExcludedPathCharactersClause 只用于无后缀本地路径)。
// 全角句读不属于 URI(pathToFileURL 会编码非 ASCII:裸的 `。` 一定是标点)
const FILE_URI_RE = new RegExp(`file://(?:localhost)?/(?:[A-Za-z]:)?[^\\0\\s'"\`<>()[\\]{}|,;:${SENTENCE_STOP}]+`, 'gi');
// Ported from xtermjs/xterm.js (MIT, © The xterm.js authors; see LICENSE-3RD-PARTY.md):
// addon-web-links WebLinksAddon.ts 的 strictUrlRegex 字符集(URL 在空白 " ' ) > 等处结束,末字符不能是 , . ! ? ] 等);
// scheme 放宽为任意 `scheme://`。无后缀路径的片段起点落在 URL 内(查询串 `?next=src/x.ts`)时不算。
// 同 TERMINAL_URL_REGEX:URL 在中文标点处结束(`https://x.com/a。src/b.ts` 后面的路径照常识别)
const URL_RE = new RegExp(`[A-Za-z][\\w+.-]*://[^\\s"'!*(){}|\\\\^<>\`${CJK_TERMINATORS}]*[^\\s"':,.!?{}|\\\\^~[\\]\`()<>${CJK_TERMINATORS}]`, 'g');

/**
 * `file://` URI → 本地路径(VSCode 对 `file://` 候选 URI.parse 后用 fsPath;规则同 Node fileURLToPath):主机须为空或
 * localhost;去掉查询 / 片段;含编码的分隔符(%2F / %5C)或非法百分号编码 → null;百分号解码;`/C:/…` → `C:/…`(Windows 盘符)。
 * 不是 file:// → 原样。
 */
export function fileUriToPath(text: string): string | null {
  const m = /^file:\/\/([^/]*)(\/[^?#]*)/i.exec(text);
  if (!m) return /^file:/i.test(text) ? null : text;
  if (m[1] !== '' && m[1]!.toLowerCase() !== 'localhost') return null;
  if (/%(?:2f|5c)/i.test(m[2]!)) return null;
  let path: string;
  try {
    path = decodeURIComponent(m[2]!);
  } catch {
    return null;
  }
  return /^\/[A-Za-z]:(?:[\\/]|$)/.test(path) ? path.slice(1) : path;
}

/** 候选(可能是 file:// URI)→ 本地路径;不像文件路径 → null。 */
function localPathCandidate(text: string): string | null {
  const path = fileUriToPath(text);
  return path !== null && isPathCandidate(path) ? path : null;
}

/** path 里最后一个没有配对(其后没有同类右括号与之配对)的全角左括号的下标;没有 → -1。 */
function lastUnclosedCjkOpener(path: string): number {
  const open = new Map<string, number>(); // 右括号 → 其后尚未配对的个数(从右往左数)
  for (let i = path.length - 1; i >= 0; i--) {
    const ch = path[i]!;
    if (CJK_BRACKETS[ch] !== undefined) open.set(ch, (open.get(ch) ?? 0) + 1);
    else if (CJK_OPENERS.includes(ch)) {
      const closer = Object.keys(CJK_BRACKETS).find((c) => CJK_BRACKETS[c] === ch)!;
      const n = open.get(closer) ?? 0;
      if (n === 0) return i;
      open.set(closer, n - 1);
    }
  }
  return -1;
}

/** 带行列后缀的链接(Ported from VSCode detectLinksViaSuffix;链接范围含路径前的引号与整个后缀)。 */
function linksViaSuffix(text: string): Candidate[] {
  const out: Candidate[] = [];
  for (const m of text.matchAll(LINK_SUFFIX_RE)) {
    const g = m.groups!;
    const suffixStart = m.index;
    const suffixEnd = suffixStart + m[0].length;
    // 后缀后紧跟 `/`(git diff 的 `1/` 前缀等):不是行列后缀
    if (text[suffixEnd] === '/') continue;
    const pathMatch = PATH_BEFORE_SUFFIX_RE.exec(text.slice(0, suffixStart));
    if (!pathMatch?.groups?.path) continue;
    let start = pathMatch.index;
    let path = pathMatch.groups.path;
    let prefixLength = 0;
    const quotes = /^['"]+/.exec(path)?.[0];
    if (quotes) {
      path = path.slice(quotes.length);
      if (path.trim().length === 0) continue;
      prefixLength = quotes.length;
      // 多个引号作前缀时,后缀首字符与最后一个前缀引号相同 → 只留这一个(`echo "'foo' on line 1"` 的前缀是 `'`)
      if (quotes.length > 1 && /['"]/.test(m[0][0]!) && quotes[quotes.length - 1] === m[0][0]) {
        start += quotes.length - 1;
        prefixLength = 1;
      }
    }
    // 后缀前的路径从最后一个没有配对的全角左括号之后起(`修改了（src/a.ts:1）和（src/b.ts:2` 的 b.ts):此前从行首起整段都当路径,
    // 每个后缀一个垃圾候选,一行多个 `（文件:行）` 时后面的被挤出名额(全角括号是 Continuo 自己的扩展,VSCode 无此路径)。
    // 括号前一段像路径(含分隔符)、且没有闭合过的全角括号 / 空白时,整段也可能就是路径(`/p/资料（旧/a.py`,VSCode 取整段)→ 整段
    // 另作候选(`修改了（src/a.ts:1` 的「修改了」不像路径,不生成)。在剥掉引号前缀之后再截,链接范围仍从引号起
    let full: string | null = null;
    const fullStart = start + prefixLength;
    const cut = lastUnclosedCjkOpener(path);
    if (cut >= 0) {
      const head = path.slice(0, cut);
      if (/[/\\]/.test(head) && !CJK_CLOSED_BEFORE_RE.test(head)) full = path;
      path = path.slice(cut + 1);
      if (path === '') {
        if (full === null) continue;
        path = full;
        full = null;
      } else if (full !== null && prefixLength > 0) {
        prefixLength += cut + 1; // 整段带引号前缀:括号后那段的链接同样从引号起(同 VSCode 共用 prefix)
      } else {
        // 括号前一段不是路径:引号(若有)在截断点之前,不属于括号后那段 → 链接从括号后起(范围不横跨前面的链接)
        start += prefixLength + cut + 1;
        prefixLength = 0;
      }
    }
    const line = positiveInt(g.row0 ?? g.row1 ?? g.row2);
    const column = line === undefined ? undefined : positiveInt(g.col0 ?? g.col1 ?? g.col2);
    const pathStart = start + prefixLength;
    // 有引号前缀时链接从前缀起(括号之后的候选也一样,同 VSCode 共用 prefix),否则从路径起
    // `:行号` 后缀前无扩展名、无分隔符的文件名(`Makefile:12`、`Dockerfile:5`)同样是候选(VSCode detectLinksViaSuffix 不要求扩展名,
    // 由解析确认存在):须以字母开头(排除 `12:30`)。其它后缀形态(`word 3`)照旧要求像路径,免得一般词句都去解析。
    const colonSuffix = m[0][0] === ':';
    const push = (from: number, p: string, spare = false) => {
      const local = localPathCandidate(p);
      const bare = local === null && colonSuffix && BARE_FILE_NAME.test(p);
      const linkStart = prefixLength > 0 ? start : from;
      const linkPath = local ?? p;
      // 同一片段只收一次(按范围 + 路径:有引号前缀时括号前后两个候选范围相同、路径不同,都留给解析判断)
      if ((local !== null || bare) && !out.some((c) => c.start === linkStart && c.end === suffixEnd && c.path === linkPath)) {
        out.push({ path: linkPath, line, column, start: linkStart, end: suffixEnd, ...(bare ? { bare } : spare ? { spare } : null) });
      }
    };
    if (full !== null) push(fullStart, full, true);
    // 路径末尾的 `.` `"` `'` `[` `]` 逐个剥掉另作候选(VSCode terminalLocalLinkDetector specialEndCharRegex,对每个候选都做):
    // `Updated src/a.ts. 12 lines`、`"src/a.ts", 3`、`[src/a.ts] 3` —— 后缀前取到的是 `src/a.ts.` / `src/a.ts"`,解析不到,无后缀那一遍
    // 又因范围重叠被挡掉。剥后仍带双引号、不在词中的单引号、没有配对的左方括号的(`modules["index.js`、`file='main.py`、`[src/a.ts`;
    // `report[1].pdf`、`app/[id]/page.tsx`、`don't.md` 照留)不要:整段本不是路径,占住范围反而把无后缀
    // 那一遍的 `index.js` 挡掉。有剥出的候选时原串(多半不存在)名额排后,不挤掉同一行别的链接。
    const pushTrimmed = (from: number, whole: string) => {
      const trimmed: string[] = [];
      // 每个候选最多剥 MAX_TRIMMED_END_CHARS 个:括号后的每段都剥,不设上限时「括号数 × 尾字符数」个候选(1000 字符的一行几十秒)
      for (let p = whole, n = 0; n < MAX_TRIMMED_END_CHARS && SPECIAL_END_RE.test(p); n += 1) {
        p = p.slice(0, -1);
        if (p !== '' && !NOT_A_PATH_RE.test(p)) trimmed.push(p);
      }
      push(from, whole, trimmed.length > 0);
      // 剥到底的那个最可能是真实路径;中间的(`src/a.ts..`、`src/a.ts.`)名额同样排后,不挤掉同一行别的链接
      trimmed.forEach((p, i) => push(from, p, i < trimmed.length - 1));
    };
    pushTrimmed(pathStart, path);
    // 路径里有左括号(且其后不是右括号):括号之后的部分也作候选(`foo(bar/x.ts:3`)
    for (const b of path.matchAll(/[[(](?![\])])/g)) pushTrimmed(pathStart + b.index + 1, path.slice(b.index + 1));
    // 括号已闭合的(`修改了（src/a.ts）和（src/b.ts:4`的 a.ts)不带这个后缀,另作无行号候选;只有延伸到后缀的才带(此前 a.ts 也套上了
    // `:4`、链接范围横跨到 b.ts:4,悬停 b.ts:4 打开的是 a.ts 第 4 行)
    // 路径前紧挨着全角左括号(`（src/a.ts）和（src/b.ts:4`,路径首字符不能是括号)→ 连它一起配对,开头的那对同样识别。
    // 闭合的片段里自带行列后缀的(`（b.ts:4）和（c.ts:5` 的 `b.ts:4`)由它自己的后缀识别;同一片段只收一次
    const opener = prefixLength === 0 && pathStart > 0 && Object.values(CJK_BRACKETS).includes(text[pathStart - 1]!) ? 1 : 0;
    for (const w of wrappedPaths(pathStart - opener, text.slice(pathStart - opener, pathStart + path.length))) {
      if (!w.closed) push(w.start, w.path);
      else if (!/:\d/.test(w.path) && !out.some((c) => c.start === w.start && c.path === w.path)) {
        out.push({ path: w.path, line: undefined, column: undefined, start: w.start, end: w.start + w.path.length });
      }
    }
  }
  return out;
}

/**
 * 从一行文本识别文件路径候选(纯函数;是否存在由 main 解析确认)。按起点排序,互不重叠的无后缀路径补在带后缀的之间。
 * keep:只要这些候选(悬停行上的);名额(MAX_LINKS_PER_LINE)在筛过之后算,像路径的候选优先、无扩展名的裸词(`web:8080`)只填剩余名额
 *(此前先截名额再按悬停行筛、裸词与路径同等占名额:一行里十来个 `host:port` 把真正的 `src/app.ts:3` 挤掉)。
 */
export function parseTerminalFileLinks(text: string, keep?: (link: ParsedTerminalLink) => boolean): ParsedTerminalLink[] {
  if (text.length > MAX_LINK_LINE_LENGTH) return [];
  const withSuffix = linksViaSuffix(text);
  const out: Candidate[] = [...withSuffix];
  const overlaps = (start: number, end: number) => out.some((l) => start < l.end && end > l.start);
  for (const m of text.matchAll(FILE_URI_RE)) {
    const uri = m[0].replace(/\.+$/, '');
    const end = m.index + uri.length;
    const path = localPathCandidate(uri);
    if (path !== null && !overlaps(m.index, end)) out.push({ path, line: undefined, column: undefined, start: m.index, end });
  }
  const gitDiffLine = GIT_DIFF_LINE_RE.test(text);
  const gitDiffHeader = text.startsWith('diff --git');
  const urls = [...text.matchAll(URL_RE)].map((m) => [m.index, m.index + m[0].length] as const);
  for (const m of text.matchAll(PATH_RE)) {
    let start = m.index;
    // `https://x/y` 的 `//x/y`、`foo:bar` 的 `bar`:冒号后的片段不是独立路径;URL 查询串里 `?` `&` 之后的片段同样不算
    // (URL 交给 WebLinksAddon)。
    // 全角括号包住的路径按原片段配对(开头的左括号也算一对:`（src/a.ts）和（src/b.ts）`)
    const wrapped = wrappedPaths(start, m[0]).map((w) => [w.start, w.path] as const);
    // 冒号后的片段整体不算,其中括号包住的路径照常(`（src/a.ts:3）和（src/b.ts）` 的 b.ts)
    const afterColon = start > 0 && text[start - 1] === ':';
    if (afterColon && wrapped.length === 0) continue;
    if (urls.some(([s, e]) => start >= s && start < e)) continue;
    // 句末标点不属于路径(`see src/a.ts.`)。
    let path: string;
    [start, path] = trimPathEdges(start, m[0]);
    if ((gitDiffLine && start === 4) || (gitDiffHeader && GIT_DIFF_PREFIX_RE.test(path))) {
      path = path.slice(2);
      start += 2;
    }
    for (const [s, p] of wrapped.length > 0 ? wrapped : [[start, path] as const]) {
      if (!isPathCandidate(p) || overlaps(s, s + p.length)) continue;
      out.push({ path: p, line: undefined, column: undefined, start: s, end: s + p.length });
    }
  }
  const kept = keep ? out.filter(keep) : out;
  const rank = (l: Candidate) => (l.bare ? 2 : l.spare ? 1 : 0);
  const chosen = [0, 1, 2].flatMap((r) => kept.filter((l) => rank(l) === r)).slice(0, MAX_LINKS_PER_LINE);
  chosen.sort((a, b) => a.start - b.start);
  return chosen.map(({ bare: _bare, spare: _spare, ...link }) => link);
}

interface LogicalLine {
  readonly text: string;
  /** 文本每个 UTF-16 下标 → 所在单元格(0 起 x / 缓冲行号)与该格宽度。 */
  readonly xs: number[];
  readonly ys: number[];
  readonly widths: number[];
}

/**
 * 读取包含缓冲行 row(0 起)的逻辑行(含软换行的前后行),建立文本下标 → 单元格映射(宽字符按 1 个下标占 2 格)。逻辑行很长时只取
 * row 前后各 ceil(MAX_LINK_LENGTH / 列数) 行(VSCode terminalLinkDetectorAdapter maxLineContext):此前整条逻辑行超过
 * MAX_LINK_LINE_LENGTH 就整条不扫,软换行的长输出里任何一行都不出链接。
 */
function readLogicalLine(term: Terminal, row: number): LogicalLine {
  const buffer = term.buffer.active;
  const context = Math.ceil(MAX_LINK_LENGTH / Math.max(1, buffer.getLine(row)?.length ?? 1));
  let start = row;
  while (start > 0 && row - start < context && buffer.getLine(start)?.isWrapped) start -= 1;
  const xs: number[] = [];
  const ys: number[] = [];
  const widths: number[] = [];
  let text = '';
  let cell: IBufferCell | undefined;
  for (let y = start; y < buffer.length && y <= row + context; y += 1) {
    const line = buffer.getLine(y);
    if (!line || (y > start && !line.isWrapped)) break;
    // 下一行是软换行且以宽字符开头:本行末格可能是 xterm 为放不下的宽字符留的空格(提前折行),不拼进文本
    // (同 VSCode convertLinkRangeToBuffer「early wrapping」的 offset;getXtermLineContent 每行 translateToString(true))。
    const next = buffer.getLine(y + 1);
    const earlyWrap = next?.isWrapped === true && next.getCell(0)?.getWidth() === 2;
    for (let x = 0; x < line.length; x += 1) {
      cell = line.getCell(x, cell);
      if (!cell) break;
      const width = cell.getWidth();
      if (width === 0) continue; // 宽字符的后半格
      if (earlyWrap && x === line.length - 1 && cell.getChars() === '') continue;
      const chars = cell.getChars() || ' ';
      for (let k = 0; k < chars.length; k += 1) {
        xs.push(x);
        ys.push(y);
        widths.push(width);
      }
      text += chars;
    }
  }
  return { text, xs, ys, widths };
}

export interface TerminalFileLinkDeps {
  /** 终端当前 cwd(缓存键:cwd 变了相对路径要重新解析)。 */
  readonly getCwd: () => string | undefined;
  /** main 解析:每个候选 → 存在的普通文件绝对路径或 null;失败 → null(本次不显示链接)。 */
  readonly resolve: (paths: readonly string[]) => Promise<readonly (string | null)[] | null>;
  /** 修饰键单击:在编辑器打开并定位。 */
  readonly open: (absPath: string, line: number | undefined, column: number | undefined, event: MouseEvent) => void;
  readonly hover?: (event: MouseEvent, text: string) => void;
  readonly leave?: (event: MouseEvent, text: string) => void;
  readonly now?: () => number;
}

/** 解析结果缓存:(cwd, 路径) → 在途或已完成的解析(带时间戳,过期重解析)。 */
function createResolveCache(deps: TerminalFileLinkDeps) {
  const now = deps.now ?? Date.now;
  const cache = new Map<string, { readonly at: number; readonly value: Promise<string | null> }>();
  return (paths: readonly string[]): Promise<(string | null)[]> => {
    const cwd = deps.getCwd() ?? '';
    const t = now();
    const result: Promise<string | null>[] = [];
    const missing: string[] = [];
    const settle: Array<(v: string | null) => void> = [];
    for (const p of paths) {
      const key = `${cwd}\0${p}`;
      const hit = cache.get(key);
      if (hit && t - hit.at < RESOLVE_CACHE_TTL_MS) {
        result.push(hit.value);
        continue;
      }
      const value = new Promise<string | null>((resolve) => settle.push(resolve));
      missing.push(p);
      if (cache.size >= RESOLVE_CACHE_MAX_ENTRIES) cache.clear();
      cache.set(key, { at: t, value });
      result.push(value);
    }
    if (missing.length > 0) {
      void deps.resolve(missing).then(
        (resolved) => {
          missing.forEach((p, i) => {
            const v = resolved?.[i] ?? null;
            // 解析失败(IPC 出错)不缓存,下次悬停重试。
            if (resolved === null) cache.delete(`${cwd}\0${p}`);
            settle[i]!(v);
          });
        },
        () => {
          missing.forEach((p, i) => {
            cache.delete(`${cwd}\0${p}`);
            settle[i]!(null);
          });
        },
      );
    }
    return Promise.all(result);
  };
}

/** xterm link provider:悬停行内存在的文件路径显示为链接(见文件头)。 */
export function createTerminalFileLinkProvider(term: Terminal, deps: TerminalFileLinkDeps): ILinkProvider {
  const resolveCached = createResolveCache(deps);
  return {
    provideLinks(bufferLineNumber, callback) {
      const row = bufferLineNumber - 1;
      const logical = readLogicalLine(term, row);
      const parsed = parseTerminalFileLinks(logical.text, (l) => logical.ys[l.start]! <= row && logical.ys[l.end - 1]! >= row);
      if (parsed.length === 0) {
        callback(undefined);
        return;
      }
      void resolveCached(parsed.map((l) => l.path)).then((resolved) => {
        const links: ILink[] = [];
        parsed.forEach((l, i) => {
          const abs = resolved[i];
          if (!abs) return;
          const last = l.end - 1;
          links.push({
            text: logical.text.slice(l.start, l.end),
            range: {
              start: { x: logical.xs[l.start]! + 1, y: logical.ys[l.start]! + 1 },
              end: { x: logical.xs[last]! + logical.widths[last]!, y: logical.ys[last]! + 1 },
            },
            decorations: { pointerCursor: true, underline: true },
            activate: (event) => deps.open(abs, l.line, l.column, event),
            hover: deps.hover,
            leave: deps.leave,
          });
        });
        callback(links.length > 0 ? links : undefined);
      });
    },
  };
}
