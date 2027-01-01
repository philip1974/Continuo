// 按词移动 / 选择 / 删除对齐 VSCode(CodeMirror 自带的 cursorGroup* / selectGroup* / deleteGroup* 按「字符类别组」走,单个标点
// 也停一次:`foo.bar` ⌥→ 停在 `foo|`、`foo.|`;VSCode 跳过紧跟普通字符的单个分隔符):
// - ⌥← / ⌥⇧←(Windows / Linux Ctrl+← / Ctrl+Shift+←)= cursorWordLeft / cursorWordLeftSelect(WordStartFast:停在词首,
//   紧跟普通字符的单个分隔符跳过;多光标时不跳过,免得各光标停得不一致);
// - ⌥→ / ⌥⇧→(Ctrl+→ / Ctrl+Shift+→)= cursorWordEndRight / cursorWordEndRightSelect(WordEnd:停在词尾,同样跳过单个分隔符);
// - ⌥⌫ / ⌥⌦(Ctrl+Backspace / Ctrl+Delete)= deleteWordLeft(WordStart)/ deleteWordRight(WordEnd),带空白启发:光标前连续
//   ≥ 2 个空白只删空白,光标后有空白先只删空白;有选区删选区;前后各断开撤销(VSCode pushUndoStop)。
// 词的划分按 VSCode 默认 editor.wordSeparators(USUAL_WORD_SEPARATORS)+ 空格 / tab 为空白,其余字符(含中日韩文字、全角标点、
// 全角空格)都是普通字符;不启用 Intl.Segmenter(VSCode editor.wordSegmenterLocales 默认为空)。按逻辑行(model 行)走,在行首 /
// 行尾时越到上一行行尾 / 下一行。有选区时移动从光标端(head)出发(VSCode 同,不像 CodeMirror 先收拢到选区一端)。
// 刻意差异:不移植 deleteWordLeft 的「自动闭合对一起删」(`(|)` 里 ⌥⌫ 只删左侧,同 CodeMirror 原行为);落点在原子区间(折叠
// 占位等)内时挪到区间边缘(同 CodeMirror deleteBy)。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/common/cursor/cursorWordOperations.ts(WordOperations._findPreviousWordOnLine / _findNextWordOnLine /
// moveWordLeft / moveWordRight / deleteWordLeft / deleteWordRight 及空白启发)、src/vs/editor/common/core/wordCharacterClassifier.ts、
// src/vs/editor/contrib/wordOperations/browser/wordOperations.ts(各命令的导航类型与默认键)。
// 双击选词 / 双击拖动(WordOperations.word,viewController 双击分支)、从空光标取词(getWordAtPosition:⌘D / ⇧⌘L / ⌘F 带入)
// 与全字匹配的词边界(textModelSearch isValidMatch)同样按这套分隔符,不按 CodeMirror charCategorizer(语言包 wordChars:
// lang-css 的 `-`、lang-javascript 的 `$`;`·`、全角标点算非词字符)。光标处单词高亮(wordHighlighter)取词按语言 wordPattern,
// 仍用 CodeMirror wordAt。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/common/cursor/cursorWordOperations.ts(WordOperations.word / getWordAtPosition)、
// src/vs/editor/browser/view/viewController.ts(双击 → WordSelect / WordSelectDrag)、src/vs/editor/common/cursorCommon.ts
//(SingleCursorState._computeSelection)、src/vs/editor/common/model/textModelSearch.ts(isValidMatch)。
// doubleClickWordSelect 的鼠标选择结构 Ported from codemirror/view(MIT, © Marijn Haverbeke and others; see LICENSE-3RD-PARTY.md)
// src/input.ts(basicMouseSelection)。
// skipAtomic Ported from codemirror/commands (MIT, © Marijn Haverbeke and others; see LICENSE-3RD-PARTY.md)。
// BDD: src/__tests__/editor-word-navigation/

