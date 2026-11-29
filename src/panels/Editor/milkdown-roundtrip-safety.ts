import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

/**
 * Syntax known to be unsafe for Milkdown/Crepe markdown round-tripping.
 *
 * Fenced code blocks (including ```mermaid diagrams) round-trip unchanged and
 * are deliberately not flagged.
 *
 * Covers the reported corruption classes: YAML frontmatter, wiki-links and
 * reference-style link definitions (`[ref]: url` — Milkdown inlines
 * `[text][ref]` and drops the definition). MDX, inline HTML, and custom
 * directives are not detected here; those remain protected by Source being
 * the default and Edit being an explicit opt-in.
 *
 * Math (`$…$` / `$$…$$`) is not flagged: the Latex feature parses it into math
 * nodes and writes unchanged formulas back verbatim (see milkdown-math).
 *
 * Irregular GFM tables (a body row with more or fewer cells than the header —
 * typically a `|` inside inline code, which GFM still splits on) are flagged:
 * Milkdown's table normalization pads every row to the widest one, shifting
 * the unedited rows' cells into other columns when the table is saved. A cheap
 * text pre-check runs first; only its hits are confirmed with a real
 * remark-gfm parse, so regular tables followed by a list / heading / quote /
 * HTML block, and tables shown inside fenced code, are not flagged.
 */
export function isMilkdownUnsafe(content: string): boolean {
  // wiki-link / 引用定义 / 表格只看正文:围栏代码块 / 行内代码里的 `[[`(TOML `[[bin]]`、bash `if [[ … ]]`)原样往返,不是 wiki-link。
  if (hasYamlFrontmatter(content)) return true;
  const body = stripCode(content);
  return hasWikiLink(body) || hasLinkDefinition(body) || hasIrregularTable(body, content);
}

/** 表格行按未转义的 `|` 拆成单元格(去掉首尾竖线与两侧空白)。GFM 里行内代码中的 `|` 同样拆格。 */
export function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  let backslashes = 0;
  for (let i = s.length - 2; i >= 0 && s[i] === '\\'; i -= 1) backslashes += 1;
  if (s.endsWith('|') && backslashes % 2 === 0) s = s.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!;
    if (ch === '\\' && i + 1 < s.length) {
      cell += ch + s[i + 1]!;
      i += 1;
    } else if (ch === '|') {
      cells.push(cell.trim());
      cell = '';
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

/*
 * 不规整表格(某行格数 ≠ 表头)。两步:
 *  1. 纯文本快判(线性,每次按键都跑):表头 + 分隔行(格数相同才是表格)之后,到空行为止的每一行都按表格行数格,格数 ≠ 表头
 *     → 候选。行首的引用 `>` 先去掉再认;表头行另把行首的 `>` / 列表标记 / 空白反复剥光再认一次(`- > | a |`、`- - | a |`、
 *     `1. 1. | a |` 这类两层容器写在同一行;剥掉的前缀不含 `|`,格数只可能是这两种)。只在空行停、不认围栏 / HTML 块,是 GFM
 *     判定的超集:会把表格后紧接的标题 / 列表项 / 引用 / 分隔线 / HTML 行、围栏里示范的表格也算进去。
 *  2. 有候选才用 remark-gfm 实际解析确认,以解析出的表格(含引用 / 列表里的)行格数为准 —— GFM 表格遇空行或另一个块级结构
 *     即结束(spec 201/202),围栏 / HTML 块里的不是表格。只解析候选所在的一段:从候选表头往前最近的「顶层段首」(见
 *     topLevelStarts)到候选结束的空行 —— 段首之前的内容不影响段内的块结构,块结构逐行确定、后文不改前文;每段按原文记结果
 *     (多个候选各自一段),在候选之前 / 之后打字都不重复解析整篇。一段整个落在段首处开的引用块 / 列表项里(整篇都在引用里的
 *     文档没有别的段首)→ 剥掉这层容器,在内容里按同样规则再切段(见 containerContent)。
 */
const TABLE_DELIMITER = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/;
const QUOTE_PREFIX = /^(?:[ \t]*>)*/;
const CONTAINER_PREFIX = /^(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)]))*/;
const LINE_BREAK = /\r\n|\n|\r/;

function hasIrregularTable(body: string, content: string): boolean {
  const candidates = irregularTableCandidates(body);
  if (candidates.length === 0) return false;
  // body 与 content 行数相同(stripCode 只把代码行换成空行、去掉文首 BOM)
  const lines = (content.charCodeAt(0) === 0xfeff ? content.slice(1) : content).split(LINE_BREAK);
  return candidatesConfirmed(lines, candidates, 0);
}

