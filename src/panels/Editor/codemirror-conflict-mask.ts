// 合并冲突标记行不进语法解析:Lezer 语法把 `>>>>>>> branch` 当运算符 / JSX 片段闭合(JS / TS / JSX / TSX 第一个 `>>>>>>>`
// 之后全文失去高亮,且之后每次输入都重解析到文末,大文件逐键卡顿)。解析器读到的标记行换成等长空格 —— 位置不变,语法树
// 只是把标记行当空白,其余行照常解析,增量解析照常复用(未改动的片段不重解析)。文档本身、选区、冲突着色 / CodeLens
// (codemirror-merge-conflict 按文档文本扫描)都不受影响。
//
// 验收语义(fuzz 守护,见 BDD):
// (a) 真冲突(标签任意:分支名、变基 / 拣选的 `<sha> (提交说明)` 可带引号 / 反引号 / `/*` …)→ 整行遮,语法树与删掉标记行一致;
// (b) 冲突示例写在字符串 / 注释里(模板字符串、三引号、块注释、HTML 注释,标记行上带结束符)→ 不遮,语法树与不遮罩一致。
// 两者只差标记行行首是否位于字符串 / 注释内(由行首之前的文本决定),而解析器读到标记行时还不知道。判定(MaskDecisions):
// - 标签只含 SAFE_LABEL 字符(`HEAD`、分支名、`=======` …)→ 遮:在字符串 / 注释外是真冲突;在其内遮掉不改变语法树,不必区分;
// - 其余标签(可能含结束符):第一次读到 → 先按不遮给出原文,并让本轮解析停在该行行首;停下得到的树里行首落在字符串 / 注释节点内
//  (高亮标签判定,各语言通用、进入嵌套语言)→ 不遮,否则遮;记下判定,以这棵树作片段续解析(判为遮 = 该行内容改动,片段在
//   该行处切开,其余照常复用)。判定只依赖其前的文本与已判定的行;之前的注释 / 字符串若要靠该行上的结束符才成立(PHP 的 `/*`
//   不闭合就不是注释),按不遮读到的正是闭合后的样子。首次解析(没有旧树)同样适用,不需要缺省取舍;每个这样的行一次停顿。
// - 增量解析:上一次的语法树里该行行首在字符串 / 注释内 → 直接不遮(示例反复被读到时不停顿),交出树前按新树核对,猜错 →
//   从该行起不再猜、丢掉其后的片段重解析。
//
// 行规则同 src/lib/merge-conflict-markers 的逐行规则(isMergeConflictMarkerLine;不看是否成块:这些行在各语言里都不是合法代码)。
// 只包 Lezer LR 语言(LRLanguage);Markdown(`=======` 是 Setext 标题下划线)与旧式 StreamLanguage 不包。
// VSCode 无对应(TextMate 逐行着色,标记行不会影响后续行);这里只是让 Lezer 达到同样效果。
// BDD: src/__tests__/editor-merge-conflict/

import { Language, LanguageSupport, LRLanguage } from '@codemirror/language';
import { NodeType, Tree, TreeFragment } from '@lezer/common';
import { getStyleTags, tagHighlighter, tags } from '@lezer/highlight';
import { isMergeConflictMarkerLine } from '@/lib/merge-conflict-markers';

type LezerParser = Language['parser'];
type ParseInput = Parameters<LezerParser['createParse']>[0];
type ParseFragments = Parameters<LezerParser['createParse']>[1];
type ParseRanges = Parameters<LezerParser['createParse']>[2];
type PartialParse = ReturnType<LezerParser['createParse']>;
type ParseTree = ReturnType<LezerParser['parse']>;
type SyntaxNode = ReturnType<ParseTree['resolveInner']>;

/** 判断标记行最多要看的行首字符数(`=======` 需多看一位确认整行恰为它;再多一位容纳 CRLF 输入里的 `\r`)。 */
const MARKER_HEAD = 9;
const MARKER_FIRST_CHARS = '<>|=';
const MARKER_LEN = 7;
/**
 * 标签只含这些字符:在字符串 / 注释里遮掉不改变语法树(字母 / 数字 / 空白与 git 引用名、提交说明常见的标点;不含引号、反引号、
 * `*` `>` `}` `$` `\\` 等可能结束 / 改变字符串、注释的字符)。
 */