import { foldedRanges } from '@codemirror/language';
import { EditorSelection, Prec, type EditorState, type Extension, type Text } from '@codemirror/state';
import { EditorView, keymap, type Command, type KeyBinding } from '@codemirror/view';
import {
  cursorGroupLeft,
  cursorGroupRight,
  defaultKeymap,
  deleteGroupBackward,
  deleteGroupForward,
  isolateHistory,
  selectGroupLeft,
  selectGroupRight,
} from '@codemirror/commands';

/** VSCode editor.wordSeparators 默认值(src/vs/editor/common/core/wordHelper.ts USUAL_WORD_SEPARATORS)。 */
export const USUAL_WORD_SEPARATORS = '`~!@#$%^&*()-=+[{]}\\|;:\'",.<>/?';

// WordCharacterClass
const REGULAR = 0;
const WHITESPACE = 1;
const SEPARATOR = 2;
type CharClass = typeof REGULAR | typeof WHITESPACE | typeof SEPARATOR;

// WordType
const NONE = 0;
const WORD_REGULAR = 1;
const WORD_SEPARATOR = 2;
type WordType = typeof NONE | typeof WORD_REGULAR | typeof WORD_SEPARATOR;

const SEPARATOR_CODES: ReadonlySet<number> = new Set(Array.from(USUAL_WORD_SEPARATORS, (c) => c.charCodeAt(0)));

function charClass(code: number): CharClass {
  if (code === 32 || code === 9) return WHITESPACE;
  return SEPARATOR_CODES.has(code) ? SEPARATOR : REGULAR;
}

/** 行内的一个词(0 起下标,end 不含)。 */
interface FoundWord {
  start: number;
  end: number;
  wordType: WordType;
  /** 词因何结束(其后字符的类别)。 */
  nextCharClass: CharClass;
}

function findEndOfWord(line: string, wordType: WordType, startIndex: number): number {
  for (let i = startIndex; i < line.length; i++) {
    const cls = charClass(line.charCodeAt(i));
    if (cls === WHITESPACE) return i;
    if (wordType === WORD_REGULAR && cls === SEPARATOR) return i;
    if (wordType === WORD_SEPARATOR && cls === REGULAR) return i;
  }
  return line.length;
}

function findStartOfWord(line: string, wordType: WordType, startIndex: number): number {
  for (let i = startIndex; i >= 0; i--) {
    const cls = charClass(line.charCodeAt(i));
    if (cls === WHITESPACE) return i + 1;
    if (wordType === WORD_REGULAR && cls === SEPARATOR) return i + 1;
    if (wordType === WORD_SEPARATOR && cls === REGULAR) return i + 1;
  }
  return 0;
}

/** 光标(1 起列号 column)之前的词。 */
function findPreviousWordOnLine(line: string, column: number): FoundWord | null {
  let wordType: WordType = NONE;
  for (let i = column - 2; i >= 0; i--) {
    const cls = charClass(line.charCodeAt(i));
    if (cls === REGULAR) {
      if (wordType === WORD_SEPARATOR) return { start: i + 1, end: findEndOfWord(line, wordType, i + 1), wordType, nextCharClass: cls };
      wordType = WORD_REGULAR;
    } else if (cls === SEPARATOR) {
      if (wordType === WORD_REGULAR) return { start: i + 1, end: findEndOfWord(line, wordType, i + 1), wordType, nextCharClass: cls };
      wordType = WORD_SEPARATOR;
    } else if (wordType !== NONE) {
      return { start: i + 1, end: findEndOfWord(line, wordType, i + 1), wordType, nextCharClass: cls };
    }
  }
  if (wordType !== NONE) return { start: 0, end: findEndOfWord(line, wordType, 0), wordType, nextCharClass: WHITESPACE };
  return null;
}

