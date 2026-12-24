// 自动闭合 / 包裹选区对齐 VSCode(editor.autoClosingBrackets / editor.autoSurround 默认 languageDefined):
// - autoCloseBefore:光标后是这些字符(或空白 / 行尾)时输入左括号才补右括号。CodeMirror closeBrackets 的 `before` 默认
//   `)]}:;>`,`f(|, b)` / `a|.b` / `x|= 1` 输入左括号不补;这里按文件语言给出 VSCode 的集合,并入当前生效的 closeBrackets 配置
//  (语言包 / 语言配置给的括号表照旧)。
// - 包裹选区:有选区时输入 surroundingPairs 里的左侧字符 → 两侧包上、选区留在原文字上(多光标各自包,一步撤销)。closeBrackets
//   一张表同时决定闭合与包裹,VSCode 两张表分开(Markdown 选中文字输入 `*` / `_` / `` ` `` 要包裹,但 `"` 不自动闭合)。
//   不包裹的情形(选区全是空白、在单个引号上输入引号、字符不在表里)若 closeBrackets 会去包裹 → 按普通输入替换选区。
//   多光标有的有选区、有的为空:VSCode 既不包裹也不闭合 → 同样按普通输入(closeBrackets 会包裹非空的、闭合空的)。
// - Markdown 编辑模式代码块(codeBlockAutoClosing):同上,语言配置按代码块语言取。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/common/cursor/cursorTypeEditOperations.ts(SurroundSelectionOperation)、
// src/vs/editor/common/languages/supports/characterPair.ts(DEFAULT_AUTOCLOSE_BEFORE_LANGUAGE_DEFINED_BRACKETS)。
// BDD: src/__tests__/editor-auto-closing/

import { EditorSelection, EditorState, Facet, Prec, type Extension, type SelectionRange } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';
import { language, syntaxTree, type Language } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { DEFAULT_AUTO_CLOSE_BEFORE, DEFAULT_QUOTE_AUTO_CLOSE_BEFORE, LANGUAGE_DATA_IDS, vscodeLanguageConfig } from './vscode-language-config';

/** languageData 键:当前语言的 surroundingPairs(codemirror-language-config 按语言给)。 */
export const SURROUNDING_PAIRS = 'surroundingPairs';
/** languageData 键:当前语言各引号的 notIn(见 vscode-language-config QUOTE_NOT_IN)。 */
export const QUOTE_NOT_IN = 'quoteNotIn';

/** 当前文件语言的 autoCloseBefore(随语言配置进语言 Compartment;未给 = VSCode 默认)。 */
export const autoCloseBefore = Facet.define<string, string>({ combine: (values) => values[0] ?? DEFAULT_AUTO_CLOSE_BEFORE });

type LanguageData = { readonly [name: string]: unknown };
type LanguageDataProvider = (state: EditorState, pos: number, side: 0 | 1 | -1) => readonly LanguageData[];

const hasOwn = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);

/** closeBrackets 取第一个提供者的整份配置:取其余提供者里第一份,补上 before(只在查 closeBrackets 时才算)。 */
const closeBracketsWithBefore: LanguageDataProvider = (state, pos, side) => [
  {
    get closeBrackets() {
      let base: object | undefined;
      for (const provider of state.facet(EditorState.languageData)) {
        if (provider === closeBracketsWithBefore) continue;
        const found = provider(state, pos, side).find((data) => hasOwn(data, 'closeBrackets'));
        if (found) {
          base = found.closeBrackets as object | undefined;
          break;
        }
      }
      return { ...base, before: state.facet(autoCloseBefore) };
    },
  },
];

/** @codemirror/autocomplete closeBrackets 的缺省括号表与右侧字符(closing)。 */
const DEFAULT_BRACKETS: readonly string[] = ['(', '[', '{', "'", '"'];
const DEFINED_CLOSING = '()[]{}<>«»»«［］｛｝';
function closingOf(ch: string): string {
  const i = DEFINED_CLOSING.indexOf(ch);
  return i >= 0 && i % 2 === 0 ? DEFINED_CLOSING[i + 1]! : ch;
}

