// 切换行注释(⌘/)/ 块注释(⇧⌥A):每个选区各自判断加还是去(VSCode CommentLineAction / BlockCommentAction 为每个选区各建一个
// LineCommentCommand / BlockCommentCommand)。CodeMirror 的 toggleComment / toggleBlockComment 把所有选区合起来判断:`// a⏎x⏎b`
// 第 1、3 行各一光标 ⌘/ 得 `// // a⏎x⏎// b`(VSCode `a⏎x⏎// b`)。单个选区的行注释加 / 去照 VSCode LineCommentCommand,
// 块注释:先按 VSCode 在选区首末行找包住它的注释去掉,找不到再照 CodeMirror。
// 代码编辑器(经命令注册表,codemirror-text-commands)与 Markdown 代码块(MilkdownEditor)共用。
// BDD: src/__tests__/editor-text-commands/

import {
  EditorSelection,
  Prec,
  type ChangeSet,
  type ChangeSpec,
  type EditorState,
  type Extension,
  type Line,
  type SelectionRange,
  type StateCommand,
  type Text,
} from '@codemirror/state';
import { keymap, type Command } from '@codemirror/view';
import { blockComment, blockUncomment } from '@codemirror/commands';
import { getIndentUnit, syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';

/** 块注释加在空处(插入 `/*  *\/` 整段,两个空格之间是空内容)时,光标该落的位置:开始符号 + 空格之后。 */
function emptyBlockCommentCursors(changes: ChangeSet): Map<number, number> {
  const inserted = new Map<number, number>();
  changes.iterChanges((fromA, toA, fromB, _toB, text) => {
    if (fromA !== toA) return;
    const m = /^(\S+) {2}(\S+)$/.exec(text.toString());
    if (m) inserted.set(fromA, fromB + m[1]!.length + 1);
  });
  return inserted;
}

/** 跑一个 StateCommand,把它要派发的改动(不派发)追加到 specs。 */
function collectChanges(state: EditorState, command: StateCommand, specs: ChangeSpec[]): void {
  command({ state, dispatch: (tr) => tr.changes.iterChanges((from, to, _b, _e, insert) => void specs.push({ from, to, insert })) });
}

/**
 * 逐选区切换块注释的改动:CodeMirror blockComment 只给未注释的选区加、blockUncomment 只给已注释的选区去,两者合起来即每个选区各自
 * 切换(toggleBlockComment 是「有未注释的就都加,否则都去」)。
 */
function blockToggleChanges(state: EditorState): ChangeSpec[] {
  const specs: ChangeSpec[] = [];
  collectChanges(state, blockComment, specs);
  collectChanges(state, blockUncomment, specs);
  return specs;
}

type BlockTokens = { open: string; close: string };
type CommentTokens = { line?: string; block?: BlockTokens };

/**
 * pos 处语言的注释符号。取不到(lang-vue 模板里的文本位置没有语言数据:缩进行的行首空白、文字 / 插值行)→ 退到该行首个非空白处,
 * 再沿 pos 处的外层语法节点逐层在节点起点取(模板里文字的外层元素是 HTML)。
 */
function commentTokensAt(state: EditorState, pos: number): CommentTokens | undefined {
  const at = (p: number): CommentTokens | undefined => state.languageDataAt<CommentTokens>('commentTokens', p, 1)[0];
  const tokens = at(pos);
  if (tokens) return tokens;
  // 顶层块(.vue 的 <template> / 自定义块;块之间的文字不是块)里走到这儿仍没有:只有不带 lang / lang="html" 的 <template> 是 HTML;pug 模板、<i18n> 里的 JSON
  // 这类没挂解析器的外语言块不套 HTML 注释符。先于按行首取判断:与开始标签同一行的代码行首是标签的 `<`(HTML)
  const outers: SyntaxNode[] = [];
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); node; node = node.parent) {
    if (node.name === 'Element' && node.parent && !node.parent.parent && !VUE_HTML_TEMPLATE.test(state.sliceDoc(node.from, node.from + 200))) {
      return undefined;
    }
    outers.push(node);
  }
  const line = state.doc.lineAt(pos);
  const start = line.text.search(/[^ \t]/);
  const onLine = start < 0 || line.from + start === pos ? undefined : at(line.from + start);
  if (onLine) return onLine;
  for (const node of outers) {
    const outer = node.from === pos ? undefined : at(node.from);
    if (outer) return outer;
  }
  return undefined;
}

