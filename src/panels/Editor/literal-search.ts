// 非正则(字面量)查找的匹配语义,对齐 VSCode TextModelSearch(src/vs/editor/common/model/textModelSearch.ts 的
// SearchParams.parseSearchRequest):非正则同样经 strings.createRegExp(escapeRegExpCharacters(查找词), { unicode: true }),
// 不区分大小写即 /…/giu、区分大小写 /…/gu —— 按原文匹配(不做 NFKD;`e` 不匹配 `é`、`か` 不匹配 `が`),大小写按 Unicode 简单
// 折叠逐字比较(Σ / σ / ς 互相匹配,ſ ~ s,µ ~ μ,ϐ ~ β;不按整段 toLowerCase 的词尾 ς 上下文规则)。正则模式本就如此
//(@codemirror/search 的 RegExpCursor 同样带 `u`)。@codemirror/search 的 SearchCursor 按 NFKD + 逐字符 toLowerCase 比较、查找词
// 整段 toLowerCase,两条路径都与 VSCode 不同。
// 区分大小写或查找词没有大小写之分时用 indexOf(VSCode canUseSimpleSearch / _findMatchesInLine 的 simpleSearch,结果与正则相同);
// 否则用转义后的正则。正则构建 / 匹配失败(V8 正则源码约 32K 字起首次匹配才抛 `Regular expression too large`)→ 查询无效、没有
// 匹配(VSCode parseSearchRequest 构建失败返回 null;不让异常打崩查找高亮 / 计数插件)。
// 自己的 cursor 不用 @codemirror/search 的 RegExpCursor:它按转义后的源码猜是否跨行(`\\n` 字样会被当成跨行,跨行 cursor 遇过滤
// 函数拒绝的匹配后漏结果),全字匹配按截断到搜索范围终点的行判断右边界。字面量匹配与上下文无关、长度等于查找词,这里按块展开文档
// 直接找;全字匹配按文档实际字符判断(wordBoundaryTest)。
// 用于 ⌘F 查找(LiteralSearchQuery:计数 / 高亮 / 跳转 / 替换 / 全部替换 / 选中所有匹配)、⌘D / ⇧⌘L(literalCursor)与
// 选区 / 光标处单词高亮(codemirror-selection-match)。
// Ported from microsoft/vscode src/vs/base/common/strings.ts(escapeRegExpCharacters)与
// src/vs/editor/common/model/textModelSearch.ts(parseSearchRequest 的 canUseSimpleSearch),MIT License,© Microsoft Corporation;
// LiteralQuery ported from codemirror/search src/search.ts(RegExpQuery),MIT License,© Marijn Haverbeke and others
//(见 LICENSE-3RD-PARTY.md)。
// BDD: src/__tests__/editor-find-widget/、src/__tests__/editor-text-commands/、src/__tests__/editor-occurrences-highlight/

import { CharCategory, EditorState, RangeSetBuilder, type Text } from '@codemirror/state';
import { getSearchQuery, SearchQuery, searchPanelOpen } from '@codemirror/search';
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { isRegularWordChar } from './codemirror-word-operations';

/** 正则元字符转义(VSCode strings.escapeRegExpCharacters:`u` 模式下 `\-` 等多余转义是语法错误,不能多转)。 */
export const escapeRegExpCharacters = (text: string): string => text.replace(/[\\{}*+?|^$.[\]()]/g, '\\$&');

/** 一个匹配:起点与长度(相对被查的字符串)。 */
type Find = (text: string, at: number) => { index: number; length: number } | null;

/** 上一次建的正则(同一查找词反复建 cursor:计数分块 / 高亮 / 跳转)。 */
let cachedRegExp: { source: string; flags: string; re: RegExp | null } | null = null;

/** 转义正则;构建或编译失败 → null。V8 构造时不编译,先空跑一次(编译失败在这里抛)。 */
function literalRegExp(text: string, flags: string): RegExp | null {
  if (cachedRegExp?.source === text && cachedRegExp.flags === flags) return cachedRegExp.re;
  let re: RegExp | null;
  try {
    re = new RegExp(escapeRegExpCharacters(text), flags);
    re.exec('');
  } catch {
    re = null;
  }
  cachedRegExp = { source: text, flags, re };
  return re;
}

