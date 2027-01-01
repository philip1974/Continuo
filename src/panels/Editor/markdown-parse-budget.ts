// Markdown 整篇解析前的工作量把关(线性预估):lezer-markdown 在病态输入上超线性(行内回扫、块级嵌套),而索引 / 补全 / 大纲 /
// 片段跳转都在界面线程同步解析。超限的文档当它没有标题与链接。BDD: src/__tests__/markdown-workspace-index/
import { textHasHugeMarkdownBlock } from './codemirror-long-line';
import { blankFrontmatter, markdownSourceParser } from './markdown-fragment';

/** 行内解析的工作量上限:各块「触发点个数 × 片段估计数」之和(每对 1–9 纳秒 → 约 1 秒量级)。 */
export const MAX_INLINE_WORK = 2e8;
/** 各块「`<` 个数 × 块长」之和的上限(每对约 0.2 纳秒 → 最坏约 0.4 秒)。 */
export const MAX_INLINE_SCAN_WORK = 2e9;

// 只做块级解析的同一解析器(去掉全部行内解析,线性):用来量每个块里的触发点
const blockOnlyParser = markdownSourceParser.configure({
  remove: [
    'Escape',
    'Entity',
    'LongEntity',
    'InlineCode',
    'HTMLTag',
    'Emphasis',
    'HardBreak',
    'Link',
    'Image',
    'LinkEnd',
    'Strikethrough',
    'Autolink',
    'Subscript',
    'Superscript',
    'Emoji',
  ],
});
const CONTAINER_BLOCKS = new Set([
  'Document',
  'Blockquote',
  'BulletList',
  'OrderedList',
  'ListItem',
  'FootnoteDefinition',
  'Table',
  'TableHeader',
  'TableRow',
]);
const NO_INLINE_BLOCKS = new Set(['FencedCode', 'CodeBlock', 'HTMLBlock', 'CommentBlock', 'ProcessingInstructionBlock', 'MathBlock']);
// 行内解析里会回扫本块此前全部片段的点:链接收尾 `]`、强调 / 删除线定界符串(`*`、`_`、`~` 各自成串)、裸网址 `www.` `://`,
// 以及 `<`(HTML 标签 / 注释 / 处理指令:另外逐个向后扫到块尾)。
// 被回扫的「片段」不只是触发点:行内代码、实体、转义 / 硬换行、emoji、上下标、公式、链接 / 图片起点、邮箱自动链接也各占一个 —— 第二组
// 里数的是这些的起始字符(只多估、不少估)。
const INLINE_PIECE = /([\]<]|\*+|_+|~+|www\.|:\/\/)|[`&\\:^$[!@]| {2}\n/g;

/**
 * lezer 的行内解析在一个块(段落 / 标题 / 表格单元)里不是线性的:每完成一个链接、每遇到一个只能收尾的强调定界符,都回扫
 * 本块此前的全部片段(`[a]` 逐行 160KB ≈ 4.6 秒;`a* ` 320KB ≈ 61 秒;9999 个 `]` 之间填满行内代码的 2MB ≈ 25 秒),
 * `<?`、`<!X` 则逐个向后扫到块尾(个数 × 块长)。索引在界面线程 —— 工作区里一个这样的文件就拖住 ⌘P `#`、链接补全、
 * 查找引用。全文够多时先做一遍只含块级的解析,按块估工作量(触发点个数 × 片段数;`<` 个数 × 块长),任一项总和超限的
 * 文档当它没有标题与链接。代码块 / HTML 块 / frontmatter 里的不计;分散在很多段落 / 列表项 / 单元格里的不受影响。
 */