/** 光标(1 起列号 column)及之后的词。 */
function findNextWordOnLine(line: string, column: number): FoundWord | null {
  let wordType: WordType = NONE;
  for (let i = column - 1; i < line.length; i++) {
    const cls = charClass(line.charCodeAt(i));
    if (cls === REGULAR) {
      if (wordType === WORD_SEPARATOR) return { start: findStartOfWord(line, wordType, i - 1), end: i, wordType, nextCharClass: cls };
      wordType = WORD_REGULAR;
    } else if (cls === SEPARATOR) {
      if (wordType === WORD_REGULAR) return { start: findStartOfWord(line, wordType, i - 1), end: i, wordType, nextCharClass: cls };
      wordType = WORD_SEPARATOR;
    } else if (wordType !== NONE) {
      return { start: findStartOfWord(line, wordType, i - 1), end: i, wordType, nextCharClass: cls };
    }
  }
  if (wordType !== NONE) {
    return { start: findStartOfWord(line, wordType, line.length - 1), end: line.length, wordType, nextCharClass: WHITESPACE };
  }
  return null;
}

/** 文档区间(偏移,to 不含)。 */
export interface WordRange {
  from: number;
  to: number;
}

/**
 * 偏移处(含首尾相接)的普通词;不在词上 → null(VSCode WordOperations.getWordAtPosition,即 editor.getConfiguredWordAtPosition:
 * ⌘D / ⇧⌘L / ⌘F 从空光标取词)。
 */
export function wordAtPosition(doc: Text, offset: number): WordRange | null {
  const line = doc.lineAt(offset);
  const col = offset - line.from;
  const prev = findPreviousWordOnLine(line.text, col + 1);
  if (prev && prev.wordType === WORD_REGULAR && prev.start <= col && col <= prev.end) {
    return { from: line.from + prev.start, to: line.from + prev.end };
  }
  const next = findNextWordOnLine(line.text, col + 1);
  if (next && next.wordType === WORD_REGULAR && next.start <= col && col <= next.end) {
    return { from: line.from + next.start, to: line.from + next.end };
  }
  return null;
}

/** 双击处选中的区间(VSCode WordOperations.word 首次进入选词:普通词 / 连续分隔符 / 两词之间的空白)。 */
export function wordSelectRange(doc: Text, offset: number): WordRange {
  const line = doc.lineAt(offset);
  const col = offset - line.from;
  const prev = findPreviousWordOnLine(line.text, col + 1);
  const next = findNextWordOnLine(line.text, col + 1);
  const touches = (w: FoundWord | null, type: WordType): w is FoundWord =>
    w !== null && w.wordType === type && w.start <= col && (type === WORD_REGULAR ? col <= w.end : col < w.end);
  const hit = [
    touches(prev, WORD_REGULAR) && prev,
    touches(prev, WORD_SEPARATOR) && prev,
    touches(next, WORD_REGULAR) && next,
    touches(next, WORD_SEPARATOR) && next,
  ].find((w): w is FoundWord => !!w);
  const start = hit ? hit.start : prev ? prev.end : 0;
  const end = hit ? hit.end : next ? next.start : line.length;
  return { from: line.from + start, to: line.from + end };
}

/**
 * 双击后拖到 offset 时的选区(VSCode WordOperations.word 的 inSelectionMode + SingleCursorState 按 selectionStart 定锚点):
 * 落在普通词内部(不含首尾)→ 头在该词词尾(向后拖)/ 词首(向前拖),否则头在 offset;落回双击的区间内 → 就是该区间。
 */
export function wordSelectDrag(doc: Text, offset: number, start: WordRange): { anchor: number; head: number } {
  const line = doc.lineAt(offset);
  const col = offset - line.from;
  const prev = findPreviousWordOnLine(line.text, col + 1);
  const next = findNextWordOnLine(line.text, col + 1);
  const inside = (w: FoundWord | null): w is FoundWord => w !== null && w.wordType === WORD_REGULAR && w.start < col && col < w.end;
  const word = inside(prev) ? prev : inside(next) ? next : null;
  const wordStart = word ? line.from + word.start : offset;
  const wordEnd = word ? line.from + word.end : offset;
  const contains = (pos: number): boolean => start.from <= pos && pos <= start.to;
  let head: number;
  if (contains(offset)) head = start.to;
  else if (offset <= start.from) head = contains(wordStart) ? start.to : wordStart;
  else head = contains(wordEnd) ? start.from : wordEnd;
  return { anchor: head > start.from ? start.from : start.to, head };
}