type Candidate = { header: number; end: number };
const MAX_CONTAINER_DEPTH = 8;

/** lines 当作一篇文档:候选按段解析确认;一段整个落在段首处开的引用块 / 列表项里 → 剥掉这一层容器在内容里再切段(递归)。 */
function candidatesConfirmed(lines: readonly string[], candidates: readonly Candidate[], depth: number): boolean {
  const starts = topLevelStarts(lines, candidates[candidates.length - 1]!.header);
  const segments: { start: number; end: number; candidates: Candidate[] }[] = [];
  let s = 0;
  for (const c of candidates) {
    while (s + 1 < starts.length && starts[s + 1]! <= c.header) s += 1;
    const last = segments[segments.length - 1];
    if (last && starts[s]! < last.end) {
      last.end = c.end;
      last.candidates.push(c);
    } else segments.push({ start: starts[s]!, end: c.end, candidates: [c] });
  }
  return segments.some((g) => {
    const inner = depth < MAX_CONTAINER_DEPTH ? containerContent(lines, g.start, g.end) : null;
    if (inner === null) return parsesToIrregularTable(lines.slice(g.start, g.end).join('\n'));
    const shifted = g.candidates.map((c) => ({ header: c.header - g.start, end: c.end - g.start }));
    return candidatesConfirmed(inner, shifted, depth + 1);
  });
}

/*
 * 段 [start, end) 整个落在第 start 行开的同一个容器里时,剥掉这层容器后的内容行(与原行一一对应);否则 null。段首处文档级
 * 没有未闭合块、上一行是空行(或文首),第 start 行开的引用块 / 列表项就是新容器,其内容本身按一篇文档解析(CommonMark 容器
 * 定义),表格结构与在容器里相同。只认能证明的两种:
 *  - 引用块:每行都有 `>` 标记(没有惰性续行),去掉 ` {0,3}>` 与其后一个可选空格;
 *  - 列表项:首行 ` {0,3}(?:[-*+]|\d{1,9}[.)])` + 1-4 个空格 + 正文(不是分隔线),内容列 W = 正文起点;其余行空白或缩进 ≥ W
 *   (没有惰性续行、没有同级的下一项),去掉 W 列。
 * tab 先按原列号展开成空格(块结构只看列数;表格格数不受影响),剥掉前缀后的缩进与原来一致。
 */
const QUOTE_MARKER = /^ {0,3}> ?/;
const LIST_ITEM_START = /^( {0,3}(?:[-*+]|\d{1,9}[.)]))( {1,4})(?=[^ ])/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

function containerContent(lines: readonly string[], start: number, end: number): string[] | null {
  const first = expandTabs(lines[start]!);
  const out: string[] = [];
  if (QUOTE_MARKER.test(first)) {
    for (let i = start; i < end; i += 1) {
      const line = i === start ? first : expandTabs(lines[i]!);
      const m = QUOTE_MARKER.exec(line);
      if (!m) return null;
      out.push(line.slice(m[0].length));
    }
    return out;
  }
  const m = LIST_ITEM_START.exec(first);
  if (!m || THEMATIC_BREAK.test(first)) return null;
  const width = m[0].length;
  out.push(first.slice(width));
  for (let i = start + 1; i < end; i += 1) {
    const line = expandTabs(lines[i]!);
    if (isBlankLine(line)) out.push('');
    else if (indentOf(line).col >= width) out.push(line.slice(width));
    else return null;
  }
  return out;
}

/** tab 按所在列展开到下一个 4 的倍数。 */
function expandTabs(line: string): string {
  if (!line.includes('\t')) return line;
  let out = '';
  for (const ch of line) out += ch === '\t' ? ' '.repeat(4 - (out.length % 4)) : ch;
  return out;
}

