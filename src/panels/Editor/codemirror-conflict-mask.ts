// 合并冲突标记行不进语法解析:Lezer 语法把 `>>>>>>> branch` 当运算符 / JSX 片段闭合(JS / TS / JSX / TSX 第一个 `>>>>>>>`
// 之后全文失去高亮,且之后每次输入都重解析到文末,大文件逐键卡顿)。解析器读到的标记行换成等长空格 —— 位置不变,语法树
// 只是把标记行当空白,其余行照常解析,增量解析照常复用(未改动的片段不重解析)。文档本身、选区、冲突着色 / CodeLens
// (codemirror-merge-conflict 按文档文本扫描)都不受影响。
//
// 只遮 7 个标记字符不够(YAML 把 `        HEAD` 当缩进标量续行,后续键全错),所以标记后的分支标签(git 写的引用名 / SHA /
// `(提交说明)`)也遮;但标签里有可能结束字符串 / 注释的字符(引号、反引号、`*/`、`-->`、`}` …,即不在 SAFE_LABEL 白名单里)时
// 只遮 7 个标记字符:那多半是写在字符串 / 注释里的冲突示例(TS 模板字符串里的 `` >>>>>>> b`; ``、Python `>>>>>>> b"""`),
// 抹掉结束符会让后续全文变成字符串 / 注释。标记字符本身不结束任何字符串 / 注释,在字符串 / 注释里遮掉对语法树无影响。
//
// 行规则同 src/lib/merge-conflict-markers 的逐行规则(isMergeConflictMarkerLine;不看是否成块:这些行在各语言里都不是合法代码)。
// 只包 Lezer LR 语言(LRLanguage);Markdown(`=======` 是 Setext 标题下划线)与旧式 StreamLanguage 不包。
// VSCode 无对应(TextMate 逐行着色,标记行不会影响后续行);这里只是让 Lezer 达到同样效果。
// BDD: src/__tests__/editor-merge-conflict/

import { Language, LanguageSupport, LRLanguage } from '@codemirror/language';
import { isMergeConflictMarkerLine } from '@/lib/merge-conflict-markers';

type LezerParser = Language['parser'];
type ParseInput = Parameters<LezerParser['createParse']>[0];
type ParseFragments = Parameters<LezerParser['createParse']>[1];
type ParseRanges = Parameters<LezerParser['createParse']>[2];
type PartialParse = ReturnType<LezerParser['createParse']>;
type ParseTree = ReturnType<LezerParser['parse']>;