/** 含孤立代理项(选区切开了代理对):`u` 正则只按整码点匹配,indexOf 会匹配到代理对的一半,这种查找词仍走正则。 */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** 查找函数;查找词为空 / 正则不可用 → null(查询无效)。 */
function finder(text: string, matchCase: boolean): Find | null {
  if (!text) return null;
  // VSCode canUseSimpleSearch:大小写不影响结果时直接 indexOf(结果与正则相同)
  if ((matchCase || text.toLowerCase() === text.toUpperCase()) && !LONE_SURROGATE.test(text)) {
    return (s, at) => {
      const index = s.indexOf(text, at);
      return index < 0 ? null : { index, length: text.length };
    };
  }
  const re = literalRegExp(text, matchCase ? 'gu' : 'giu');
  if (!re) return null;
  return (s, at) => {
    re.lastIndex = at;
    const m = re.exec(s);
    return m ? { index: m.index, length: m[0].length } : null;
  };
}

/** 查找词能否查(非空、正则可用)。 */
export const literalSearchUsable = (text: string, matchCase: boolean): boolean => finder(text, matchCase) !== null;

/**
 * [from, to) 两端都在单词边界上(VSCode textModelSearch isValidMatch:端点外侧或内侧的字符不是 wordSeparators 意义下的普通字符,
 * 不按 CodeMirror charCategorizer —— 语言包 wordChars 会把 `$` / `-` 当词字符)。按文档取两侧字符:cursor 只看自己的缓冲区
 *(截到搜索范围),匹配正好在搜索范围起点 / 终点时会把外侧字符当成不存在 —— 分块扫描的块边界、查找下一个绕回扫 [0, 光标) 时会误判。
 * Ported from microsoft/vscode src/vs/editor/common/model/textModelSearch.ts(leftIsWordBounday / rightIsWordBounday),
 * MIT License,© Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
export function wordBoundaryTest(state: EditorState): (from: number, to: number) => boolean {
  const { doc } = state;
  const word = (pos: number): boolean => pos >= 0 && pos < doc.length && isRegularWordChar(doc.sliceString(pos, pos + 1).charCodeAt(0));
  return (from, to) => (!word(from - 1) || !word(from)) && (!word(to) || !word(to - 1));
}

/** 每次展开的文档块(UTF-16 码元;至少两倍查找词长)。 */
const WINDOW = 64 * 1024;

/** 一个匹配(precise 恒为 true:同 RegExpCursor,@codemirror/search 的 replaceNext 只替换 precise 的匹配)。 */
interface Range {
  readonly from: number;
  readonly to: number;
  readonly precise: true;
}

/**
 * 文本 text 在 [from, to] 内的匹配(完整落在范围内,按位置升序、不重叠;VSCode 非正则匹配语义,见文件头)。test:额外的过滤。
 * 接口同 @codemirror/search 的 cursor(next() 返回自身,看 done / value)。
 */
export class LiteralCursor implements Iterator<Range> {
  value: Range = { from: 0, to: 0, precise: true };
  done = false;
  private readonly find: Find | null;
  /** 已展开的文档块:[chunkFrom, chunkFrom + chunk.length),比本块 [.., end) 两侧各多带一个字符(不切开代理对)。 */
  private chunk = '';
  private chunkFrom: number;
  private end: number;
  /** 下一个匹配从这里起找(文档坐标)。 */
  private pos: number;

  constructor(
    private readonly doc: Text,
    private readonly text: string,
    matchCase: boolean,
    from: number,
    private readonly to: number,
    private readonly test?: (from: number, to: number) => boolean,
  ) {
    this.find = finder(text, matchCase);
    this.chunkFrom = this.end = this.pos = from;
  }

  /** 本块里起点 >= pos、终点 <= 范围终点的下一个匹配。 */
  private findInChunk(find: Find): Range | null {
    const at = this.pos - this.chunkFrom;
    let m = find(this.chunk, at);
    // pos 在代理对中间时 `u` 正则退回到代理对开头:跳过这个代理对再找
    if (m && m.index < at) m = find(this.chunk, at + 1);
    if (!m) return null;
    const from = this.chunkFrom + m.index;
    const to = from + m.length;
    return to <= this.to ? { from, to, precise: true } : null;
  }

