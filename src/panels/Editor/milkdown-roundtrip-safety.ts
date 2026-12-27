import { parse, postprocess, preprocess } from 'micromark';
import { gfm } from 'micromark-extension-gfm';
import { math } from 'micromark-extension-math';
import { hasMergeConflict } from '@/lib/merge-conflict-markers';

/**
 * Syntax known to be unsafe for Milkdown/Crepe markdown round-tripping.
 *
 * Fenced code blocks (including ```mermaid diagrams) round-trip unchanged and
 * are deliberately not flagged.
 *
 * Covers the reported corruption classes: YAML frontmatter, wiki-links,
 * reference-style link definitions (`[ref]: url` — Milkdown inlines
 * `[text][ref]` and drops the definition) and Git merge conflict markers
 * (`<<<<<<<` / `=======` / `>>>>>>>` parse as heading + setext underline +
 * nested quotes; rules as VSCode's merge-conflict extension, see
 * src/lib/merge-conflict-markers). MDX, inline HTML, and custom
 * directives are not detected here; those remain protected by Source being
 * the default and Edit being an explicit opt-in.
 *
 * Math (`$…$` / `$$…$$`) is not flagged: the Latex feature parses it into math
 * nodes and writes unchanged formulas back verbatim (see milkdown-math).
 *
 * Irregular GFM tables (a body row with more or fewer cells than the header —
 * typically a `|` inside inline code, which GFM still splits on) are flagged:
 * Milkdown's table normalization pads every row to the widest one, shifting
 * the unedited rows' cells into other columns when the table is saved. Header-only tables
 * (no body row) are flagged too: Milkdown's schema needs a body row, so the parser adds one with no cells,
 * and every edit touching that table is rejected (breaksTable). A cheap
 * text pre-check (a superset) runs first; only its hits are decided by a
 * parse of the whole document with the Milkdown parser's micromark syntax
 * (remark-gfm + remark-math, see milkdownMicromarkSyntax), so the verdict agrees with what Milkdown parses by
 * construction (regular tables followed by a list / heading / quote / HTML block, and tables shown inside fenced
 * code or a `$$` math block, are not flagged).
 */
export function isMilkdownUnsafe(content: string): boolean {
  return quickMilkdownUnsafe(content) ?? hasIrregularGfmTable(content);
}

/**
 * 快判(线性,不解析):frontmatter / 合并冲突标记(全文,含代码块里的,同 VSCode)/ 文首 U+FEFF / wiki-link / 引用定义 → true;没有不规整表格候选 → false;只差候选表格待 GFM 全文解析
 * 确认 → null(由 isMilkdownUnsafe 解析,或由调用方延后解析,见 editor.store 的 milkdownUnsafePending)。
 */
export function quickMilkdownUnsafe(content: string): boolean | null {
  // wiki-link / 引用定义 / 表格只看正文:围栏代码块 / 行内代码里的 `[[`(TOML `[[bin]]`、bash `if [[ … ]]`)原样往返,不是 wiki-link。
  if (hasYamlFrontmatter(content) || hasMergeConflict(content) || hasLeadingBom(content)) return true;
  const body = stripCode(content);
  if (hasWikiLink(body) || hasLinkDefinition(body)) return true;
  return hasIrregularTableCandidate(body) ? null : false;
}

/** 不安全的原因(milkdownUnsafeReasons)。 */
export type MilkdownUnsafeReason = 'frontmatter' | 'conflict' | 'wikiLink' | 'linkDefinition' | 'table' | 'bom';

/**
 * 正文以 U+FEFF 开头(磁盘上双 BOM 只去掉一个、源码模式粘贴带 BOM 的文本):micromark 预处理丢掉文首 BOM,mdast 偏移相对去掉它的文本,
 * 原文块按带 BOM 的原文切 —— 整体错一位,编辑模式里改一处就写坏文档(段落末打字丢空行、多出字符;标题变 setext)。
 */