function closeBracketTokens(state: EditorState, pos: number): readonly string[] {
  const conf = state.languageDataAt<{ brackets?: readonly string[] }>('closeBrackets', pos)[0];
  return conf?.brackets ?? DEFAULT_BRACKETS;
}

/** 当前语言的 surroundingPairs;没配置的语言 = 其自动闭合表(VSCode 未写 surroundingPairs 时取 autoClosingPairs)。 */
function surroundingPairs(state: EditorState, pos: number): readonly (readonly [string, string])[] {
  const own = state.languageDataAt<readonly (readonly [string, string])[]>(SURROUNDING_PAIRS, pos)[0];
  if (own) return own;
  return closeBracketTokens(state, pos)
    .filter((t) => t.length === 1)
    .map((t) => [t, closingOf(t)] as const);
}

const isQuote = (ch: string): boolean => ch === "'" || ch === '"' || ch === '`';

/** VSCode _isSurroundSelectionType 对单个选区的判断:不全是空格 / tab;在单个引号上输入引号不包裹。 */
function canSurround(state: EditorState, range: SelectionRange, ch: string): boolean {
  const text = state.sliceDoc(range.from, range.to);
  if (!/[^ \t\r\n]/.test(text)) return false;
  return !(isQuote(ch) && text.length === 1 && isQuote(text));
}

const surroundInput = EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  if (view.composing || view.compositionStarted || state.readOnly) return false;
  const main = state.selection.main;
  if (from !== main.from || to !== main.to || state.selection.ranges.every((r) => r.empty)) return false;
  // 部分选区为空:VSCode 既不包裹(_isSurroundSelectionType)也不闭合(getAutoClosingPair)→ 落到下方按普通输入
  const pair = !state.selection.ranges.some((r) => r.empty) && surroundingPairs(state, main.head).find(([open]) => open === text);
  if (pair && state.selection.ranges.every((r) => canSurround(state, r, text))) {
    const [open, close] = pair;
    const changes = state.changeByRange((r) => ({
      changes: [
        { from: r.from, insert: open },
        { from: r.to, insert: close },
      ],
      // 固定正向(VSCode surroundSelectionCommand.computeCursorState):反向选区包裹后也归正
      range: EditorSelection.range(r.from + open.length, r.to + open.length),
    }));
    // VSCode 包裹前后各断一次撤销(shouldPushStackElementBefore / After)
    view.dispatch(state.update(changes, { scrollIntoView: true, userEvent: 'input.type', annotations: isolateHistory.of('full') }));
    return true;
  }
  if (!closeBracketTokens(state, main.head).includes(text)) return false;
  view.dispatch(state.update(state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input.type' }));
  return true;
});

/**
 * 反斜杠后键入引号、光标后正是同一个引号:按普通输入(VSCode isAutoClosingOvertype「Do not over-type quotes after a backslash」)。
 * closeBrackets 此时会越过自动补上的右引号(`'it\'s` 丢了右引号);不是自动补上的它本来也按普通输入,所以不必区分。
 * 多光标:VSCode 要全部光标都能越过才越过 → 有一个在反斜杠后就都按普通输入。
 */
const escapedQuoteInput = EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  if (!isQuote(text) || view.composing || view.compositionStarted || state.readOnly) return false;
  const main = state.selection.main;
  if (from !== main.from || to !== main.to || !state.selection.ranges.every((r) => r.empty)) return false;
  const escaped = state.selection.ranges.some(
    (r) => state.sliceDoc(r.head - 1, r.head) === '\\' && state.sliceDoc(r.head, r.head + 1) === text,
  );
  if (!escaped) return false;
  view.dispatch(state.update(state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input.type' }));
  return true;
});