/**
 * 双击选词 / 双击拖动按词扩展(VSCode viewController mouseDownCount === 2 → WordSelect / WordSelectDrag):替代 CodeMirror 按
 * charCategorizer(语言包 wordChars)分组的双击。⇧ 双击把主选区扩到该处的词、⌥ 双击添加该词为新选区(同 CodeMirror 原结构)。
 */
export const doubleClickWordSelect: Extension = EditorView.mouseSelectionStyle.of((view, event) => {
  if (event.button !== 0 || event.detail !== 2) return null;
  let startPos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
  let startSel = view.state.selection;
  return {
    update(update) {
      if (update.docChanged) {
        startPos = update.changes.mapPos(startPos);
        startSel = startSel.map(update.changes);
      }
    },
    get(e, extend, multiple) {
      const { doc } = view.state;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
      if (extend) {
        const word = wordSelectRange(doc, pos);
        return startSel.replaceRange(startSel.main.extend(word.from, word.to));
      }
      const { anchor, head } = wordSelectDrag(doc, pos, wordSelectRange(doc, startPos));
      const range = EditorSelection.range(anchor, head);
      return multiple ? startSel.addRange(range) : EditorSelection.create([range]);
    },
  };
});

/** 全字匹配里算「词内」的字符(VSCode textModelSearch isValidMatch:WordCharacterClass.Regular,且不是换行)。 */
export function isRegularWordChar(code: number): boolean {
  return code !== 10 && code !== 13 && charClass(code) === REGULAR;
}

/** 文档偏移 ↔ VSCode 的 (行号, 列号)(都从 1 起)。 */
interface Pos {
  lineNumber: number;
  column: number;
}
const toPos = (doc: Text, offset: number): Pos => {
  const line = doc.lineAt(offset);
  return { lineNumber: line.number, column: offset - line.from + 1 };
};
const toOffset = (doc: Text, p: Pos): number => doc.line(p.lineNumber).from + p.column - 1;
const lineText = (doc: Text, lineNumber: number): string => doc.line(lineNumber).text;
const maxColumn = (doc: Text, lineNumber: number): number => doc.line(lineNumber).length + 1;

/** WordOperations.moveWordLeft 的 WordStart / WordStartFast。 */
export function moveWordLeft(doc: Text, offset: number, fast: boolean, hasMulticursor: boolean): number {
  let { lineNumber, column } = toPos(doc, offset);
  if (column === 1 && lineNumber > 1) {
    lineNumber -= 1;
    column = maxColumn(doc, lineNumber);
  }
  const line = lineText(doc, lineNumber);
  let prev = findPreviousWordOnLine(line, column);
  if (
    fast &&
    !hasMulticursor &&
    prev &&
    prev.wordType === WORD_SEPARATOR &&
    prev.end - prev.start === 1 &&
    prev.nextCharClass === REGULAR
  ) {
    // 跳过「只有一个分隔符、其后紧跟普通字符」的词
    prev = findPreviousWordOnLine(line, prev.start + 1);
  }
  return toOffset(doc, { lineNumber, column: prev ? prev.start + 1 : 1 });
}

/** WordOperations.moveWordRight 的 WordEnd。 */
export function moveWordEndRight(doc: Text, offset: number): number {
  let { lineNumber, column } = toPos(doc, offset);
  if (column === maxColumn(doc, lineNumber) && lineNumber < doc.lines) {
    lineNumber += 1;
    column = 1;
  }
  const line = lineText(doc, lineNumber);
  let next = findNextWordOnLine(line, column);
  if (next && next.wordType === WORD_SEPARATOR && next.end - next.start === 1 && next.nextCharClass === REGULAR) {
    // 跳过「只有一个分隔符、其后紧跟普通字符」的词
    next = findNextWordOnLine(line, next.end + 1);
  }
  return toOffset(doc, { lineNumber, column: next ? next.end + 1 : maxColumn(doc, lineNumber) });
}