const SAFE_LABEL = /^[\p{L}\p{N}\s._/+@~^:,()#!&-]*$/u;
const STRING_OR_COMMENT = tagHighlighter([{ tag: [tags.string, tags.comment], class: 'x' }]);

function isMarkerHead(head: string): boolean {
  return isMergeConflictMarkerLine(head.endsWith('\r') ? head.slice(0, -1) : head);
}

/** tree 里 pos 是否严格位于字符串 / 注释节点内(高亮标签判定,各语言通用;进入嵌套语言)。 */
function insideStringOrComment(tree: ParseTree, pos: number): boolean {
  if (pos <= 0 || pos >= tree.length) return false;
  for (let n: SyntaxNode | null = tree.resolveInner(pos, 1); n; n = n.parent) {
    if (n.from >= pos || n.to <= pos) continue;
    const rule = getStyleTags(n);
    if (rule !== null && STRING_OR_COMMENT.style(rule.tags) !== null) return true;
  }
  return false;
}

/**
 * 一次解析(含续解析)里各标记行(按行首位置)的判定:
 * - 标签只含 SAFE_LABEL 字符 → 遮(在字符串 / 注释外是真冲突;在其内遮掉也不改变语法树,不必区分);行首在解析范围起点的同样遮;
 * - 其余(标签带引号 / 反引号 / `*` …,可能正是结束符)→ 上一次的语法树(传入的片段)覆盖该行且行首在字符串 / 注释内 → 不遮
 *  (增量解析的常态,交出树前按新树核对);否则先按不遮给出,记下文档顺序最早的一个并让解析停在它的行首(onPending)。
 *   旧树说「不在内」不拿来猜:遮掉的可能正是让之前的注释 / 字符串成立的结束符(PHP 的 `/*` 不闭合就不是注释),两种遮法
 *   都自洽,核对不出来。
 */
class MaskDecisions {
  /** guessed = 按旧树猜的(解析完核对)。 */
  readonly decided = new Map<number, { readonly mask: boolean; readonly guessed?: true }>();
  pending: { readonly from: number; readonly to: number } | null = null;
  /** 从这里起不再按旧树猜(核对发现旧树的上下文已变)。 */
  guessBefore = Infinity;

  constructor(
    private readonly start: number,
    private readonly oldTrees: ParseFragments,
    private readonly onPending: (lineFrom: number) => void,
  ) {}

  mask(lineFrom: number, lineTo: number, line: string): boolean {
    const known = this.decided.get(lineFrom);
    if (known !== undefined) return known.mask;
    if (lineFrom <= this.start || SAFE_LABEL.test(line.slice(MARKER_LEN))) {
      this.decided.set(lineFrom, { mask: true });
      return true;
    }
    if (lineFrom < this.guessBefore) {
      const f = this.oldTrees.find((t) => t.from <= lineFrom && lineFrom < t.to);
      if (f !== undefined && insideStringOrComment(f.tree, lineFrom + f.offset)) {
        this.decided.set(lineFrom, { mask: false, guessed: true });
        return false;
      }
    }
    if (this.pending === null || lineFrom < this.pending.from) {
      this.pending = { from: lineFrom, to: lineTo };
      this.onPending(lineFrom);
    }
    return false;
  }
}

/**
 * 包一层 Input:按行给出 chunk(lineChunks = true),要遮的标记行内容换成等长空格。行首判定:上一块刚好是换行 → 本位置是行首(顺序
 * 读取的常态,零额外读取);否则向前读到上一个换行。行首几个字符取自本块(块已到行尾 / 足够长)或再读一次。
 */
class ConflictMaskedInput implements ParseInput {
  readonly lineChunks = true;
  // 上一次 chunk 的结束位置与它是不是换行(顺序读取时据此知道行首)
  private lastEnd = -1;
  private lastWasBreak = false;
  // 最近一行的判定缓存:[lineFrom, lineTo) 内,[lineFrom, maskTo) 遮成空格(不遮 maskTo = lineFrom)
  private lineFrom = -1;
  private lineTo = -1;
  private maskTo = -1;

  constructor(
    private readonly inner: ParseInput,
    private readonly decisions: MaskDecisions,
  ) {}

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
      // 标记行(少见):读整行,遮不遮见 MaskDecisions
      const line = lineEnded && lineFrom === from ? text : this.lineText(lineFrom);
      this.lineTo = lineFrom + line.length;
      if (this.decisions.mask(lineFrom, this.lineTo, line)) this.maskTo = this.lineTo;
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

/** 字符串输入按行给块(Parser.parse / startParse 传字符串时;整串切片给块会让逐行包装退化成平方)。 */
function stringInput(text: string): ParseInput {
  return {
    length: text.length,
    lineChunks: true,
    chunk: (from) => {
      const br = text.indexOf('\n', from);
      return text.slice(from, br < 0 ? text.length : br === from ? from + 1 : br);
    },
    read: (from, to) => text.slice(from, to),
  };
}

/**
 * 一次解析:内层解析停在未判定的标记行时判定它并续解析;交出树前核对按旧树猜的行,猜错(旧树的上下文已变)→ 从第一个猜错的行起
 * 不再猜,丢掉其后的片段重解析(见文件头);外部 stopAt / 完成时交出树。
 */
class ConflictMaskedParse implements PartialParse {
  private parse: PartialParse;
  private readonly decisions: MaskDecisions;
  private stopPos: number | null = null;
  private readonly base: number;

  constructor(
    private readonly inner: LezerParser,
    private readonly input: ParseInput,
    private fragments: ParseFragments,
    private readonly ranges: ParseRanges,
  ) {
    this.base = ranges[0]?.from ?? 0;
    this.decisions = new MaskDecisions(this.base, fragments, (pos) => this.stopInnerAt(pos));
    this.parse = inner.createParse(new ConflictMaskedInput(input, this.decisions), fragments, ranges);
  }

  get parsedPos(): number {
    return this.parse.parsedPos;
  }

  get stoppedAt(): number | null {
    return this.stopPos;
  }

  stopAt(pos: number): void {
    this.stopPos = pos;
    this.stopInnerAt(pos);
  }

  private stopInnerAt(pos: number): void {
    const cur = this.parse.stoppedAt;
    if (cur === null || cur > pos) this.parse.stopAt(pos);
  }

  advance(): ParseTree | null {
    let tree: ParseTree | null;
    try {
      tree = this.parse.advance();
    } catch {
      // 内层解析抛错(嵌套 ≥ 约 2500 层的文档建树时 @lezer/common 递归,栈余量不足即 RangeError):解析对象此后已损坏,
      // 留在 ParseContext 里会让之后每次编辑都抛、输入全部丢失 → 本次以一棵空树收尾(这篇不高亮 / 不折叠),编辑照常
      const end = this.stopPos ?? this.ranges[this.ranges.length - 1]?.to ?? this.input.length;
      return new Tree(NodeType.none, [], [], Math.max(0, end - this.base));
    }
    if (tree === null) return null;
    const line = this.decisions.pending;
    if (line !== null && (this.stopPos === null || this.stopPos > line.from)) {
      // 停在未判定的标记行:按这棵树判定,再以它作片段续解析(判为遮 = 该行内容改动,片段在该行处切开)
      const mask = !insideStringOrComment(tree, line.from - this.base);
      this.decisions.decided.set(line.from, { mask });
      this.resume(tree, mask ? [line.from, line.to] : null);
      return null;
    }
    const wrong = this.firstWrongGuess(tree);
    if (wrong === null) return tree;
    for (const lineFrom of [...this.decisions.decided.keys()]) if (lineFrom >= wrong) this.decisions.decided.delete(lineFrom);
    this.decisions.guessBefore = wrong;
    this.resume(tree, [wrong, this.input.length]);
    return null;
  }

  /** 按刚解析出的树,文档顺序第一个按旧树猜错(行首已不在字符串 / 注释内)的行;都对 → null。 */
  private firstWrongGuess(tree: ParseTree): number | null {
    let first: number | null = null;
    for (const [lineFrom, d] of this.decisions.decided) {
      if (d.guessed !== true || (first !== null && lineFrom >= first) || lineFrom - this.base >= tree.length) continue;
      if (!insideStringOrComment(tree, lineFrom - this.base)) first = lineFrom;
    }
    return first;
  }

  /** 以 tree 作片段续解析;changed = 遮法与 tree 不同的范围(片段在此切开)。 */
  private resume(tree: ParseTree, changed: readonly [number, number] | null): void {
    this.decisions.pending = null;
    // 嵌套语言(解析范围不从 0 起)的树坐标不是文档坐标,不拿来作片段,只用传入的
    let fragments = this.base === 0 ? TreeFragment.addTree(tree, this.fragments, true) : this.fragments;
    if (changed !== null) {
      const [from, to] = changed;
      fragments = TreeFragment.applyChanges(fragments, [{ fromA: from, toA: to, fromB: from, toB: to }]);
    }
    this.fragments = fragments;
    this.parse = this.inner.createParse(new ConflictMaskedInput(this.input, this.decisions), fragments, this.ranges);
    if (this.stopPos !== null) this.parse.stopAt(this.stopPos);
  }
}

/** 包装的解析器:解析前遮掉标记行,其余全交给原解析器(节点类型 / 属性 / 增量复用都是原解析器的)。 */
class ConflictMaskedParser implements LezerParser {
  constructor(private readonly inner: LezerParser) {}

  createParse(input: ParseInput, fragments: ParseFragments, ranges: ParseRanges): PartialParse {
    return new ConflictMaskedParse(this.inner, input, fragments, ranges);
  }

  startParse(input: ParseInput | string, fragments: ParseFragments = [], ranges?: ParseRanges): PartialParse {
    const source = typeof input === 'string' ? stringInput(input) : input;
    const rs = ranges === undefined ? [{ from: 0, to: source.length }] : ranges.length > 0 ? ranges : [{ from: 0, to: 0 }];
    return this.createParse(source, fragments, rs);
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