/** 快判:候选表格(表头行号、表格之后那一行的行号,不含),按行号升序。 */
function irregularTableCandidates(content: string): { header: number; end: number }[] {
  const found: { header: number; end: number }[] = [];
  if (!content.includes('|') || !content.includes('-')) return found;
  const lines = content.split(LINE_BREAK);
  const strip = (line: string): string => line.replace(QUOTE_PREFIX, '').trim();
  for (let i = 1; i < lines.length; i += 1) {
    const delimiter = strip(lines[i]!);
    if (!delimiter.includes('-') || !TABLE_DELIMITER.test(delimiter)) continue;
    const header = strip(lines[i - 1]!);
    if (!header.includes('|') && !delimiter.includes('|')) continue; // `text\n---` 是 Setext 标题
    const columns = splitTableRow(delimiter).length;
    const isHeader = (h: string): boolean => splitTableRow(h).length === columns;
    if (!isHeader(header) && !isHeader(header.replace(CONTAINER_PREFIX, '').trim())) continue;
    let j = i + 1;
    let candidate = false;
    for (; j < lines.length; j += 1) {
      const row = strip(lines[j]!);
      if (row === '') break;
      if (splitTableRow(row).length !== columns) candidate = true;
    }
    if (candidate) found.push({ header: i - 1, end: j });
    i = j; // 表格行不会再当分隔行(线性)
  }
  return found;
}

/*
 * 顶层段首:空行(或只有引用标记的空引用行,其后不带 `>` 的行结束引用块)之后第 0 列的非空行,且此时文档级没有可能未闭合的围栏代码块 / HTML 块。空行已结束段落与引用、第 0 列的行
 * 结束所有列表项(空行后没有惰性续行)与缩进代码,能跨过这里的只有文档级的围栏与 HTML 块(类型 1-5 可跨空行)—— 故从段首
 * 单独解析与整篇解析在段内结构相同(列表项另起一个列表不影响项内的表格)。例外:micromark 的文档级缩进代码块跨空行向后看,
 * 其后第一行按「打断」处理(空列表项、非 1 起的有序列表成了段落续行),故上一个非空行缩进 ≥ 4 列时不认段首。
 *
 * 文档级的开合只能按行猜(缩进 1-3 列的围栏可能在列表项里),所以并行跟踪所有可能的状态,只在每种可能都确定没有未闭合块时
 * 才认段首;猜错只会少认段首(多解析一些),不会多认:
 *  - N:文档级没有未闭合块。第 0 列的行按文档级规则确定;缩进 ≥ 4 列的行不会开文档级块;缩进 1-3 列的围栏 / HTML 行两种都留。
 *  - F<符><长度>:文档级围栏代码块未闭合,缩进 ≤ 3 列、同字符且不短于开栏的闭栏行闭合。
 *  - H1-H5:文档级 HTML 块(类型 1-5),出现结束标记的行闭合;H6:其它 `<` 开头的行可能开了 HTML 块(类型 6/7),遇空行结束。
 *    开始 / 结束条件照 CommonMark 4.6 与 micromark html-flow:类型 1 的标签名后只能是空格 / tab / `>` / 行尾(`<pre/>` 是
 *    类型 7);开栏行上的结束标记可与开始标记重叠(`<!-->`、`<!--->` 是闭合的注释,`<?>` 是闭合的处理指令)。
 *  - L<符><长度>:<列>:列表项里的围栏(文档级等同 N),列 ≥ 开栏列的行一定还在项里,第 0 列的行结束列表项。
 */
