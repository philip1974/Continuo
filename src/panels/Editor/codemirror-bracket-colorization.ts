// 括号对着色(对齐 VSCode editor.bracketPairColorization.enabled,默认开):( ) [ ] { } 按嵌套层级循环用三种颜色,配不上对的括号
// (多出来的右括号、没有右括号的左括号)用错误色。代码编辑器与冲突比较生效;Markdown 源码模式正文不着色(VSCode Markdown 的
// colorizedBracketPairs 为空;源码模式的代码块不按语言解析,也不着色 —— VSCode 按代码块语言着色,这是刻意差异)。
//
// VSCode 的做法(src/vs/editor/common/model/bracketPairsTextModelPart/):按 token 建括号对语法树(字符串 / 注释 / 正则里的括号
// 不算),getBracketsInRange 只取可见范围;层级 = 外面包着的括号对数,颜色 editorBracketHighlight.foreground1..6 里不透明的那几个
// 循环(默认只有 1..3 有色,4..6 透明 → 三色循环);未闭合的左括号与多出的右括号用 editorBracketHighlight.unexpectedBracket.foreground。
// 着色的括号种类按语言(colorizedBracketPairs):代码语言是 ( ) [ ] { };TS / JS 的 <> 虽在列表里,但泛型 / 比较 / JSX 标签的 < > 都被
// 语法声明为 unbalancedBracketScopes,实际不着色;Markdown / HTML 正文为空列表(内嵌代码按内嵌语言着色)。
//
// 这里的实现:
// - Lezer 语言:直接用语法树。括号是名字为 ( ) [ ] { } 的单字符记号(字符串 / 注释 / 正则 / 模板字符串的文字部分是整段记号,里面
//   的括号不会是这种节点;模板字符串 ${} 里的代码照常着色),以及插值的 InterpolationStart / InterpolationEnd:JS / TS 模板字符串的
//   `${` 整个与 `}` 配成一对(VSCode typescript-basics 的 brackets 含 ["${", "}"],punctuation.definition.template-expression 的记号
//   类型是 other,照常着色),SCSS 的 `#{` 只算其中的 `{`(VSCode 括号表只有 `{`)。同一父节点的子节点里按栈配对(CodeMirror 括号匹配也只在兄弟间找,
//   两者结论一致);层级 = 祖先链上未闭合的左括号数。只遍历与可视范围相交的子树:可视范围之前的子树整棵跳过(语法树里括号对不跨
//   子树;长的重复列表被 Lezer 平衡成匿名分块,范围外的分块整块跳过 —— 括号记号是重复列表两端的定界符),之后只扫兄弟记号直到可视
//   范围内的左括号都找到右括号。CodeMirror 只往可视范围后解析一段:延伸到已解析末尾的节点里
//   没配上的左括号按层级着色(右括号可能还在未解析的部分),不当成配不上。
// - 旧式模式(StreamLanguage,语法树是扁平记号:C# / Kotlin / Swift / Ruby / Shell …):从文档开头按字符扫,跳过高亮标签为字符串 /
//   注释 / 正则的记号里的括号;文档超过 STREAM_SCAN_LIMIT 字符时不着色(没有树结构,整篇扫描代价随文档长度增长)。
// - 颜色取 --md-bracket-1..3 / --md-bracket-unexpected(theme.css,四套主题都给值;值取 VSCode 默认,亮色 / 高对比度按对比度加深)。
//
// 刻意差异:不提供 editor.bracketPairColorization.independentColorPoolPerBracketType(默认关,只做默认行为);旧式模式超长文档不着色;
// 超长行第 10000 列之后不着色(VSCode 那之后不渲染文字,见 LONG_LINE_COLUMN);
// HTML style 属性里的内嵌 CSS(覆盖层)与 Markdown 代码块不着色;Markdown 编辑模式(Milkdown)代码块不着色(相当于 VSCode 的
// Markdown 预览,预览里同样不着色)。
// BDD: src/__tests__/editor-bracket-colorization/