function inlineWorkExceeds(source: string): boolean {
  const measure = (text: string): { pairs: number; scan: number } => {
    let triggers = 0;
    let pieces = 0;
    let angles = 0;
    INLINE_PIECE.lastIndex = 0;
    for (let m = INLINE_PIECE.exec(text); m !== null; m = INLINE_PIECE.exec(text)) {
      pieces += 1;
      if (m[1] !== undefined) triggers += 1;
      if (m[0] === '<') angles += 1;
    }
    // 不经片段回扫的两条超线性路径,折进 scan 预算:
    // - 未闭合的反引号串逐个向后扫到块尾(个数 × 块长;1000 串 × 1.9MB ≈ 3.5 秒)→ 权重 7;
    // - 裸网址收尾修剪:每去掉一个结尾的 `)` / 实体就把整段网址重扫一遍(`http://a.b/` + 2 万个 `)` ≈ 1 秒,平方)→ 权重 20
    const ticks = text.includes('`') ? (text.match(/`+/g)?.length ?? 0) : 0;
    let tails = 0;
    if (text.includes('www.') || text.includes('://')) {
      for (const m of text.matchAll(/(?:www\.|:\/\/)[^\s<]*/g)) tails += m[0].length * (m[0].match(/[);]/g)?.length ?? 0);
    }
    // - 段落里的空格串:lezer 的硬换行规则从每个空格起都扫到串尾(串长²,≈ 3–4ns 一步:2 万个空格 ≈ 1.2 秒、
    //   255 个 × 7000 串 ≈ 1.9 秒;制表符不会)→ 64 个以上的串按 串长² × 15 计
    let spaces = 0;
    if (text.includes(' '.repeat(64))) for (const m of text.matchAll(/ {64,}/g)) spaces += m[0].length ** 2;
    return { pairs: triggers * pieces, scan: (angles + 7 * ticks) * text.length + 20 * tails + 15 * spaces };
  };
  const whole = measure(source);
  if (whole.pairs <= MAX_INLINE_WORK && whole.scan <= MAX_INLINE_SCAN_WORK) return false; // 上界都不超:不必多解析一遍
  // 与 parseMarkdownSource 同样的预处理(等长):单独的 \r 当换行、frontmatter 抹成空白
  const text = blankFrontmatter(source.includes('\r') ? source.replace(/\r(?!\n)/g, '\n') : source);
  let pairs = 0;
  let scan = 0;
  blockOnlyParser.parse(text).iterate({
    enter: (node) => {
      if (CONTAINER_BLOCKS.has(node.name)) return true;
      if (!NO_INLINE_BLOCKS.has(node.name)) {
        const work = measure(text.slice(node.from, node.to));
        pairs += work.pairs;
        scan += work.scan;
      }
      return false;
    },
  });
  return pairs > MAX_INLINE_WORK || scan > MAX_INLINE_SCAN_WORK;
}

/** 块级嵌套的工作量上限:各行「深度²」之和(每单位约 1.3–6 纳秒 → 约 0.3 秒量级)。 */
const MAX_BLOCK_WORK = 5e7;
/** 深度不超过它的行不计(正常文档:十几层嵌套、几十列缩进)。 */
const BLOCK_DEPTH_FREE = 32;
/** 仍开着的深嵌套列表后面,每个空白行按「开着的深度 × 它」计(lezer 每个空白行约 深度 × 22 纳秒)。 */
const BLANK_LINE_WEIGHT = 4;
/** 全篇列表标记(`-` `*` `+`、`1.`)个数上限:每个标记约 3–6 微秒(线性),2MB 能放近百万个(`-` 逐行 90 万行 ≈ 3 秒)。 */
const MAX_LIST_MARKERS = 150_000;

/**
 * 块级嵌套太深:lezer 的块解析每行按该行嵌套深度的平方变慢,行内工作量估算管不到 —— 一行 `- ` × 2 万(40KB)≈ 2 秒、× 10 万 ≈ 50 秒;
 * 一行 1000 个 `- ` 的行 × 990 行 ≈ 8 秒;逐行多缩进两格的 1400 层列表 ≈ 4.6 秒。逐行(线性)估深度 = 行首块标记(`>`、
 * `-` `*` `+`、`1.` `1)`)个数 + 标记前后空白列数 / 2(tab 按 4 列),各行深度²(只计深度 > 32 的行)累加,超限的文档不解析。
 * 整行只由一种 `-` 或 `*` 加空白组成的分隔线不计。空白行本身没有深度,但列表不被空白行关闭:此前仍开着的深度 > 32 时每个空白行
 * 按 开着的深度 × 4 计(`- ` × 4700 一行 + 3 万空白行,39KB ≈ 3.7 秒)。另限全篇列表标记个数(线性成本)。
 * 不看上下文:代码块 / frontmatter 里的同样计(只多估)。
 */
function blockWorkExceeds(raw: string): boolean {
  // `\r\n` / 单独的 `\r` 也是换行(lezer 同):不归一的话 `\r` 被当成正文,CRLF 文档里的空白行就不付费
  const source = raw.includes('\r') ? raw.replace(/\r\n?/g, '\n') : raw;
  let total = 0;
  let listMarkers = 0;
  let open = 0; // 此前仍可能开着的嵌套深度(上一个非空行的深度;紧接非空行的续行不降低它)
  let prevBlank = true;
  let i = 0;
  const n = source.length;
  while (i < n) {
    let markers = 0;
    let cols = 0;
    let kinds = 0; // 1 = `-`,2 = `*`,4 = 其它标记
    let content = false;
    for (; i < n; i += 1) {
      const ch = source.charCodeAt(i);
      if (ch === 10) break;
      if (ch === 32) cols += 1;
      else if (ch === 9) cols += 4;
      else if (ch === 62 /* > */) {
        markers += 1;
        kinds |= 4;
      } else {
        const next = i + 1 < n ? source.charCodeAt(i + 1) : 10;
        if ((ch === 45 || ch === 42 || ch === 43) && (next === 32 || next === 9 || next === 10)) {
          markers += 1;
          listMarkers += 1;
          kinds |= ch === 45 ? 1 : ch === 42 ? 2 : 4;
          continue;
        }
        if (ch >= 48 && ch <= 57) {
          let j = i;
          while (j < n && j - i < 9 && source.charCodeAt(j) >= 48 && source.charCodeAt(j) <= 57) j += 1;
          const dot = j < n ? source.charCodeAt(j) : 10;
          const after = j + 1 < n ? source.charCodeAt(j + 1) : 10;
          if ((dot === 46 || dot === 41) && (after === 32 || after === 9 || after === 10)) {
            markers += 1;
            listMarkers += 1;
            kinds |= 4;
            i = j;
            continue;
          }
        }
        content = true;
        break;
      }
    }
    if (!content && markers === 0) {
      // 空白行:不关闭列表,按此前开着的深度付费
      prevBlank = true;
      if (open > BLOCK_DEPTH_FREE) {
        total += open * BLANK_LINE_WEIGHT;
        if (total > MAX_BLOCK_WORK) return true;
      }
    } else {
      // 分隔线(没有正文、至少 3 个同一种 `-` / `*`)深度按 0,也不算列表标记
      const rule = !content && markers >= 3 && (kinds === 1 || kinds === 2);
      if (rule) listMarkers -= markers;
      const depth = rule ? 0 : markers + cols / 2;
      // 分隔线缩进在最内层列表项里时不关闭列表(`- ` × 4700 之后隔一空行、缩进 9400 列的 `* * *`):空行后的分隔线只把开着的深度降到它的缩进
      open = !prevBlank ? Math.max(open, depth) : rule ? Math.min(open, cols / 2) : depth;
      prevBlank = false;
      if (listMarkers > MAX_LIST_MARKERS) return true;
      if (depth > BLOCK_DEPTH_FREE) {
        total += depth * depth;
        if (total > MAX_BLOCK_WORK) return true;
      }
    }
    const eol = source.indexOf('\n', i);
    i = eol === -1 ? n : eol + 1;
  }
  return false;
}

/** 整篇解析的工作量(块级嵌套或行内回扫)超限:调用方当这篇文档没有标题与链接。线性;不含长度上限(由调用方定)。 */
export function markdownParseWorkExceeds(source: string): boolean {
  // 超大的叶子块(表格 / 无空行长文):一个块整块解析、增量无收益(8.5MB 表格每次约 1 秒),同编辑器的不挂解析口径
  return textHasHugeMarkdownBlock(source) || blockWorkExceeds(source) || inlineWorkExceeds(source);
}