const LIST_ITEM_FENCE = /^(?:[-*+]|(\d{1,9})[.)])(?:[ \t]+(?:[-*+]|\d{1,9}[.)]))*[ \t]+((?:`{3,}|~{3,}).*)$/;
/** [开始, 结束, 开栏行上从第几个字符起找结束标记(可与开始标记重叠)]。 */
const HTML_BLOCKS: readonly (readonly [RegExp, RegExp, number])[] = [
  [/^<(?:pre|script|style|textarea)(?=[ \t>]|$)/i, /<\/(?:pre|script|style|textarea)>/i, 4],
  [/^<!--/, /-->/, 2],
  [/^<\?/, /\?>/, 1],
  [/^<!\[CDATA\[/, /\]\]>/, 9],
  [/^<![A-Za-z]/, />/, 3],
];
const MAX_STATES = 64;
/** 只有引用标记的行(` {0,3}>`,可多层);缩进 ≥ 4 列的不是引用(缩进代码 / 段落续行)。 */
const QUOTE_BLANK = /^ {0,3}(?:>[ \t]*)+$/;

function topLevelStarts(lines: readonly string[], upTo: number): number[] {
  const starts = [0];
  let states = new Set(['N']);
  let lastIndented = false; // 上一个非空行(空引用行不算)缩进 ≥ 4 列(引用行按 `>` 之后的正文算)
  for (let i = 0; i <= upTo && i < lines.length; i += 1) {
    const line = lines[i]!;
    const blank = isBlankLine(line);
    const prevBlank = i === 0 || isBlankLine(lines[i - 1]!);
    const quoteBlank = !blank && QUOTE_BLANK.test(line);
    // 空引用行之后第 0 列不带 `>` 的行同样是段首:引用里的段落已被空引用行结束,这一行不是惰性续行,引用块到此结束
    const afterBlank = prevBlank || (QUOTE_BLANK.test(lines[i - 1]!) && line[0] !== '>');
    if (i > 0 && afterBlank && !blank && line[0] !== ' ' && line[0] !== '\t' && !lastIndented) {
      if ([...states].every((st) => st === 'N' || st[0] === 'L')) starts.push(i);
    }
    if (!blank && !quoteBlank) lastIndented = indentOf(line.replace(QUOTE_PREFIX, '')).col >= 4;
    const next = new Set<string>();
    for (const st of states) stepState(st, line, prevBlank, next);
    if (next.size > MAX_STATES) break; // 病态输入:之后不再认段首(多解析,结果仍对)
    states = next;
  }
  return starts;
}

function isBlankLine(line: string): boolean {
  return /^[ \t]*$/.test(line);
}

/** 行首缩进的列数(tab 进到下一个 4 的倍数)与正文起点。 */
function indentOf(line: string): { col: number; at: number } {
  let col = 0;
  let at = 0;
  for (; at < line.length; at += 1) {
    if (line[at] === ' ') col += 1;
    else if (line[at] === '\t') col += 4 - (col % 4);
    else break;
  }
  return { col, at };
}

/** 第 index 个字符所在的列(tab 进到下一个 4 的倍数)。 */
function columnAt(line: string, index: number): number {
  let col = 0;
  for (let i = 0; i < index; i += 1) col += line[i] === '\t' ? 4 - (col % 4) : 1;
  return col;
}

/** 围栏开栏行(正文部分)→ `<符><长度>`;反引号围栏的 info 不得含反引号。 */
function fenceKey(rest: string): string | null {
  const m = FENCE_OPEN.exec(rest);
  if (!m || (m[1]![0] === '`' && m[2]!.includes('`'))) return null;
  return `${m[1]![0]}${m[1]!.length}`;
}

function isFenceClose(rest: string, key: string): boolean {
  const m = /^(`+|~+)[ \t]*$/.exec(rest);
  return !!m && m[1]![0] === key[0] && m[1]!.length >= Number(key.slice(1));
}

function stepState(st: string, line: string, prevBlank: boolean, out: Set<string>): void {
  const { col, at } = indentOf(line);
  const blank = at === line.length;
  const rest = line.slice(at);
  switch (st[0]) {
    case 'F':
      out.add(col <= 3 && isFenceClose(rest, st.slice(1)) ? 'N' : st);
      return;
    case 'H':
      if (st === 'H6') out.add(blank ? 'N' : st);
      else out.add(HTML_BLOCKS[Number(st[1]) - 1]![1].test(line) ? 'N' : st);
      return;
    case 'L': {
      const sep = st.lastIndexOf(':');
      const key = st.slice(1, sep);
      const k = Number(st.slice(sep + 1));
      if (blank) out.add(st);
      else if (col === 0) stepNone(line, col, at, prevBlank, out); // 列表项结束,这一行回到文档级
      else if (col >= k) {
        // 项的内容列 W ∈ [k - 3, k]:列 ≤ k 的闭栏行一定闭合,列 ≥ k + 4 的一定是内容
        const close = isFenceClose(rest, key) && col < k + 4;
        if (close) out.add('N');
        if (!close || col > k) out.add(st);
      } else {
        // 可能还在项里(内容或闭栏),也可能项已结束
        out.add(st);
        if (isFenceClose(rest, key)) out.add('N');
        stepNone(line, col, at, prevBlank, out);
      }
      return;
    }
    default:
      stepNone(line, col, at, prevBlank, out);
  }
}