/** deleteWordLeft(WordStart + 空白启发)删到的位置;null = 不删(文首)。 */
export function deleteWordLeftTarget(doc: Text, offset: number): number | null {
  const position = toPos(doc, offset);
  let { lineNumber, column } = position;
  if (lineNumber === 1 && column === 1) return null;
  const line = lineText(doc, lineNumber);
  // _deleteWordLeftWhitespace:光标前 ≥ 2 个空白 → 只删空白
  const startIndex = column - 2;
  let lastNonWhitespace = startIndex;
  while (lastNonWhitespace >= 0 && charClass(line.charCodeAt(lastNonWhitespace)) === WHITESPACE) lastNonWhitespace--;
  if (lastNonWhitespace + 1 < startIndex) return toOffset(doc, { lineNumber, column: lastNonWhitespace + 2 });

  const prev = findPreviousWordOnLine(line, column);
  if (prev) column = prev.start + 1;
  else if (column > 1) column = 1;
  else {
    lineNumber -= 1;
    column = maxColumn(doc, lineNumber);
  }
  return toOffset(doc, { lineNumber, column });
}

/** deleteWordRight(WordEnd + 空白启发)删到的位置;null = 不删(文末)。 */
export function deleteWordRightTarget(doc: Text, offset: number): number | null {
  let { lineNumber, column } = toPos(doc, offset);
  const lineCount = doc.lines;
  const max = maxColumn(doc, lineNumber);
  if (lineNumber === lineCount && column === max) return null;
  const line = lineText(doc, lineNumber);
  // _deleteWordRightWhitespace:光标后有空白 → 只删空白
  let firstNonWhitespace = column - 1;
  while (firstNonWhitespace < line.length && charClass(line.charCodeAt(firstNonWhitespace)) === WHITESPACE) firstNonWhitespace++;
  if (column - 1 < firstNonWhitespace) return toOffset(doc, { lineNumber, column: firstNonWhitespace + 1 });

  let next = findNextWordOnLine(line, column);
  if (next) column = next.end + 1;
  else if (column < max || lineNumber === lineCount) column = max;
  else {
    lineNumber += 1;
    next = findNextWordOnLine(lineText(doc, lineNumber), 1);
    column = next ? next.start + 1 : maxColumn(doc, lineNumber);
  }
  return toOffset(doc, { lineNumber, column });
}

/** 落点在原子区间(折叠占位等)内 → 挪到区间边缘(codemirror/commands skipAtomic)。 */
function skipAtomic(view: EditorView, pos: number, forward: boolean): number {
  for (const ranges of view.state.facet(EditorView.atomicRanges).map((f) => f(view))) {
    ranges.between(pos, pos, (from, to) => {
      if (from < pos && to > pos) pos = forward ? to : from;
    });
  }
  return pos;
}

/**
 * 左移落进折叠末行被藏住的缩进(括号折叠终点在 `}` 前,`}` 行的缩进也藏在占位里):VSCode 按整行隐藏,末行连缩进都可见,停在那里
 * 不展开 → 停在折叠终点(`}` 前,最近的可见位置);已在终点再左移 → 挪到折叠起点(同 README「落点在折叠占位内挪到区间边缘」;
 * 那个可见的行首 CodeMirror 显示不出来,不展开)。
 */
function stayOutOfFoldClosingIndent(state: EditorState, head: number, pos: number): number {
  foldedRanges(state).between(pos, pos, (from, to) => {
    if (!(from < pos && pos < to) || head < to) return;
    const closing = state.doc.lineAt(to);
    if (pos >= closing.from && /^[ \t]*$/.test(state.doc.sliceString(pos, to))) pos = head > to ? to : from;
  });
  return pos;
}