/** 节点是字符串 / 注释(按节点名;ContinuedString 是把相邻字符串连同中间代码包在一起的容器,不算)。 */
function quoteKindOf(name: string): 'string' | 'comment' | null {
  // AttributeValue / JSXAttributeValue:XML、JSX 的属性值(HTML 的引号没有 notIn,不受影响)
  return /comment/i.test(name) ? 'comment' : /string|AttributeValue/i.test(name) && name !== 'ContinuedString' ? 'string' : null;
}

/** Python f-string(lezer 节点 FormatString)里 pos 落在 `{…}` 替换段内:那里是代码(`{{` / `}}` 是转义的花括号)。 */
function inFormatReplacement(state: EditorState, from: number, pos: number): boolean {
  const text = state.sliceDoc(from, pos);
  let depth = 0;
  let nested = 0; // 替换段表达式里的 ( [ 深度
  let spec = false; // 已进入格式说明(`{x:'<10}`:那里的引号是填充字符,不是字符串)
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    // 替换段表达式里的字符串(`{d['{']}`)整段跳过:里面的花括号不算
    if (depth > 0 && !spec && isQuote(ch)) {
      const end = text.indexOf(ch, i + 1);
      if (end < 0) break;
      i = end;
      continue;
    }
    if (ch === '{') {
      if (depth === 0 && text[i + 1] === '{') i += 1;
      else depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0) {
        spec = false;
        nested = 0;
      }
    } else if (depth === 1 && !spec) {
      if (ch === '(' || ch === '[') nested += 1;
      else if (ch === ')' || ch === ']') nested = Math.max(0, nested - 1);
      else if (ch === ':' && nested === 0) spec = true;
    }
  }
  return depth > 0;
}

/** 流式 token 不跨行:多行字面量的续行 token 从行首开始 → 沿「上一行以 string token 结束」回到字面量的起始 token。 */
function literalStart(state: EditorState, from: number): number {
  const tree = syntaxTree(state);
  let start = from;
  for (let n = 0; n < 500; n++) {
    const line = state.doc.lineAt(start);
    if (line.number === 1 || /\S/.test(line.text.slice(0, start - line.from))) break;
    const prevEnd = line.from - 1;
    const node = tree.resolveInner(prevEnd, -1);
    if (node.name !== 'string' || node.to !== prevEnd || node.from >= prevEnd) break;
    start = node.from;
  }
  return start;
}

/**
 * 流式语法的字符串 token 把插值一并包进去:pos 落在没闭合的插值开头之后 → 那里是代码。只对表里带标记的语言:
 * Ruby(`#` 项)的 `#{…}` —— 单引号、`%q` / `%w` / `%i` / `%s`、`<<~'ID'` 不插值;Swift(`\` 项)的 `\(…)`。
 * 别的语言字符串里的 `#{` 只是文本。
 */
function inHashInterpolation(state: EditorState, from: number, pos: number): boolean {
  const table = state.languageDataAt<Readonly<Record<string, string>>>(QUOTE_NOT_IN, pos)[0];
  const ruby = table?.['#'] !== undefined;
  if (!ruby && table?.['\\'] === undefined) return false;
  const text = state.sliceDoc(from, pos);
  // from 是流式 token 的起点,不一定是字面量的起点(第二个插值的 token 从上一个 `}` 开始;%Q( / heredoc 不以引号开头;续行
  // 的 token 从行首开始):只排除不插值的形态
  if (ruby) {
    const start = literalStart(state, from);
    if (/^(?:'|%[qwis]|<<[~-]?')/.test(state.sliceDoc(start, Math.min(pos, start + 4)))) return false;
    // heredoc 的 `<<~'ID'` 不一定是 string token:看正文第一行的上一行
    const first = state.doc.lineAt(start);
    if (first.number > 1 && /<<[~-]?'\w+'/.test(state.doc.line(first.number - 1).text)) return false;
  }
  const [lead, open, close] = ruby ? ['#', '{', '}'] : ['\\', '(', ')'];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === lead && text[i + 1] === open) {
      depth += 1;
      i += 1;
    } else if (depth > 0 && ch === open) depth += 1;
    else if (depth > 0 && ch === close) depth -= 1;
  }
  return depth > 0;
}