  next(): this {
    const { find } = this;
    while (!this.done) {
      let m: Range | null = null;
      if (find && this.chunk) {
        try {
          m = this.findInChunk(find);
        } catch {
          // 兜底(正则匹配期间抛错):当作没有更多匹配
          this.done = true;
          break;
        }
      }
      if (m) {
        this.pos = m.to;
        if (!this.test || this.test(m.from, m.to)) {
          this.value = m;
          return this;
        }
        continue;
      }
      if (!find || this.end >= this.to) {
        this.done = true;
        break;
      }
      // 下一块与上一块重叠 text.length - 1(接住跨块的匹配)
      const start = Math.max(this.pos, this.end - this.text.length + 1);
      this.end = Math.min(this.to, start + Math.max(WINDOW, this.text.length * 2));
      this.chunkFrom = Math.max(0, start - 1);
      this.chunk = this.doc.sliceString(this.chunkFrom, Math.min(this.doc.length, this.end + 1));
    }
    return this;
  }

  [Symbol.iterator](): this {
    return this;
  }
}

/** 文本 text 在 [from, to] 内的匹配(见 LiteralCursor)。 */
export function literalCursor(
  doc: Text,
  text: string,
  matchCase: boolean,
  from: number,
  to: number,
  test?: (from: number, to: number) => boolean,
): LiteralCursor {
  return new LiteralCursor(doc, text, matchCase, from, to, test);
}

type SearchConfig = ConstructorParameters<typeof SearchQuery>[0];

/** 查询的 cursor:全字匹配按文档字符判断边界,再叠加查询的 test(在选区中查找的范围)。 */
function queryCursor(q: SearchQuery, state: EditorState, from: number, to: number): LiteralCursor {
  const word = q.wholeWord ? wordBoundaryTest(state) : null;
  const { test } = q;
  const filter =
    word || test
      ? (f: number, t: number) => (!word || word(f, t)) && (!test || test(state.sliceDoc(f, t), state, f, t))
      : undefined;
  return new LiteralCursor(state.doc, q.search, q.caseSensitive, from, to, filter);
}

/** 向前找的块大小(同 @codemirror/search 的 FindPrev.ChunkSize)。 */
const PREV_CHUNK = 10000;
/** 高亮在可见范围两侧多扫的余量(@codemirror/search 的 RegExp.HighlightMargin;起点在可见范围之前的长匹配也要扫到)。 */
const HIGHLIGHT_MARGIN = 250;

/**
 * @codemirror/search 内部查询实现的接口(searchState 里存的那份:高亮 / findNext / findPrevious / selectMatches / replaceNext /
 * replaceAll 经它)。Ported from codemirror/search RegExpQuery(见文件头),cursor 换成 LiteralCursor。
 */
class LiteralQuery {
  constructor(readonly spec: LiteralSearchQuery) {}

  nextMatch(state: EditorState, curFrom: number, curTo: number): Range | null {
    let cursor = queryCursor(this.spec, state, curTo, state.doc.length).next();
    if (cursor.done) cursor = queryCursor(this.spec, state, 0, curFrom).next();
    return cursor.done ? null : cursor.value;
  }

  private prevMatchInRange(state: EditorState, from: number, to: number): Range | null {
    for (let size = 1; ; size++) {
      const start = Math.max(from, to - size * PREV_CHUNK);
      const cursor = queryCursor(this.spec, state, start, to);
      let range: Range | null = null;
      while (!cursor.next().done) range = cursor.value;
      if (range && (start === from || range.from > start + 10)) return range;
      if (start === from) return null;
    }
  }

  prevMatch(state: EditorState, curFrom: number, curTo: number): Range | null {
    return this.prevMatchInRange(state, 0, curFrom) ?? this.prevMatchInRange(state, curTo, state.doc.length);
  }

  /** 非正则替换按字面量(VSCode ReplacePattern.fromStaticValue)。 */
  getReplacement(): string {
    return this.spec.replace;
  }

  matchAll(state: EditorState, limit: number): Range[] | null {
    const cursor = queryCursor(this.spec, state, 0, state.doc.length);
    const ranges: Range[] = [];
    while (!cursor.next().done) {
      if (ranges.length >= limit) return null;
      ranges.push(cursor.value);
    }
    return ranges;
  }

  /**
   * @codemirror/search 的 searchHighlighter 按固定余量 250 合并可见范围(间隙 < 500 才合并)、各段写入同一 builder;余量大于 250
   * 时相邻两段的扫描窗口相交,写入乱序即抛错、插件被停用。非正则查询的高亮改由 literalSearchHighlighter 画(按实际余量合并)。
   */
  highlight(): void {}
}