const VUE_HTML_TEMPLATE = /^<template(?![^>]*\slang=(?!["']?html["'\s>]))[\s>]/;
const JS_COMMENT_TOKENS: CommentTokens = { line: '//', block: { open: '/*', close: '*/' } };

/**
 * 行首在 JSX 开标签 / 自闭合标签里(多行标签的属性行、`{...展开}` 行):那里是 JS(VSCode meta.tag.attributes 映射回 javascriptreact),
 * lang-javascript 给所有 JSX 节点的 `{/* *\/}` 在属性位置是语法错误。
 */
function inJsxTagAttributes(state: EditorState, pos: number): boolean {
  // 沿 JSX 节点往外找标签(结束符被注释掉、标签不再闭合时行首最内层是 JSXBuiltin 等);到元素为止(属性值里嵌的 JSX 的子节点不算)
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); node && /^JSX/.test(node.name); node = node.parent) {
    if (node.name === 'JSXOpenTag' || node.name === 'JSXSelfClosingTag') return node.from < pos;
    if (node.name === 'JSXElement' || node.name === 'JSXFragment') return false;
  }
  return false;
}

/**
 * 开闭符号相同(Python 三引号)时选区是不是在代码里(不在字符串 / 注释里):那就是加注释。CodeMirror blockUncomment 只按文本找紧邻
 * 选区的符号(`\s*` 还跨换行),分不清「上次加的三引号注释」与「两个字符串之间」—— 选中夹在两个三引号字符串之间的代码,前一个的
 * 收尾被当「开」、后一个的开头被当「闭」删掉。
 */
function inCode(state: EditorState, pos: number): boolean {
  // 只看最内层节点(字符串 / 注释是叶子):外层可能是把两个相邻字符串连同中间的代码包在一起的 ContinuedString
  return !/string|comment/i.test(syntaxTree(state).resolveInner(pos, 1).name);
}

/** 选区起点所在语言的块注释符号。 */
function blockTokensAt(state: EditorState, pos: number): BlockTokens | undefined {
  return commentTokensAt(state, pos)?.block;
}

/** 把 from–to 包进块注释(VSCode _createAddBlockCommentOperations:符号内侧各一个空格;空范围 → 一段 `/*  *\/`)。 */
function addBlockComment(from: number, to: number, { open, close }: BlockTokens): ChangeSpec[] {
  return from === to ? [{ from, insert: `${open}  ${close}` }] : [{ from, insert: `${open} ` }, { from: to, insert: ` ${close}` }];
}

/**
 * 去掉 sLine 第 sIdx 处的开始符号与 eLine 第 eIdx 处的结束符号(连同内侧紧邻的一个空格)。两者在同一行且挨在一起(`/**\/`、`/*  *\/`)→ 整段删掉。
 * Ported from microsoft/vscode src/vs/editor/contrib/comment/browser/blockCommentCommand.ts(_createRemoveBlockCommentOperations 与
 * 调用处的「把空格算进符号」),MIT License,© Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
function removeBlockTokens(sLine: Line, sIdx: number, eLine: Line, eIdx: number, { open, close }: BlockTokens): ChangeSpec[] {
  let openEnd = sIdx + open.length;
  if (openEnd < sLine.text.length && sLine.text.charCodeAt(openEnd) === 32) openEnd += 1;
  const closeEnd = eIdx + close.length;
  let closeStart = eIdx;
  if (closeStart > 0 && eLine.text.charCodeAt(closeStart - 1) === 32) closeStart -= 1;
  if (sLine.number === eLine.number && closeStart <= openEnd) {
    if (eIdx < sIdx + open.length) return [];
    if (closeStart === openEnd) return [{ from: sLine.from + sIdx, to: sLine.from + closeEnd }];
    // 两侧的空格是同一个(`/* *\/`):VSCode 把内侧范围归一成非空,按「符号连同一个空格」的长度向外删两处
    //(`a /* *\/ b` → `a b`,留下中间的空格)。向外多删的那个字符只在它是空格时删(VSCode 照删邻近字符,`x/* *\/y` 会把 x、y 也删掉)
    const text = sLine.text;
    const before = sIdx > 0 && text.charCodeAt(sIdx - 1) === 32 ? sIdx - 1 : sIdx;
    const after = closeEnd < text.length && text.charCodeAt(closeEnd) === 32 ? closeEnd + 1 : closeEnd;
    return [
      { from: sLine.from + before, to: sLine.from + closeStart },
      { from: sLine.from + openEnd, to: sLine.from + after },
    ];
  }
  return [
    { from: sLine.from + sIdx, to: sLine.from + openEnd },
    { from: eLine.from + closeStart, to: eLine.from + closeEnd },
  ];
}

/**
 * ⇧⌥A:选区首行在选区起点处(或之前)有开始符号、末行在终点处(或之后)有结束符号,且两者之间没有结束符号 → 去注释;两者之间
 * 有结束符号 → 'add'(包住选区加一层,第 299 轮);找不到 → null。
 * 光标 / 选区在单行块注释内部(`/* a|bc *\/`)同样去掉 —— CodeMirror blockUncomment 只认紧贴选区两端的符号,其余加一层,内层 `*\/`
 * 把外层提前结束成语法错误。
 * Ported from microsoft/vscode src/vs/editor/contrib/comment/browser/blockCommentCommand.ts(_createOperationsForBlockComment),
 * MIT License,© Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
function enclosingBlockComment(doc: Text, from: number, to: number, tokens: BlockTokens): ChangeSpec[] | 'add' | null {
  const { open, close } = tokens;
  const sLine = doc.lineAt(from);
  const eLine = doc.lineAt(to);
  const sIdx = sLine.text.lastIndexOf(open, from - sLine.from + open.length);
  const eIdx = eLine.text.indexOf(close, Math.max(0, to - eLine.from - close.length));
  if (sIdx < 0 || eIdx < 0) return null;
  if (sLine.number === eLine.number) {
    if (eIdx < sIdx + open.length) return null;
    // 两个符号之间夹着结束符号:是两段注释 → 包住选区加一层(VSCode "force to add a block comment";交给 CodeMirror 会因选区
    // 以开始符号起、以结束符号止当成一段去掉两端,留下不配对的符号)
    if (sLine.text.slice(sIdx + open.length, eIdx).includes(close)) return 'add';
  } else if (sLine.text.slice(sIdx + open.length).includes(close) || eLine.text.slice(0, eIdx).includes(close)) {
    return 'add';
  }
  return removeBlockTokens(sLine, sIdx, eLine, eIdx, tokens);
}

/**
 * ⌘/ 在只有块注释的语言(CSS / HTML …):行里已有一段注释(不必占满整行)→ 去掉它;找不到 → null(再按行加)。此前整行交给
 * CodeMirror 判断,`/* a *\/ b` 被套成 `/* /* a *\/ b *\/`。
 * Ported from microsoft/vscode src/vs/editor/contrib/comment/browser/lineCommentCommand.ts(_attemptRemoveBlockComment),
 * MIT License,© Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
function blockCommentOnLines(doc: Text, from: number, to: number, tokens: BlockTokens): ChangeSpec[] | null {
  const { open, close } = tokens;
  let sLine = doc.lineAt(from);
  let eLine = doc.lineAt(to);
  const firstNonWs = firstNonWhitespaceIndex(sLine.text);
  // VSCode 列从 1 起:max(首个非空白列(全空白为 0), 选区起始列) + 结束符号长度 - 1
  const allowedBefore = close.length + Math.max(firstNonWs < 0 ? 0 : firstNonWs + 1, from - sLine.from + 1) - 1;
  let sIdx = sLine.text.lastIndexOf(open, allowedBefore);
  let eIdx = eLine.text.indexOf(close, Math.max(0, to - eLine.from - open.length));
  if (sIdx >= 0 && eIdx < 0) {
    eIdx = sLine.text.indexOf(close, sIdx + open.length);
    eLine = sLine;
  }
  if (sIdx < 0 && eIdx >= 0) {
    sIdx = eLine.text.lastIndexOf(open, eIdx);
    sLine = eLine;
  }
  if (from === to && (sIdx < 0 || eIdx < 0)) {
    sLine = eLine = doc.lineAt(from);
    sIdx = sLine.text.indexOf(open);
    eIdx = sIdx < 0 ? -1 : sLine.text.indexOf(close, sIdx + open.length);
  }
  if (sIdx < 0 || eIdx < 0) return null;
  if (sLine.number > eLine.number || (sLine.number === eLine.number && eIdx < sIdx + open.length)) return null;
  return removeBlockTokens(sLine, sIdx, eLine, eIdx, tokens);
}

/** 把 ops 并进 specs:与已有改动重叠的跳过(同一段注释里的几个光标只去一次)。 */
function pushDisjoint(specs: ChangeSpec[], taken: { from: number; to: number }[], ops: ChangeSpec[]): boolean {
  // 纯插入按零宽区间算(落在别的选区要删的符号里同样算重叠:VSCode _getLoserCursorMap 丢掉落败光标的全部改动)
  const ranges = (ops as { from: number; to?: number }[]).map((o) => ({ from: o.from, to: o.to ?? o.from }));
  if (ranges.some((o) => taken.some((t) => o.from < t.to && t.from < o.to))) return false;
  taken.push(...ranges);
  specs.push(...ops);
  return true;
}

/**
 * 切换块注释(⇧⌥A):每个选区各自加 / 去(`/* a *\/ b` 选中 `/* a *\/` 与 `b` → `a /* b *\/`);空光标加注释时光标放到 `/*  *\/` 两个
 * 空格之间(VSCode BlockCommentCommand.computeCursorState:`f|oo` → `f/* | *\/oo`;CodeMirror 把光标留在注释前)。
 * Ported from microsoft/vscode src/vs/editor/contrib/comment/browser/comment.ts(BlockCommentAction)、blockCommentCommand.ts
 *(computeCursorState),MIT License,© Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
export const toggleBlockCommentAtCursor: Command = (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  // 先按 VSCode 在选区首末行找包住它的块注释(去掉);找不到的选区再交给 CodeMirror 加 / 去。按文档顺序逐选区并入:与前面选区的改动
  // 重叠(插入点落进别的选区要删的符号里、同一段注释里的几个光标)的选区落败,改动全部丢掉、选区去掉(VSCode _getLoserCursorMap)
  const specs: ChangeSpec[] = [];
  const taken: { from: number; to: number }[] = [];
  const losers = new Set<SelectionRange>();
  // 空光标加了一整段 `/*  *\/` → 插入点、它在 specs 里的下标、光标离插入起点的距离(按选区记:与相接的删除并成一处改动后从改动集认不出)
  const emptyInserts = new Map<SelectionRange, { at: number; index: number; ahead: number }>();
  const recordEmptyInsert = (r: SelectionRange, ops: ChangeSpec[], index: number): void => {
    const op = ops.length === 1 ? (ops[0] as { from: number; to?: number; insert?: string | Text }) : undefined;
    const m = op && (op.to ?? op.from) === op.from ? /^(\S+) {2}(\S+)$/.exec(String(op.insert ?? '')) : null;
    if (m) emptyInserts.set(r, { at: op!.from, index, ahead: m[1]!.length + 1 });
  };
  // 新文档里插入起点:插入点映射到同一处所有插入之前,再加上排在它前面、同一处的插入
  const insertStart = (changes: ChangeSet, { at, index }: { at: number; index: number }): number => {
    let pos = changes.mapPos(at, -1);
    for (const spec of specs.slice(0, index) as { from: number; to?: number; insert?: string | Text }[]) {
      if (spec.from === at && (spec.to ?? spec.from) === at) pos += String(spec.insert ?? '').length;
    }
    return pos;
  };
  // 去掉了注释的选区 → 两处删除(开始 / 结束符号连同内侧空格)
  const removed = new Map<SelectionRange, { from: number; to: number }[]>();
  for (const r of state.selection.ranges) {
    const tokens = blockTokensAt(state, r.from);
    let ops: ChangeSpec[];
    // 开闭符号相同(Python 三引号)且选区在代码里:直接加,不按文本找包住它的符号(见 inCode;下面两种找法都会把两侧字符串的
    // 引号认成一对)。选区在字符串里(上次加的注释)照旧去掉(加了再按一次还原)
    if (tokens && tokens.open === tokens.close && inCode(state, r.from)) ops = addBlockComment(r.from, r.to, tokens);
    else {
      const found = tokens && enclosingBlockComment(state.doc, r.from, r.to, tokens);
      if (found === 'add') ops = addBlockComment(r.from, r.to, tokens!);
      else if (found) ops = found;
      else {
        ops = blockToggleChanges(state.update({ selection: EditorSelection.create([r]), filter: false }).state);
        // CodeMirror 只在选区起点取语言数据(lang-vue 模板文字那里没有)→ 不动;这里已按外层节点取到符号 → 照 VSCode 加一层
        if (ops.length === 0 && tokens) ops = addBlockComment(r.from, r.to, tokens);
      }
      if (found && found !== 'add') {
        if (pushDisjoint(specs, taken, ops)) removed.set(r, ops as { from: number; to: number }[]);
        else losers.add(r);
        continue;
      }
    }
    const index = specs.length;
    if (!pushDisjoint(specs, taken, ops)) losers.add(r);
    else if (r.empty) recordEmptyInsert(r, ops, index);
  }
  if (specs.length === 0) return false;
  const changes = state.changes(specs);
  const main = state.selection.main;
  const kept = state.selection.ranges.filter((r) => !losers.has(r));
  const mainIndex = Math.max(0, kept.indexOf(main));
  const ranges = kept.map((r) => {
    // 去注释后选中原注释里的内容(VSCode computeCursorState:两处删除时选区 = 开始符号删除处之后 – 结束符号删除处之前)
    const ops = removed.get(r);
    if (ops && ops.length === 2) return EditorSelection.range(changes.mapPos(ops[0]!.to, 1), changes.mapPos(ops[1]!.from, -1));
    // 只删了一处(整段删掉紧挨选区的空注释):收拢到删除处(VSCode computeCursorState 只有一处反向编辑时返回该处空选区)
    if (ops && ops.length === 1) return EditorSelection.cursor(changes.mapPos(ops[0]!.from, -1));
    const ins = emptyInserts.get(r);
    if (ins) return EditorSelection.cursor(insertStart(changes, ins) + ins.ahead);
    // 选区一律正向(VSCode computeCursorState 返回 new Selection(开始符号之后, 结束符号之前))
    const mapped = r.map(changes);
    return mapped.empty ? mapped : EditorSelection.range(mapped.from, mapped.to);
  });
  view.dispatch({ changes, selection: EditorSelection.create(ranges, mainIndex), scrollIntoView: true });
  return true;
};

/** 第一个不是空格 / tab 的字符的下标,全是空格 / tab → -1(VSCode strings.firstNonWhitespaceIndex:全角空格、NBSP 不算空白)。 */
function firstNonWhitespaceIndex(text: string): number {
  for (let i = 0; i < text.length; i++) if (text[i] !== ' ' && text[i] !== '\t') return i;
  return -1;
}

/**
 * haystack 在 offset 处是否以 needle 开头,ASCII 字母不分大小写(.bat 的 `@rem` 也算 `@REM` 注释)。
 * Ported from microsoft/vscode src/vs/editor/contrib/comment/browser/blockCommentCommand.ts(_haystackHasNeedleAtOffset),
 * MIT License,© Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
function haystackHasNeedleAtOffset(haystack: string, needle: string, offset: number): boolean {
  if (offset < 0 || offset + needle.length > haystack.length) return false;
  for (let i = 0; i < needle.length; i++) {
    const a = haystack.charCodeAt(offset + i);
    const b = needle.charCodeAt(i);
    if (a === b) continue;
    if (a >= 65 && a <= 90 && a + 32 === b) continue; // A–Z 对应的小写
    if (b >= 65 && b <= 90 && b + 32 === a) continue;
    return false;
  }
  return true;
}

/** 前进一个字符后的可见列:tab 跳到下一个 indentSize 的倍数(VSCode LineCommentCommand.nextVisibleColumn)。 */
const nextVisibleColumn = (col: number, indentSize: number, isTab: boolean): number =>
  isTab ? col + (indentSize - (col % indentSize)) : col + 1;

/**
 * 一个选区的第 first – last 行切换行注释(token)的改动:非空白行都已在缩进后以 token 开头(ASCII 字母不分大小写)→ 去掉 token 及其后一个空格;否则加
 * `token `,插入点取各行缩进的最小可见列、向下取整到 indentSize 的倍数,再换算回每行的字符偏移。只有空格 / tab 的行跳过,
 * 选区内全是这样的行时都加注释(onlyWhitespaceLines)。
 * Ported from microsoft/vscode src/vs/editor/contrib/comment/browser/lineCommentCommand.ts(_analyzeLines、
 * _normalizeInsertionPoint、_createRemoveLineCommentsOperations、_createAddLineCommentsOperations),MIT License,
 * © Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
function lineCommentChanges(doc: Text, first: number, last: number, token: string, indentSize: number, specs: ChangeSpec[]): void {
  const lines: { from: number; text: string; offset: number; ignore: boolean }[] = [];
  let remove = true;
  let onlyWhitespaceLines = true;
  for (let n = first; n <= last; n++) {
    const { from, text } = doc.line(n);
    const start = firstNonWhitespaceIndex(text);
    if (start < 0) {
      lines.push({ from, text, offset: text.length, ignore: true });
      continue;
    }
    onlyWhitespaceLines = false;
    lines.push({ from, text, offset: start, ignore: false });
    if (!haystackHasNeedleAtOffset(text, token, start)) remove = false;
  }
  if (onlyWhitespaceLines) {
    remove = false;
    for (const l of lines) l.ignore = false;
  }
  const used = lines.filter((l) => !l.ignore);
  if (remove) {
    for (const l of used) {
      const from = l.from + l.offset;
      const to = from + token.length;
      specs.push({ from, to: l.text[to - l.from] === ' ' ? to + 1 : to });
    }
    return;
  }
  let minVisibleColumn = Number.MAX_SAFE_INTEGER;
  for (const l of used) {
    let col = 0;
    for (let j = 0; col < minVisibleColumn && j < l.offset; j++) col = nextVisibleColumn(col, indentSize, l.text[j] === '\t');
    if (col < minVisibleColumn) minVisibleColumn = col;
  }
  minVisibleColumn = Math.floor(minVisibleColumn / indentSize) * indentSize;
  for (const l of used) {
    let col = 0;
    let j = 0;
    for (; col < minVisibleColumn && j < l.offset; j++) col = nextVisibleColumn(col, indentSize, l.text[j] === '\t');
    specs.push({ from: l.from + (col > minVisibleColumn ? j - 1 : j), insert: `${token} ` });
  }
}

/**
 * 切换行注释(⌘/):每个选区所在的行各自判断加 / 去(VSCode CommentLineAction);后一个选区的首行就是前一个选区的末行时,该行归前一个
 * 选区(VSCode ignoreFirstLine;按文档顺序,VSCode 按选区创建顺序),同一行的多个光标只切换一次。
 * 有行注释的语言 → 行注释;只有块注释的语言(CSS / HTML …)→ 按行加 / 去块注释(从首行缩进后到末行行尾),空光标的落点
 * 照 VSCode LineCommentCommand._executeBlockComment / computeCursorState:光标正好在插入开始符号处(行首)→ 落到「开始符号 + 空格」
 * 之后(`|a {}` → `/* |a {} *\/`);在行尾 → 留在结束符号前;空行 / 只有空白的行(插入整段 `/*  *\/`)→ 落在两个空格之间
 * (`|` → `/* | *\/`、HTML `<!-- | -->`)。CodeMirror 把光标留在插入的符号之前。
 * Ported from microsoft/vscode src/vs/editor/contrib/comment/browser/comment.ts(CommentLineAction)、lineCommentCommand.ts
 *(_executeBlockComment / computeCursorState),MIT License,© Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
export const toggleLineComment: Command = (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  const { doc } = state;
  const specs: ChangeSpec[] = [];
  const byBlock = new Set<number>(); // 按行加 / 去块注释的选区下标
  const taken: { from: number; to: number }[] = []; // 已去掉的块注释符号(同一段注释的几个光标只去一次)
  let prevEndLine = 0;
  state.selection.ranges.forEach((r, i) => {
    const startLine = doc.lineAt(r.from);
    const endLine = doc.lineAt(r.to);
    // 选区止于下一行行首时不含该行(VSCode endColumn === 1)
    const last = r.to > r.from && r.to === endLine.from && endLine.number > startLine.number ? endLine.number - 1 : endLine.number;
    const first = startLine.number === prevEndLine ? startLine.number + 1 : startLine.number;
    prevEndLine = endLine.number;
    // 注释符号按选区首行的语言(VSCode getLanguageIdAtPosition(startLineNumber, 1))
    const tokens = inJsxTagAttributes(state, startLine.from) ? JS_COMMENT_TOKENS : commentTokensAt(state, startLine.from);
    if (!tokens?.line && !tokens?.block) return;
    if (!tokens.line) byBlock.add(i);
    if (first > last) return;
    if (tokens.line) {
      lineCommentChanges(doc, first, last, tokens.line, getIndentUnit(state), specs);
      return;
    }
    // 终点同样按 last 截(VSCode setEndPosition(endLine - 1, maxColumn)):不在下一行(没选中)找注释符号
    const removed = tokens.block && blockCommentOnLines(doc, r.from, last < endLine.number ? doc.line(last).to : r.to, tokens.block);
    if (removed) {
      pushDisjoint(specs, taken, removed);
      return;
    }
    const firstLine = doc.line(first);
    // VSCode _executeBlockComment:全是空白时空光标 → 行尾;有选区 → 行首(getLineFirstNonWhitespaceColumn 给 0,校正成第 1 列)
    const nonWs = firstNonWhitespaceIndex(firstLine.text);
    // 「空选区」按截过的选区算(止于下一行行首的截到上一行行尾:只选了空白行行尾换行的同空光标)
    const empty = r.from === (last < endLine.number ? doc.line(last).to : r.to);
    const start = nonWs >= 0 ? nonWs : empty ? firstLine.text.length : 0;
    // 符号就用上面按行首取到的(VSCode 只取一次):不交给 CodeMirror blockComment 在首个非空白字符处重取 —— JSX 子节点里以
    // `{表达式}` 开头的行那里是 JS,拿到 `/* */`
    if (tokens.block) {
      specs.push(...addBlockComment(firstLine.from + start, doc.line(last).to, tokens.block));
    }
  });
  if (specs.length === 0) return false;
  const changes = state.changes(specs);
  const emptyLine = emptyBlockCommentCursors(changes);
  const ranges = state.selection.ranges.map((r, i) => {
    // 行注释:加注释时选区按 assoc 1 映射(同 CodeMirror toggleComment:行首光标落到注释符号之后)
    if (!byBlock.has(i)) return r.map(changes, 1);
    if (!r.empty) return r.map(changes);
    const between = emptyLine.get(r.head);
    if (between !== undefined) return EditorSelection.cursor(between);
    // VSCode trackSelection:空光标在行尾 → 插在此处的文字落在光标后;否则光标随插入后移
    return r.map(changes, r.head === doc.lineAt(r.head).to ? -1 : 1);
  });
  // 光标在视口外时滚回(VSCode _executeEdit 光标状态变化即 revealAll;移动 / 复制 / 删除行同)
  view.dispatch({ changes, selection: EditorSelection.create(ranges, state.selection.mainIndex), scrollIntoView: true });
  return true;
};

/**
 * Markdown 代码块(Crepe 自带 CodeMirror 原版 defaultKeymap 的 ⌘/ / ⇧⌥A,不经命令注册表)换成上面这两个逐选区的命令
 *(markdownCodeBlockTheme 挂上;同 replaceBasicSetupOccurrenceKeys)。
 */
export const replaceBasicSetupCommentKeys: Extension = Prec.high(
  keymap.of([
    { key: 'Mod-/', run: toggleLineComment },
    { key: 'Alt-A', run: toggleBlockCommentAtCursor },
  ]),
);