/**
 * pos 在字符串 / 注释里面(VSCode shouldAutoClose:先看光标前一个字符的 token,再看在此插入一个字符后的 token):严格在节点内部,
 * 或紧贴节点末尾 —— 已闭合的(`"a"|`、`/* a *\/|`:前一个字符属于它)与延伸到行尾没闭合的(行注释、没写完的字符串)都算。
 * 没闭合又没到行尾的不算(流式语法里 Ruby `"a #{|}"` 的字符串 token 正好结束在 `#{` 之后,其后是代码)。
 */
function quoteContextAt(state: EditorState, pos: number): 'string' | 'comment' | null {
  const tree = syntaxTree(state);
  const around = tree.resolveInner(pos, 0);
  if (around.from < pos && pos < around.to) {
    const kind = quoteKindOf(around.name);
    if (around.name === 'FormatString' && inFormatReplacement(state, around.from, pos)) return null;
    if (around.name === 'string' && inHashInterpolation(state, around.from, pos)) return null;
    if (kind !== null) return kind;
  }
  const before = tree.resolveInner(pos, -1);
  if (before.to !== pos || before.from >= pos) return null;
  const kind = quoteKindOf(before.name);
  if (kind === null) return null;
  if (pos === state.doc.lineAt(pos).to) return kind;
  // 没到行尾就结束的注释必是已闭合的块注释(行注释、没写完的块注释都延伸到行尾)
  if (kind === 'comment') return kind;
  if (!isQuote(state.sliceDoc(pos - 1, pos))) return null;
  // 末字符是属于字符串 token 的引号(含流式语法把 `"$a"` / `"$(ls)"` 的引号单独切成的长度 1 的 token)→ 在字符串里
  return kind;
}

/** pos 前一个字符是引号 quote,且它是某个字符串节点的开头或结尾。 */
function isDelimiterBefore(state: EditorState, pos: number, quote: string): boolean {
  if (state.sliceDoc(pos - 1, pos) !== quote) return false;
  const before = syntaxTree(state).resolveInner(pos, -1);
  return quoteKindOf(before.name) === 'string' && (before.from === pos - 1 || before.to === pos);
}

/**
 * 引号的自动闭合按 VSCode 的两条规则收紧(closeBrackets 只看「光标后不是单词字符」):
 * - notIn:按语言的表(QUOTE_NOT_IN;如 JS `"` 在字符串里不闭合,`'` / 反引号在字符串与注释里都不闭合;html / yaml 没有限制)。
 *   `"I said |"` 键入 `'` 只得一个、`// don |` 键入 `'` 只得一个。没有表的语言不限制。
 * - autoCloseBefore:光标后须是该集合里的字符 / 空白 / 行尾(`|(x)` 键入 `"` 只得一个;closeBrackets 会补成 `""(x)`)。语言没写
 *   autoCloseBefore 时引号用不含引号的默认集合(VSCode DEFAULT_AUTOCLOSE_BEFORE_LANGUAGE_DEFINED_QUOTES;只对有 notIn 表的语言)。
 * 光标后正是同一个引号(越过自动补上的右引号、三引号)不管,交给 closeBrackets。多光标:有一个不该闭合就都按普通输入
 *(VSCode 要全部光标都能闭合才闭合)。
 */