/** 判断标记行最多要看的行首字符数(`=======` 需多看一位确认整行恰为它;再多一位容纳 CRLF 输入里的 `\r`)。 */
const MARKER_HEAD = 9;
const MARKER_FIRST_CHARS = '<>|=';
const MARKER_LEN = 7;
/** 可整段遮掉的标签:字母 / 数字 / 空白与 git 引用名、提交说明常见的标点(不含引号、反引号、`*` `>` `}` `]` 等结束符)。 */
const SAFE_LABEL = /^[\p{L}\p{N}\s._/+@~^:,()#!&-]*$/u;

/** 标记行(不含换行符)要遮掉的前缀长度:标签安全 → 整行;否则只遮 7 个标记字符。 */
function maskLength(line: string): number {
  return SAFE_LABEL.test(line.slice(MARKER_LEN)) ? line.length : MARKER_LEN;
}

function isMarkerHead(head: string): boolean {
  return isMergeConflictMarkerLine(head.endsWith('\r') ? head.slice(0, -1) : head);
}

/** 字符串整体遮罩(Parser.parse / startParse 传入字符串时)。 */
export function maskConflictMarkerLines(text: string): string {
  if (!text.includes('<<<<<<<') && !text.includes('>>>>>>>') && !text.includes('|||||||') && !text.includes('=======')) return text;
  return text.replace(/^[^\n]*/gm, (line) => {
    if (!isMarkerHead(line.slice(0, MARKER_HEAD))) return line;
    const n = maskLength(line);
    return ' '.repeat(n) + line.slice(n);
  });
}

/**
 * 包一层 Input:按行给出 chunk(lineChunks = true),标记行的内容换成等长空格。行首判定:上一块刚好是换行 → 本位置是行首(顺序
 * 读取的常态,零额外读取);否则向前读到上一个换行。行首几个字符取自本块(块已到行尾 / 足够长)或再读一次。
 */
class ConflictMaskedInput implements ParseInput {
  readonly lineChunks = true;
  // 上一次 chunk 的结束位置与它是不是换行(顺序读取时据此知道行首)
  private lastEnd = -1;
  private lastWasBreak = false;
  // 最近一行的判定缓存:[lineFrom, lineTo) 内,[lineFrom, maskTo) 遮成空格(非标记行 maskTo = lineFrom)
  private lineFrom = -1;
  private lineTo = -1;
  private maskTo = -1;

  constructor(private readonly inner: ParseInput) {}

  get length(): number {
    return this.inner.length;
  }

  chunk(from: number): string {
    const afterBreak = this.lastWasBreak && from === this.lastEnd;
    let text = this.inner.chunk(from);
    const br = text.indexOf('\n');
    if (br === 0) {
      this.lastEnd = from + 1;
      this.lastWasBreak = true;
      return '\n';
    }
    if (br > 0) text = text.slice(0, br);
    this.lastEnd = from + text.length;
    this.lastWasBreak = false;
    if (text === '') return text;
    // 快路径:已知是行首且首字符不是 < > | = → 不是标记行(绝大多数行)
    if ((afterBreak || from === 0) && !MARKER_FIRST_CHARS.includes(text[0]!)) return text;
    const n = Math.min(text.length, this.maskEndAt(from, text, afterBreak, br > 0) - from);
    return n <= 0 ? text : ' '.repeat(n) + text.slice(n);
  }

  read(from: number, to: number): string {
    let out = '';
    for (let pos = from; pos < to; ) {
      const c = this.chunk(pos);
      if (c === '') break;
      const take = c.length > to - pos ? c.slice(0, to - pos) : c;
      out += take;
      pos += take.length;
    }
    return out;
  }

  /** from 所在行遮罩的结束位置(不遮 → 行首);text = 从 from 到行尾(或到内层块尾,lineEnded = false)的原文。 */
  private maskEndAt(from: number, text: string, afterBreak: boolean, lineEnded: boolean): number {
    if (from >= this.lineFrom && from < this.lineTo) return this.maskTo;
    const end = from + text.length;
    const lineFrom = from === 0 || afterBreak || this.inner.read(from - 1, from) === '\n' ? from : this.lineStartBefore(from);
    let head: string;
    if (lineFrom === from && (text.length >= MARKER_HEAD || lineEnded || this.inner.lineChunks || end >= this.inner.length)) {
      head = text.slice(0, MARKER_HEAD);
    } else {
      head = this.inner.read(lineFrom, Math.min(lineFrom + MARKER_HEAD, this.inner.length));
      const br = head.indexOf('\n');
      if (br >= 0) head = head.slice(0, br);
    }
    this.lineFrom = lineFrom;
    this.lineTo = end;
    this.maskTo = lineFrom;
    if (isMarkerHead(head)) {
      // 标记行(少见):读整行判定标签
      const line = lineEnded && lineFrom === from ? text : this.lineText(lineFrom);
      this.lineTo = lineFrom + line.length;
      this.maskTo = lineFrom + maskLength(line);
    }
    return this.maskTo;
  }

  /** lineFrom 起到行尾(不含换行符)的原文。 */
  private lineText(lineFrom: number): string {
    let line = '';
    for (let step = 256, pos = lineFrom; pos < this.inner.length; step *= 2) {
      const part = this.inner.read(pos, Math.min(pos + step, this.inner.length));
      const br = part.indexOf('\n');
      if (br >= 0) return line + part.slice(0, br);
      line += part;
      pos += part.length;
    }
    return line;
  }

  private lineStartBefore(pos: number): number {
    let end = pos;
    for (let step = 256; end > 0; step *= 2) {
      const start = Math.max(0, end - step);
      const i = this.inner.read(start, end).lastIndexOf('\n');
      if (i >= 0) return start + i + 1;
      end = start;
    }
    return 0;
  }
}

/** 包装的解析器:解析前遮掉标记行,其余全交给原解析器(节点类型 / 属性 / 增量复用都是原解析器的)。 */
class ConflictMaskedParser implements LezerParser {
  constructor(private readonly inner: LezerParser) {}

  createParse(input: ParseInput, fragments: ParseFragments, ranges: ParseRanges): PartialParse {
    return this.inner.createParse(new ConflictMaskedInput(input), fragments, ranges);
  }

  startParse(input: ParseInput | string, fragments?: ParseFragments, ranges?: ParseRanges): PartialParse {
    return this.inner.startParse(typeof input === 'string' ? maskConflictMarkerLines(input) : new ConflictMaskedInput(input), fragments, ranges);
  }

  parse(input: ParseInput | string, fragments?: ParseFragments, ranges?: ParseRanges): ParseTree {
    const parse = this.startParse(input, fragments, ranges);
    for (;;) {
      const done = parse.advance();
      if (done) return done;
    }
  }
}

const masked = new WeakMap<Language, Language>();
const original = new WeakMap<Language, Language>();

/** 包装后的语言 → 原语言(按语言身份判断的代码用,如 JSX 自动闭合认 tsxLanguage);未包装的原样返回。 */
export function unmaskedLanguage(lang: Language | null): Language | null {
  return lang === null ? null : (original.get(lang) ?? lang);
}

/** 同一语言只包一次(语言身份稳定:compartment 重配同一语言不会被当成换语言)。 */
function maskedLanguage(lang: Language): Language {
  let out = masked.get(lang);
  if (out === undefined) {
    // 共用原语言的 data facet:languageData(注释符 / 补全 …)与 isActiveAt / findRegions 照常认它
    out = new Language(lang.data, new ConflictMaskedParser(lang.parser), [], lang.name);
    masked.set(lang, out);
    original.set(out, lang);
  }
  return out;
}

/** LR 语言包换成解析前遮掉冲突标记行的版本(supporting extensions 原样保留);其它语言原样返回。 */
export function withConflictMarkerMask(support: LanguageSupport): LanguageSupport {
  if (!(support.language instanceof LRLanguage)) return support;
  return new LanguageSupport(maskedLanguage(support.language), support.support);
}