function hasLeadingBom(content: string): boolean {
  return content.charCodeAt(0) === 0xfeff;
}

/**
 * 内容里出现的不安全原因(线性,不解析;不规整表格按候选算 —— 偏向不安全)。外部重读后判断是否出现了确认「仍然切换」时没有的新原因。
 */
export function milkdownUnsafeReasons(content: string): Set<MilkdownUnsafeReason> {
  const out = new Set<MilkdownUnsafeReason>();
  if (hasYamlFrontmatter(content)) out.add('frontmatter');
  if (hasMergeConflict(content)) out.add('conflict');
  if (hasLeadingBom(content)) out.add('bom');
  const body = stripCode(content);
  if (hasWikiLink(body)) out.add('wikiLink');
  if (hasLinkDefinition(body)) out.add('linkDefinition');
  if (hasIrregularTableCandidate(body)) out.add('table');
  return out;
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
 * 不规整表格(某行格数 ≠ 表头)的快判:表头 + 分隔行(格数相同才是表格)之后,到空行为止的每一行都按表格行数格,格数 ≠ 表头
 * → 候选。行首的引用 `>` 先去掉再认;表头行另把行首的 `>` / 列表标记 / 空白反复剥光再认一次(`- > | a |`、`- - | a |`、
 * `1. 1. | a |` 这类两层容器写在同一行;剥掉的前缀不含 `|`,格数只可能是这两种)。只在空行停、不认围栏 / HTML 块 / 容器,
 * 是 GFM 判定的超集:会把表格后紧接的标题 / 列表项 / 引用 / 分隔线 / HTML 行、围栏里示范的表格也算进去 —— 候选的结论一律
 * 由整篇解析给出(hasIrregularGfmTable,语法同 Milkdown 解析器;手写状态机近似 micromark 的块结构处处有反例,不再按段切分)。
 */
const TABLE_DELIMITER = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/;
const QUOTE_PREFIX = /^(?:[ \t]*>)*/;
const LINE_PREFIX = /^[ \t>]*/;
/** 可能另起一块的行首(列表、HTML、围栏、标题、公式块、分隔线 / Setext 下划线样(含带空格的 `_ _ _`)、脚注定义)。 */
const BLOCK_START = /^(?:[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|<|`{3}|~{3}|#{1,6}(?:[ \t]|$)|\$\$|[-_*=]{3}|([-_*])[ \t]*\1[ \t]*\1|\[\^)/;
const CONTAINER_PREFIX = /^(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)]))*/;
/** 表头与分隔行都没有 `|`、分隔行只有 `-`:Setext 标题下划线(或分隔线),不是表格;`:--` / `-:` 不是下划线,是单列表格。 */
const SETEXT_UNDERLINE = /^-+$/;

function hasIrregularTableCandidate(content: string): boolean {
  // 没有 `|` 的单列表格(`h` + `-:`)分隔行必带 `:`(只有 `-` 是 Setext 下划线 / 分隔线)
  if (!content.includes('-') || (!content.includes('|') && !content.includes(':'))) return false;
  const lines = content.split(/\r\n|\n|\r/);
  const strip = (line: string): string => line.replace(QUOTE_PREFIX, '').trim();
  for (let i = 1; i < lines.length; i += 1) {
    const delimiter = strip(lines[i]!);
    if (!delimiter.includes('-') || !TABLE_DELIMITER.test(delimiter)) continue;
    const header = strip(lines[i - 1]!);
    if (!header.includes('|') && SETEXT_UNDERLINE.test(delimiter)) continue;
    const columns = splitTableRow(delimiter).length;
    const isHeader = (h: string): boolean => splitTableRow(h).length === columns;
    if (!isHeader(header) && !isHeader(header.replace(CONTAINER_PREFIX, '').trim())) continue;
    let j = i + 1;
    for (; j < lines.length; j += 1) {
      const row = strip(lines[j]!);
      if (row === '') break;
      if (splitTableRow(row).length !== columns) return true;
    }
    // 只有表头、没有数据行(同 hasIrregularGfmTable)。下一行不像同一张表的数据行 —— 前缀(缩进、`>`)与分隔行不同(可能已出了所在
    // 的引用 / 列表项),或以块的开头起(HTML、列表、围栏、标题…),或不以 `|` 开头且格数与表头不同 —— 同算候选(交给整篇解析判定)。
    // 不以 `|` 开头、格数相同的(`a | b` / `--|--` / `1 | 2`)照常是数据行,不进整篇解析(每键调用)
    const prefix = LINE_PREFIX.exec(lines[i]!)![0];
    const next = lines[i + 1];
    if (j === i + 1 || next === undefined || LINE_PREFIX.exec(next)![0] !== prefix) return true;
    const rest = next.slice(prefix.length);
    // 没有 `|` 的单列表头(`-:` / `:--` 一类,也可能是缩进代码等之后被误认的表头)只认以 `|` 开头的数据行
    if (rest[0] !== '|' && (!header.includes('|') || BLOCK_START.test(rest) || splitTableRow(rest.trim()).length !== columns)) return true;
    i = j; // 表格行不会再当分隔行(线性)
  }
  return false;
}

/**
 * Milkdown(本项目的 Crepe 配置)解析器里的 micromark 语法扩展,顺序同解析器:remark-gfm(commonmark / gfm 预设)、remark-math
 *(Crepe Latex 特性;`$$` 公式块改变块结构,例如引用 / 列表项里的公式块结束后,紧接的表格是顶层表格而不是惰性续行)。解析器里的其余
 * remark 插件(remarkInlineLinks、Milkdown 预设的 remarkAddOrderInList / remarkLineBreak / remarkHTMLTransformer / remarkMarker、
 * Crepe 的 remarkMathBlock / 行内公式守卫、本项目的 continuoMarkdownStyle / continuoSourceBlocks)只变换 mdast 或改序列化,
 * 不加语法;continuoMath 只替换行内公式的分词器(行内,不影响块结构与表格的拆格)。与解析器实际语法的一致性由
 * src/__tests__/editor-milkdown-roundtrip-safety/milkdown-parser-syntax.spec.tsx 守护(Milkdown 加语法插件会让它失败)。
 */
export function milkdownMicromarkSyntax(): ReturnType<typeof gfm>[] {
  return [gfm(), math()];
}

let parserSyntax: ReturnType<typeof gfm>[] | null = null;
/** 按全文记的解析结果(最近用过的在后;同一文本在关键时刻与延后确认里各问一次只解析一次,多个编辑器交替判定不互相挤掉)。 */
const parsedDocs = new Map<string, boolean>();
const MAX_PARSED_DOCS = 4;

/**
 * 整篇按 Milkdown 解析器的语法(GFM + 公式)解析后是否有不规整表格(含引用 / 列表项里的):不规整表格判定的权威结果。与 remark-parse
 * + remark-gfm + remark-math 同一套
 * micromark 语法与事件(mdast 的表格行 = tableRow、格 = tableHeader / tableData),只数格不建 mdast —— 建树对长列表是超线性的
 *(4 空格嵌套大纲 100KB:mdast 约 1.6s,数事件约 0.3s)。
 */
/** hasIrregularGfmTable 对 doc 已解析过的结果(只查记忆,不解析);没解析过 → undefined。 */
export function peekIrregularGfmTable(doc: string): boolean | undefined {
  return parsedDocs.get(doc);
}

export function hasIrregularGfmTable(doc: string): boolean {
  const cached = parsedDocs.get(doc);
  if (cached !== undefined) {
    parsedDocs.delete(doc);
    parsedDocs.set(doc, cached);
    return cached;
  }
  parserSyntax ??= milkdownMicromarkSyntax();
  const events = postprocess(parse({ extensions: parserSyntax }).document().write(preprocess()(doc, undefined, true)));
  let columns = -1; // 本表表头的格数(表格不嵌套)
  let cells = 0;
  let rows = 0;
  let irregular = false;
  for (const [kind, token] of events) {
    const type = token.type as string;
    if (kind === 'enter') {
      if (type === 'table') {
        columns = -1;
        rows = 0;
      } else if (type === 'tableRow') cells = 0;
      else if (type === 'tableHeader' || type === 'tableData') cells += 1;
    } else if (type === 'table') {
      // 只有表头、没有数据行(GFM 合法):Milkdown 的表格 schema 要求至少一行数据,解析时补出一行没有格的行 —— 碰到这张表的编辑
      // 都被兜底拦下(breaksTable),补格后又写不出;同不规整表格锁在源码模式
      if (rows <= 1) {
        irregular = true;
        break;
      }
    } else if (type === 'tableRow') {
      rows += 1;
      if (columns < 0) columns = cells;
      else if (cells !== columns) {
        irregular = true;
        break;
      }
    }
  }
  parsedDocs.set(doc, irregular);
  if (parsedDocs.size > MAX_PARSED_DOCS) parsedDocs.delete(parsedDocs.keys().next().value!);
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
  // 行数与原文一致(开 / 闭围栏各占原 `---` 的一行,range.end 已含闭合行的换行):各入口按原文行号定位预览(锚点 / 搜索结果 / 后退),
  // 多一行就整体落到上一个块(VSCode 预览按源码行号 data-line 定位)
  return `${fence}yaml\n${yaml === '' ? '' : `${yaml}\n`}${fence}\n${content.slice(range.end)}`;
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
  // 每个 `[[` 看它后面第一个 `]`:该位置对相邻的起点是同一个,记住它不重扫(此前每个起点都向后扫到 `]` / 文末:
  // 一长串 `[` 是平方级,15 万字符 ≈ 11 秒,打开文件即卡)
  let close = -1;
  let start = content.indexOf('[[', 0);
  while (start >= 0) {
    const bodyStart = start + 2;
    if (close < bodyStart) close = content.indexOf(']', bodyStart);
    if (close < 0) return false;
    if (close > bodyStart && content.charCodeAt(close + 1) === 93) return true;
    start = content.indexOf('[[', bodyStart);
  }
  return false;
}

/*
 * 引用式链接定义 `[label]: destination`(可在引用 / 列表项里;GFM 脚注 `[^1]:` 有对应节点,不算)。只认行首形态,
 * 段落中间同形的行(定义不能打断段落)也判不安全 —— 误差偏向「不安全」。标签可跨行(`[foo\nbar]: x`;标签里不能有未转义的
 * `[`,至多 999 字)。缩进 4 格以上 / 用 tab 的:文档里有列表时也算(列表续行、嵌套列表里的定义;不判是否真在列表里),
 * 否则是缩进代码块。
 */
const LABEL = String.raw`\[(?!\^)(?:[^\]\[\\]|\\[\s\S]){1,999}\]:`;
const CONTAINERS = String.raw`(?:(?:>|[-*+]|\d{1,9}[.)])[ \t]*)*`;
const LINK_DEFINITION = new RegExp(String.raw`(?:^|[\r\n]) {0,3}${CONTAINERS}${LABEL}`);
const INDENTED_LINK_DEFINITION = new RegExp(String.raw`(?:^|[\r\n])[ \t]*${CONTAINERS}${LABEL}`);
const LIST_ITEM = /(?:^|[\r\n])[ \t]*(?:>[ \t]*)*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/m;

function hasLinkDefinition(content: string): boolean {
  if (!content.includes(']:')) return false;
  return LINK_DEFINITION.test(content) || (LIST_ITEM.test(content) && INDENTED_LINK_DEFINITION.test(content));
}