function stepNone(line: string, col: number, at: number, prevBlank: boolean, out: Set<string>): void {
  if (at === line.length || col >= 4) {
    out.add('N');
    return;
  }
  const rest = line.slice(at);
  const fence = fenceKey(rest);
  if (fence) {
    out.add(`F${fence}`);
    if (col > 0) out.add(`L${fence}:${col}`);
    return;
  }
  if (rest[0] === '<') {
    const type = HTML_BLOCKS.findIndex(([start]) => start.test(rest));
    if (type < 0) {
      out.add('N');
      out.add('H6');
      return;
    }
    const [, end, from] = HTML_BLOCKS[type]!;
    if (end.test(rest.slice(from))) out.add('N');
    else {
      out.add(`H${type + 1}`);
      if (col > 0) out.add('N');
    }
    return;
  }
  const m = LIST_ITEM_FENCE.exec(rest);
  const fenceInItem = m ? fenceKey(m[2]!) : null;
  if (m && fenceInItem) {
    out.add(`L${fenceInItem}:${columnAt(line, line.length - m[2]!.length)}`);
    // 非 1 起的有序列表不能打断段落(那是段落续行,后面的围栏样行可能开文档级围栏)
    if (m[1] !== undefined && Number(m[1]) !== 1 && !prevBlank) out.add('N');
    return;
  }
  out.add('N');
}

interface MdNode {
  readonly type: string;
  readonly children?: readonly MdNode[];
}

let gfmParser: { parse(doc: string): unknown } | null = null;
/** 按段原文记的解析结果(最近用过的在后;多个候选段、多个编辑器交替判定都不互相挤掉)。 */
const parsedSegments = new Map<string, boolean>();
const MAX_PARSED_SEGMENTS = 16;

function parsesToIrregularTable(doc: string): boolean {
  const cached = parsedSegments.get(doc);
  if (cached !== undefined) {
    parsedSegments.delete(doc);
    parsedSegments.set(doc, cached);
    return cached;
  }
  gfmParser ??= unified().use(remarkParse).use(remarkGfm).freeze();
  const irregularIn = (node: MdNode): boolean => {
    if (node.type === 'table' && node.children && node.children.length > 0) {
      const columns = node.children[0]!.children?.length ?? 0;
      if (node.children.some((row) => (row.children?.length ?? 0) !== columns)) return true;
    }
    return (node.children ?? []).some(irregularIn);
  };
  const irregular = irregularIn(gfmParser.parse(doc) as MdNode);
  parsedSegments.set(doc, irregular);
  if (parsedSegments.size > MAX_PARSED_SEGMENTS) parsedSegments.delete(parsedSegments.keys().next().value!);
  return irregular;
}

/*
 * 去掉围栏代码块后的正文,只用于 wiki-link / 引用定义判定。误差只许偏向「不安全」(多锁 Source 无害;把真实 wiki-link 当代码
 * 藏掉 → 判安全 → Milkdown 往返破坏数据)。按行猜 CommonMark 块结构处处有反例(列表 / 引用 / HTML 块 / 缩进闭栏 /
 * 跨行行内代码),故只认可证明的形态,其余一律不剥:
 *  - 全文出现缩进的围栏样行、行首 `<`(HTML 块,类型 1-5 可跨空行)或 `$$`(数学块可跨空行)→ 整篇不剥。
 *  - 第 0 列的围栏行总在顶层开栏(可打断段落;列表项 / 引用的延续对非段落行不生效;第 0 列非空行结束缩进代码),
 *    闭栏同字符、不短于开栏、第 0 列(全文无缩进围栏样行,故不会漏认缩进闭栏);未闭合不剥。
 *  - 行内代码不剥(同段落可跨行,按行配对会把正文当代码)。
 * 单遍扫描,线性(每次按键都会判定)。
 */
const FENCE_LIKE_INDENTED = /^[ \t]+(?:`{3,}|~{3,})/;
const HTML_OR_MATH_LINE = /^ {0,3}(?:<|\$\$)/;
const FENCE_OPEN = /^(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^(`{3,}|~{3,})[ \t]*$/;

function stripCode(content: string): string {
  if (!content.includes('```') && !content.includes('~~~')) return content;
  // 文首 BOM 被 CommonMark 预处理丢弃:不去掉则第 0 行的围栏认不出,后续开闭栏整体错位(把正文当代码)。
  const lines = (content.charCodeAt(0) === 0xfeff ? content.slice(1) : content).split(/\r\n|\n|\r/);
  for (const line of lines) {
    if (FENCE_LIKE_INDENTED.test(line) || HTML_OR_MATH_LINE.test(line)) return content;
  }
  let open: { readonly at: number; readonly ch: string; readonly len: number } | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (open) {
      const m = FENCE_CLOSE.exec(line);
      if (m && m[1]![0] === open.ch && m[1]!.length >= open.len) {
        for (let k = open.at; k <= i; k += 1) lines[k] = '';
        open = null;
      }
      continue;
    }
    const m = FENCE_OPEN.exec(line);
    if (!m) continue;
    const run = m[1]!;
    if (run[0] === '`' && m[2]!.includes('`')) continue; // 反引号围栏的 info 不得含反引号(那是行内代码)
    open = { at: i, ch: run[0]!, len: run.length };
  }
  return lines.join('\n'); // 未闭合的 open 原样保留(保守)
}