const quoteContextInput = EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  if (!isQuote(text) || view.composing || view.compositionStarted || state.readOnly) return false;
  const main = state.selection.main;
  if (from !== main.from || to !== main.to || !state.selection.ranges.every((r) => r.empty)) return false;
  if (!closeBracketTokens(state, main.head).includes(text)) return false;
  const own = state.facet(autoCloseBefore);
  let plain = false;
  for (const r of state.selection.ranges) {
    const next = state.sliceDoc(r.head, r.head + 1);
    if (next === text) return false;
    const table = state.languageDataAt<Readonly<Record<string, string>>>(QUOTE_NOT_IN, r.head)[0];
    // 不含引号的默认集合只用于有表的语言(VSCode 内置语言);没有表的(.vue 等,配置来自第三方扩展)沿用括号的集合
    const before = own === DEFAULT_AUTO_CLOSE_BEFORE && table ? DEFAULT_QUOTE_AUTO_CLOSE_BEFORE : own;
    if (next !== '' && !/\s/.test(next) && !before.includes(next)) plain = true;
    const notIn = table?.[text];
    // 光标前正是同一个引号且它是字符串的定界符(刚开的引号、三引号的第 2 / 3 个)交给 closeBrackets;字符串 / 注释中间连打
    // 两个引号(`"a = '|"`)不算
    if (notIn && !isDelimiterBefore(state, r.head, text)) {
      const context = quoteContextAt(state, r.head);
      if (context !== null && notIn.includes(context[0]!)) plain = true;
    }
  }
  if (!plain) return false;
  view.dispatch(state.update(state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input.type' }));
  return true;
});

/** CodeEditor 常驻:autoCloseBefore 并入 closeBrackets 配置 + 包裹选区 / 转义引号(先于 closeBrackets 的输入处理)。 */
export const autoClosing: Extension = [
  Prec.highest(EditorState.languageData.of(closeBracketsWithBefore)),
  Prec.high(surroundInput),
  Prec.high(escapedQuoteInput),
  Prec.high(quoteContextInput),
];

const blockLanguageIds = new WeakMap<Language, string>();

/**
 * Markdown 代码块的语言(Crepe 经 @codemirror/language-data 懒加载的语言包)→ VSCode 语言 id。只缓存查到的:同一语言对象
 * 可能先由别处(CodeEditor 内置语言)用上、语言表条目后才加载。
 */
function codeBlockLanguageId(state: EditorState): string | undefined {
  const lang = state.facet(language);
  if (lang === null) return undefined;
  let id = blockLanguageIds.get(lang);
  if (id === undefined) {
    const desc = languages.find((d) => d.support?.language === lang);
    id = desc && LANGUAGE_DATA_IDS.get(desc.name);
    if (id !== undefined) blockLanguageIds.set(lang, id);
  }
  return id;
}

const blockLanguageData = new Map<string, readonly LanguageData[]>();

/** 代码块语言的自动闭合表 / 包裹表(同 CodeEditor 的 languageConfigExtension,只取自动闭合相关的两项)。 */
const codeBlockLanguageData: LanguageDataProvider = (state) => {
  const id = codeBlockLanguageId(state);
  if (id === undefined) return [];
  let hit = blockLanguageData.get(id);
  if (!hit) {
    const cfg = vscodeLanguageConfig(id);
    const data: Record<string, unknown> = {};
    if (cfg?.closeBrackets) data.closeBrackets = cfg.closeBrackets;
    if (cfg?.surroundingPairs) data[SURROUNDING_PAIRS] = cfg.surroundingPairs;
    if (cfg?.quoteNotIn) data[QUOTE_NOT_IN] = cfg.quoteNotIn;
    hit = Object.keys(data).length > 0 ? [data] : [];
    blockLanguageData.set(id, hit);
  }
  return hit;
};

/**
 * Markdown 编辑模式代码块(Crepe 自建 CodeMirror,无 languageConfigExtension):autoClosing + 按代码块语言取 autoCloseBefore /
 * 自动闭合表 / 包裹表(同该语言的代码文件)。
 */
export const codeBlockAutoClosing: Extension = [
  autoClosing,
  Prec.high(EditorState.languageData.of(codeBlockLanguageData)),
  autoCloseBefore.compute([language], (state) => vscodeLanguageConfig(codeBlockLanguageId(state))?.autoCloseBefore ?? DEFAULT_AUTO_CLOSE_BEFORE),
];