function moveWords(view: EditorView, forward: boolean, select: boolean): boolean {
  const { state } = view;
  const multi = state.selection.ranges.length > 1;
  const selection = EditorSelection.create(
    state.selection.ranges.map((range) => {
      const target = forward ? moveWordEndRight(state.doc, range.head) : moveWordLeft(state.doc, range.head, true, multi);
      const to = skipAtomic(view, forward ? target : stayOutOfFoldClosingIndent(state, range.head, target), forward);
      return select ? EditorSelection.range(range.anchor, to) : EditorSelection.cursor(to);
    }),
    state.selection.mainIndex,
  );
  if (selection.eq(state.selection, true)) return false;
  view.dispatch({ selection, scrollIntoView: true, userEvent: 'select' });
  return true;
}

function deleteWords(view: EditorView, forward: boolean): boolean {
  const state: EditorState = view.state;
  if (state.readOnly) return false;
  let userEvent = 'delete.selection';
  const changes = state.changeByRange((range) => {
    let { from, to } = range;
    if (range.empty) {
      const target = forward ? deleteWordRightTarget(state.doc, range.head) : deleteWordLeftTarget(state.doc, range.head);
      if (target === null || target === range.head) return { range };
      userEvent = forward ? 'delete.forward' : 'delete.backward';
      const towards = skipAtomic(view, target, forward);
      from = Math.min(from, towards);
      to = Math.max(to, towards);
    } else {
      from = skipAtomic(view, from, false);
      to = skipAtomic(view, to, true);
    }
    return from === to ? { range } : { changes: { from, to }, range: EditorSelection.cursor(from) };
  });
  if (changes.changes.empty) return false;
  view.dispatch(state.update(changes, { scrollIntoView: true, userEvent, annotations: isolateHistory.of('full') }));
  return true;
}

export const cursorWordLeft: Command = (view) => moveWords(view, false, false);
export const cursorWordLeftSelect: Command = (view) => moveWords(view, false, true);
export const cursorWordEndRight: Command = (view) => moveWords(view, true, false);
export const cursorWordEndRightSelect: Command = (view) => moveWords(view, true, true);
export const deleteWordLeft: Command = (view) => deleteWords(view, false);
export const deleteWordRight: Command = (view) => deleteWords(view, true);

/** CodeMirror 按组命令 → VSCode 按词命令。 */
const WORD_COMMANDS: ReadonlyMap<Command, Command> = new Map([
  [cursorGroupLeft, cursorWordLeft],
  [selectGroupLeft, cursorWordLeftSelect],
  [cursorGroupRight, cursorWordEndRight],
  [selectGroupRight, cursorWordEndRightSelect],
  [deleteGroupBackward, deleteWordLeft],
  [deleteGroupForward, deleteWordRight],
]);

/** 键表里 CodeMirror 的按组移动 / 选择 / 删除换成 VSCode 按词的同名键命令(纯函数;其余绑定原样)。 */
export function withVscodeWordCommands(bindings: readonly KeyBinding[]): KeyBinding[] {
  return bindings.map((b) => {
    const run = b.run && WORD_COMMANDS.get(b.run);
    const shift = b.shift && WORD_COMMANDS.get(b.shift);
    if (!run && !shift) return b;
    return { ...b, ...(run ? { run } : {}), ...(shift ? { shift } : {}) };
  });
}

/**
 * Markdown 编辑模式代码块(Crepe 自带 basicSetup)用:同一组键(mac ⌥← / ⌥→ / ⌥⇧← / ⌥⇧→ / ⌥⌫ / ⌥⌦ / ⌃⌥H,
 * 其它 Ctrl+…)换成按词命令,优先于 basicSetup 键表。
 */
export const replaceBasicSetupWordKeys: Extension = Prec.high(
  keymap.of(
    withVscodeWordCommands(
      defaultKeymap.filter((b) => (b.run && WORD_COMMANDS.has(b.run)) || (b.shift && WORD_COMMANDS.has(b.shift))),
    ),
  ),
);