function hasYamlFrontmatter(content: string): boolean {
  return findYamlFrontmatter(content) !== null;
}

export interface FrontmatterRange {
  /** YAML 正文起点(开栏 `---` 行之后). */
  readonly bodyStart: number;
  /** 闭栏 `---` 行的起点. */
  readonly bodyEnd: number;
  /** 闭栏行(含换行)之后的第一个字符. */
  readonly end: number;
}

export function findYamlFrontmatter(content: string): FrontmatterRange | null {
  let lineStart = content.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (
    content.charCodeAt(lineStart) !== 45 ||
    content.charCodeAt(lineStart + 1) !== 45 ||
    content.charCodeAt(lineStart + 2) !== 45
  ) {
    return null;
  }

  lineStart = readLineBreak(content, lineStart + 3);
  if (lineStart < 0) return null;
  const bodyStart = lineStart;

  while (lineStart < content.length) {
    if (
      content.charCodeAt(lineStart) === 45 &&
      content.charCodeAt(lineStart + 1) === 45 &&
      content.charCodeAt(lineStart + 2) === 45 &&
      isFenceTerminated(content, lineStart + 3)
    ) {
      const afterFence = lineStart + 3;
      return {
        bodyStart,
        bodyEnd: lineStart,
        end:
          afterFence === content.length
            ? afterFence
            : readLineBreak(content, afterFence),
      };
    }

    const nextLineStart = nextLine(content, lineStart);
    if (nextLineStart < 0) return null;
    lineStart = nextLineStart;
  }

  return null;
}

/**
 * Preview 专用的展示变换:把文首 YAML frontmatter 换成 `yaml` 围栏代码块。
 * CommonMark 会把 frontmatter 解析成「分隔线 + setext 标题」,只读预览里直接喂给
 * Milkdown 会显示成一条横线加一个大标题。Preview 不写回 store,所以这里只影响显示,
 * 文件内容不变。
 */
export function toPreviewMarkdown(content: string): string {
  const range = findYamlFrontmatter(content);
  if (!range) return content;
  const yaml = content
    .slice(range.bodyStart, range.bodyEnd)
    .replace(/\r\n/g, '\n')
    .replace(/\n$/, '');
  // 围栏须比正文里最长的反引号串更长,否则正文里的 ``` 会提前闭合代码块。
  let fence = '```';
  while (yaml.includes(fence)) fence += '`';
  return `${fence}yaml\n${yaml === '' ? '' : `${yaml}\n`}${fence}\n\n${content.slice(range.end)}`;
}

function readLineBreak(content: string, index: number): number {
  if (content.charCodeAt(index) === 13) {
    return content.charCodeAt(index + 1) === 10 ? index + 2 : -1;
  }
  return content.charCodeAt(index) === 10 ? index + 1 : -1;
}

function isFenceTerminated(content: string, index: number): boolean {
  return index === content.length || readLineBreak(content, index) >= 0;
}

function nextLine(content: string, index: number): number {
  for (let i = index; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) return i + 1;
  }
  return -1;
}

function hasWikiLink(content: string): boolean {
  let start = content.indexOf('[[', 0);
  while (start >= 0) {
    const bodyStart = start + 2;
    for (let i = bodyStart; i < content.length; i += 1) {
      if (content.charCodeAt(i) !== 93) continue;
      if (i > bodyStart && content.charCodeAt(i + 1) === 93) return true;
      break;
    }
    start = content.indexOf('[[', bodyStart);
  }
  return false;
}

/*
 * 引用式链接定义 `[label]: destination`(可在引用 / 列表项里;GFM 脚注 `[^1]:` 有对应节点,不算)。只认行首形态,
 * 段落中间同形的行(定义不能打断段落)也判不安全 —— 误差偏向「不安全」。
 */
const LINK_DEFINITION = /^ {0,3}(?:(?:>|[-*+]|\d{1,9}[.)])[ \t]*)*\[(?!\^)(?:[^\]\\\r\n]|\\.)+\]:/;

function hasLinkDefinition(content: string): boolean {
  if (!content.includes(']:')) return false;
  for (const line of content.split(/\r\n|\n|\r/)) {
    if (line.includes(']:') && LINK_DEFINITION.exec(line) !== null) return true;
  }
  return false;
}
