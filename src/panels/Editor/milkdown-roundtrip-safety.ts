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
 *     → 候选。行首的引用 `>` 先去掉再认,表头行另按去掉列表标记再认一次。只在空行停、不认围栏 / HTML 块,是 GFM 判定的超集:
 *     会把表格后紧接的标题 / 列表项 / 引用 / 分隔线 / HTML 行、围栏里示范的表格也算进去。
 *  2. 有候选才用 remark-gfm 实际解析确认,以解析出的表格(含引用 / 列表里的)行格数为准 —— GFM 表格遇空行或另一个块级结构
 *     即结束(spec 201/202),围栏 / HTML 块里的不是表格。块结构逐行确定、后文不改前文的结构,故只解析到最后一个候选结束的
 *     空行为止;同一前缀的结果记一份(在候选之后打字不重复解析)。
 */
const TABLE_DELIMITER = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/;
const QUOTE_PREFIX = /^[ \t]*(?:>[ \t]?)*/;
const LIST_MARKER = /^(?:[-*+]|\d{1,9}[.)])[ \t]+/;
const LINE_BREAK = /\r\n|\n|\r/;

function hasIrregularTable(body: string, content: string): boolean {
  const end = irregularTableCandidatesEnd(body);
  if (end === 0) return false;
  // body 与 content 行数相同(stripCode 只把代码行换成空行、去掉文首 BOM)
  const prefix = (content.charCodeAt(0) === 0xfeff ? content.slice(1) : content).split(LINE_BREAK, end).join('\n');
  return parsesToIrregularTable(prefix);
}

/** 快判:最后一个候选表格之后那一行的行号(不含);没有候选 → 0。 */
function irregularTableCandidatesEnd(content: string): number {
  if (!content.includes('|') || !content.includes('-')) return 0;
  const lines = content.split(LINE_BREAK);
  const strip = (line: string): string => line.replace(QUOTE_PREFIX, '').trim();
  let end = 0;
  for (let i = 1; i < lines.length; i += 1) {
    const delimiter = strip(lines[i]!);
    if (!delimiter.includes('-') || !TABLE_DELIMITER.test(delimiter)) continue;
    const header = strip(lines[i - 1]!);
    if (!header.includes('|') && !delimiter.includes('|')) continue; // `text\n---` 是 Setext 标题
    const columns = splitTableRow(delimiter).length;
    const isHeader = (h: string): boolean => splitTableRow(h).length === columns;
    if (!isHeader(header) && !isHeader(header.replace(LIST_MARKER, ''))) continue;
    let j = i + 1;
    let candidate = false;
    for (; j < lines.length; j += 1) {
      const row = strip(lines[j]!);
      if (row === '') break;
      if (splitTableRow(row).length !== columns) candidate = true;
    }
    if (candidate) end = j;
    i = j; // 表格行不会再当分隔行(线性)
  }
  return end;
}

interface MdNode {
  readonly type: string;
  readonly children?: readonly MdNode[];
}

let gfmParser: { parse(doc: string): unknown } | null = null;
let lastParsed: { readonly doc: string; readonly irregular: boolean } | null = null;

function parsesToIrregularTable(doc: string): boolean {
  if (lastParsed?.doc === doc) return lastParsed.irregular;
  gfmParser ??= unified().use(remarkParse).use(remarkGfm).freeze();
  const irregularIn = (node: MdNode): boolean => {
    if (node.type === 'table' && node.children && node.children.length > 0) {
      const columns = node.children[0]!.children?.length ?? 0;
      if (node.children.some((row) => (row.children?.length ?? 0) !== columns)) return true;
    }
    return (node.children ?? []).some(irregularIn);
  };
  const irregular = irregularIn(gfmParser.parse(doc) as MdNode);
  lastParsed = { doc, irregular };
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