import { StreamLanguage, language, syntaxTree } from '@codemirror/language';
import { RangeSetBuilder, StateEffect, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { getStyleTags, tags } from '@lezer/highlight';
import type { SyntaxNodeRef } from '@lezer/common';

/** 一个要着色的括号(from..to,模板字符串的 `${` 为两个字符):level 是嵌套层级(0 起),null = 配不上对。 */
export interface ColoredBracket {
  readonly from: number;
  readonly to: number;
  readonly level: number | null;
}

/** 旧式模式整篇扫描的文档长度上限(字符)。 */
export const STREAM_SCAN_LIMIT = 200_000;

const OPEN = '([{';
const CLOSE = ')]}';
/** 循环的颜色数(VSCode 默认 foreground1..3 有色)。 */
export const BRACKET_COLOR_COUNT = 3;

type Tree = ReturnType<typeof syntaxTree>;
type Cursor = ReturnType<Tree['cursor']>;

interface Pending {
  readonly close: string;
  /** 在结果里的下标;不在可视范围内 = -1 */
  readonly index: number;
  readonly level: number;
}

type Out = { from: number; to: number; level: number | null }[];

/**
 * 一组兄弟括号(语法树同一父节点的子记号 / 旧式模式的整篇)的配对。左括号入栈;右括号找栈里最近的同种左括号,配上后两者取该
 * 左括号的层级,夹在中间未闭合的左括号保持「配不上」;找不到同种左括号 = 多出来的右括号。可视范围内的左括号先记为配不上,
 * 配上时改成层级。
 */
class Pairing {
  private readonly stack: Pending[] = [];
  /** 可视范围内、还没配上的左括号数(为 0 且已过可视范围即可停) */
  pendingVisible = 0;
  constructor(
    private readonly base: number,
    private readonly out: Out,
  ) {}
  /** 当前位置的嵌套层级(子树里的括号从这一层起算) */
  get depth(): number {
    return this.base + this.stack.length;
  }
  /** ch:括号种类(单字符);at..end:着色范围。 */
  add(ch: string, at: number, visible: boolean, end = at + 1): void {
    const i = OPEN.indexOf(ch);
    if (i >= 0) {
      let index = -1;
      if (visible) {
        index = this.out.length;
        this.out.push({ from: at, to: end, level: null });
        this.pendingVisible++;
      }
      this.stack.push({ close: CLOSE[i]!, index, level: this.depth });
      return;
    }
    let level: number | null = null;
    for (let k = this.stack.length - 1; k >= 0; k--) {
      if (this.stack[k]!.close !== ch) continue;
      level = this.stack[k]!.level;
      for (let j = k; j < this.stack.length; j++) if (this.stack[j]!.index >= 0) this.pendingVisible--;
      const opener = this.stack[k]!;
      if (opener.index >= 0) this.out[opener.index]!.level = level;
      this.stack.length = k;
      break;
    }
    if (visible) this.out.push({ from: at, to: end, level });
  }
  /** 语法树还没解析到文档末尾(CodeMirror 只往可视范围后解析一段):还没配上的左括号按层级着色,不当成配不上。 */
  assumeClosed(): void {
    for (const e of this.stack) if (e.index >= 0) this.out[e.index]!.level = e.level;
    this.pendingVisible = 0;
  }
}

const isBracketChar = (ch: string): boolean => OPEN.includes(ch) || CLOSE.includes(ch);

/** 遍历时包含匿名节点(@lezer/common IterMode.IncludeAnonymous):长的重复子节点列表被平衡成匿名分块,整块跳过可视范围外的部分。 */
const INCLUDE_ANONYMOUS = 2;

/**
 * 依次处理 c 的子节点(同一组兄弟的配对 pairs)。匿名分块(重复列表的平衡分块)里的子节点仍属这一组兄弟:与可视范围相交才进入,
 * 之前 / 之后的整块跳过(语法里括号记号是重复列表两端的定界符,不在重复项之间)。返回 false = 已过可视范围且无待配的左括号,可停。
 */
function walkChildren(state: EditorState, c: Cursor, pairs: Pairing, from: number, to: number, parsedTo: number, out: Out): boolean {
  if (!c.firstChild()) return true;
  let more = true;
  do {
    const start = c.from;
    const end = c.to;
    if (start >= to && pairs.pendingVisible === 0) {
      more = false;
      break;
    }
    if (c.type.isAnonymous) {
      if (end > from && start < to && !walkChildren(state, c, pairs, from, to, parsedTo, out)) {
        more = false;
        break;
      }
      continue;
    }
    const name = c.name;
    if (end - start === 1 && name.length === 1 && isBracketChar(name)) {
      pairs.add(name, start, start >= from && start < to);
    } else if (name === 'InterpolationStart' && state.sliceDoc(end - 1, end) === '{') {
      const at = end - start === 2 && state.sliceDoc(start, start + 1) === '$' ? start : end - 1;
      pairs.add('{', at, at >= from && at < to, end);
    } else if (name === 'InterpolationEnd' && end - start === 1 && state.sliceDoc(start, end) === '}') {
      pairs.add('}', start, start >= from && start < to);
    } else if (end > from && start < to && end > start) {
      const inner = new Pairing(pairs.depth, out);
      const truncated = end >= parsedTo;
      walkChildren(state, c, inner, from, to, parsedTo, out);
      if (truncated) inner.assumeClosed();
    }
  } while (c.nextSibling());
  c.parent();
  return more;
}

/**
 * 节点类型是否字符串 / 注释 / 正则(按高亮标签判断,旧式模式的记号同样适用;VSCode 同样按 token 类型排除这三类)。按类型缓存。
 * 转到括号(codemirror-text-commands)也用它跳过这些地方的括号。
 */
const nonCodeTypes = new WeakMap<object, boolean>();
export function isNonCodeToken(token: SyntaxNodeRef): boolean {
  let v = nonCodeTypes.get(token.type);
  if (v === undefined) {
    const style = getStyleTags(token);
    v = !!style && style.tags.some((tag) => tag.set.some((t) => t === tags.string || t === tags.comment || t === tags.regexp));
    nonCodeTypes.set(token.type, v);
  }
  return v;
}

function collectPlain(state: EditorState, tree: Tree, from: number, to: number, out: Out): void {
  const pairs = new Pairing(0, out);
  // 旧式模式的树是扁平记号:与字符扫描同步前进,找当前字符所在的记号
  const token = tree.cursor();
  let hasToken = token.firstChild();
  let pos = 0;
  const iter = state.doc.iter();
  while (!iter.next().done) {
    const text = iter.value;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (!isBracketChar(ch)) continue;
      const at = pos + i;
      if (at >= to && pairs.pendingVisible === 0) return;
      while (hasToken && token.to <= at) hasToken = token.nextSibling();
      if (hasToken && token.from <= at && isNonCodeToken(token)) continue;
      pairs.add(ch, at, at >= from && at < to);
    }
    pos += text.length;
  }
}