/**
 * 非正则查询要高亮的匹配:同 @codemirror/search searchHighlighter(Ported from codemirror/search src/search.ts,见文件头),
 * 但余量取 max(250, 查找词长)(起点在可见范围之前的长匹配也扫到),且间隙小于两倍余量的可见范围合并成一段 —— 各段扫描窗口
 * 互不相交,结果按起点有序、互不重叠。
 */
export function literalHighlightRanges(
  state: EditorState,
  query: LiteralSearchQuery,
  visible: readonly { from: number; to: number }[],
): Range[] {
  const margin = Math.max(HIGHLIGHT_MARGIN, query.search.length);
  const out: Range[] = [];
  for (let i = 0; i < visible.length; i++) {
    const { from } = visible[i]!;
    let { to } = visible[i]!;
    while (i < visible.length - 1 && to > visible[i + 1]!.from - 2 * margin) to = visible[++i]!.to;
    const cursor = queryCursor(query, state, Math.max(0, from - margin), Math.min(to + margin, state.doc.length));
    while (!cursor.next().done) out.push(cursor.value);
  }
  return out;
}

const matchMark = Decoration.mark({ class: 'cm-searchMatch' });
const selectedMatchMark = Decoration.mark({ class: 'cm-searchMatch cm-searchMatch-selected' });

/** 非正则查询的查找高亮(取代 searchHighlighter 对 LiteralSearchQuery 的绘制;更新时机同它)。 */
export const literalSearchHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(readonly view: EditorView) {
      this.decorations = this.build();
    }
    update(u: ViewUpdate): void {
      if (
        u.docChanged ||
        u.selectionSet ||
        u.viewportChanged ||
        getSearchQuery(u.state) !== getSearchQuery(u.startState) ||
        searchPanelOpen(u.state) !== searchPanelOpen(u.startState)
      )
        this.decorations = this.build();
    }
    build(): DecorationSet {
      const { state } = this.view;
      const query = getSearchQuery(state);
      if (!(query instanceof LiteralSearchQuery) || !query.valid || !searchPanelOpen(state)) return Decoration.none;
      const builder = new RangeSetBuilder<Decoration>();
      for (const { from, to } of literalHighlightRanges(state, query, this.view.visibleRanges)) {
        const selected = state.selection.ranges.some((r) => r.from === from && r.to === to);
        builder.add(from, to, selected ? selectedMatchMark : matchMark);
      }
      return builder.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

/**
 * 非正则查询(查询一律 literal):字段 / 复选框 / eq 同普通 SearchQuery(regexp 为 false),匹配按 VSCode 语义(见文件头)。
 * getCursor 是公开 API;@codemirror/search 内部的高亮 / findNext / selectMatches / replaceNext 经 create()(@internal)取查询
 * 实现 —— 换成 LiteralQuery。查找词不可查(正则过大)→ valid 为 false(面板显示无结果,命令不动)。
 */
export class LiteralSearchQuery extends SearchQuery {
  constructor(config: SearchConfig) {
    super({ ...config, regexp: false, literal: true });
    if (this.valid && !literalSearchUsable(this.search, this.caseSensitive)) (this as { valid: boolean }).valid = false;
  }

  override getCursor(state: EditorState | Text, from = 0, to?: number): LiteralCursor {
    const st = 'doc' in state ? state : EditorState.create({ doc: state });
    return queryCursor(this, st, from, to ?? st.doc.length);
  }

  /** @internal(@codemirror/search searchState 用) */
  create(): object {
    return new LiteralQuery(this);
  }
}

/** 全字匹配的词字符分类(VSCode wordSeparators,同 wordBoundaryTest;不按语言包 wordChars)。 */
export const searchWordCategorizer = (ch: string): CharCategory =>
  ch !== '' && isRegularWordChar(ch.charCodeAt(0)) ? CharCategory.Word : CharCategory.Space;

/**
 * 正则查询:全字匹配的词边界同非正则(searchWordCategorizer)。@codemirror/search 的 regexpCursor 按光标处语言的 charCategorizer
 * 判词边界(JS 的 `$`、CSS 的 `-` 是词字符):此前 JS / CSS 文件开着全字切到正则,`$foo foo foo$` 查 foo 计数从 3 变 1;构建期补丁
 * (scripts/vite-codemirror-search.ts wordCategorizer)让它改用 spec.wordCategorizer。
 */
export class RegexpSearchQuery extends SearchQuery {
  readonly wordCategorizer = searchWordCategorizer;
}