/** [from, to) 里要着色的括号(按位置升序)。 */
export function coloredBrackets(state: EditorState, from: number, to: number): ColoredBracket[] {
  const out: Out = [];
  const tree = syntaxTree(state);
  if (state.facet(language) instanceof StreamLanguage) {
    if (state.doc.length <= STREAM_SCAN_LIMIT) collectPlain(state, tree, from, to, out);
  } else {
    const parsedTo = tree.length < state.doc.length ? tree.length : Infinity;
    const top = new Pairing(0, out);
    walkChildren(state, tree.cursor(INCLUDE_ANONYMOUS), top, from, to, parsedTo, out);
    if (tree.length >= parsedTo) top.assumeClosed();
  }
  return out.sort((a, b) => a.from - b.from);
}

const LEVEL_MARKS = Array.from({ length: BRACKET_COLOR_COUNT }, (_, i) =>
  Decoration.mark({ class: `cm-bracket-${i + 1}` }),
);
const UNEXPECTED_MARK = Decoration.mark({ class: 'cm-bracket-unexpected' });

/**
 * 超长行(minified)只给前 LONG_LINE_COLUMN 列着色:VSCode editor.stopRenderingLineAfter 默认 10000,之后的文字根本不渲染;这里照常
 * 渲染文字,但不再给括号套着色 span —— 横向滚动整行时每屏上千个 span 的重绘明显变慢(e2e:2 MB 单行每步多 11 ms)。
 */
export const LONG_LINE_COLUMN = 10_000;

/** 给定可视范围的着色装饰(超长行第 LONG_LINE_COLUMN 列之后跳过)。 */
export function bracketDecorations(state: EditorState, ranges: readonly { from: number; to: number }[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = state.doc;
  for (const { from, to } of ranges) {
    let line = doc.lineAt(from);
    for (const b of coloredBrackets(state, from, to)) {
      if (b.from > line.to) line = doc.lineAt(b.from);
      if (b.from - line.from >= LONG_LINE_COLUMN) continue;
      builder.add(b.from, b.to, b.level === null ? UNEXPECTED_MARK : LEVEL_MARKS[b.level % BRACKET_COLOR_COUNT]!);
    }
  }
  return builder.finish();
}

/** 设置变了:重算装饰。 */
const refreshBrackets = StateEffect.define<null>();

export interface BracketColorizationOptions {
  /** editor.bracketPairColorization.enabled(每次重算时读取) */
  readonly enabled: () => boolean;
  /** 设置变化时回调(返回取消订阅);变化后重算 */
  readonly subscribe?: (onChange: () => void) => () => void;
}

/** 括号对着色扩展。 */
export function bracketPairColorization(opts: BracketColorizationOptions): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private readonly unsubscribe: () => void;
      constructor(readonly view: EditorView) {
        this.decorations = opts.enabled() ? bracketDecorations(view.state, view.visibleRanges) : Decoration.none;
        this.unsubscribe = opts.subscribe?.(() => view.dispatch({ effects: refreshBrackets.of(null) })) ?? (() => {});
      }
      update(u: ViewUpdate): void {
        if (
          u.docChanged ||
          u.viewportChanged ||
          syntaxTree(u.startState) !== syntaxTree(u.state) ||
          u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshBrackets)))
        ) {
          this.decorations = opts.enabled() ? bracketDecorations(u.state, u.view.visibleRanges) : Decoration.none;
        }
      }
      destroy(): void {
        this.unsubscribe();
      }
    },
    { decorations: (v) => v.decorations },
  );
  return [
    plugin,
    EditorView.theme({
      '.cm-bracket-1': { color: 'var(--md-bracket-1)' },
      '.cm-bracket-2': { color: 'var(--md-bracket-2)' },
      '.cm-bracket-3': { color: 'var(--md-bracket-3)' },
      '.cm-bracket-unexpected': { color: 'var(--md-bracket-unexpected)' },
    }),
  ];
}
