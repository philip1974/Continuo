// mac ⌃T 对调字符(VSCode editor.action.transposeLetters)。CodeMirror 的 transposeChars 在行尾把末字符与换行对调
//(`ab|⏎cd` → `a⏎b|cd`),VSCode 在行尾对调光标前两个字符(`ba|⏎cd`)。代码编辑器(codemirror-basic-setup)与 Markdown 代码块共用。
// BDD: src/__tests__/editor-text-commands/

import { EditorSelection, findClusterBreak, Prec, type Extension, type SelectionRange, type Text } from '@codemirror/state';
import { keymap, type Command } from '@codemirror/view';
import { dropOverlappingLosers } from './codemirror-clipboard';

/** VSCode MoveOperations.leftPosition:前一个字形簇的起点;行首 → 上一行行尾;文档开头不动。 */
function leftPosition(doc: Text, pos: number): number {
  const line = doc.lineAt(pos);
  if (pos > line.from) return line.from + findClusterBreak(line.text, pos - line.from, false);
  return line.number > 1 ? pos - 1 : pos;
}

/** VSCode MoveOperations.rightPosition:下一个字形簇的终点;行尾 → 下一行行首;文档末尾不动。 */
function rightPosition(doc: Text, pos: number): number {
  const line = doc.lineAt(pos);
  if (pos < line.to) return line.from + findClusterBreak(line.text, pos - line.from, true);
  return line.number < doc.lines ? pos + 1 : pos;
}

interface TransposeEdit {
  /** 所属光标在选区中的序号。 */
  readonly index: number;
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

/**
 * 对调字符(mac ⌃T):每个空光标 —— 在行尾对调光标前两个字符,否则对调光标两侧的字符(行首时左侧是换行),光标落到对调范围之后;
 * 有选区的跳过;文档开头、第 1 行只有一个字符时的行尾不动。文档末尾同行尾(`ab|` → `ba|`:此前 CodeMirror 不处理、落到系统 ⌃T 也是如此)。
 * 多光标的对调范围重叠(如 `abcd|⏎` 与 `ab|cd`)时同 VSCode 执行多光标命令(CommandExecutor._getLoserCursorMap,见
 * dropOverlappingLosers):落败光标不改、被去掉(此前 changeByRange 合并重叠改动,字符重复)。VSCode 的序号是光标创建顺序
 *(主光标为 0),CodeMirror 不记创建顺序,按位置顺序代替(靠前的胜)。
 * Ported from microsoft/vscode src/vs/editor/contrib/caretOperations/browser/transpose.ts(TransposeLettersAction),MIT License,
 * © Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
/** pos 落在代理对两半之间。 */
function splitsSurrogate(doc: Text, pos: number): boolean {
  const s = doc.sliceString(pos - 1, pos + 1);
  return s.length === 2 && /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(s);
}

export const transposeLetters: Command = (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  const { doc } = state;
  const { ranges, mainIndex } = state.selection;
  const edits: TransposeEdit[] = [];
  ranges.forEach((range, index) => {
    if (!range.empty) return;
    const pos = range.head;
    const line = doc.lineAt(pos);
    // 只在文档开头跳过(VSCode:第 1 行且 column 1,或该行只有一个码元、光标在其后);其余即使对调不改文本(第 1 行只有一个
    // 多码元字形簇)也照样推一个原样替换,参与重叠胜负
    if (line.number === 1 && (pos === 0 || (pos === 1 && line.length === 1))) return;
    const end = pos === line.to ? pos : rightPosition(doc, pos);
    const middle = leftPosition(doc, end);
    const begin = leftPosition(doc, middle);
    edits.push({ index, from: begin, to: end, insert: doc.sliceString(middle, end) + doc.sliceString(begin, middle) });
  });
  const kept = dropOverlappingLosers(edits);
  if (kept.length) {
    // 对调不改长度:各位置不移动,对调过的光标落到对调范围之后
    const ends = new Map(kept.map((e) => [e.index, e.to]));
    const changes = state.changes(kept.map(({ from, to, insert }) => ({ from, to, insert })));
    // 没对调的选区照原偏移保留;对调把代理对挪到了它的端点上 → 端点退到代理对之前(VSCode 未编辑的光标沿用原选区,经
    // TextModel.validatePosition 退出代理对中间)
    const newDoc = changes.apply(doc);
    const valid = (pos: number): number => (pos > 0 && pos < newDoc.length && splitsSurrogate(newDoc, pos) ? pos - 1 : pos);
    const losers = new Set(edits.filter((e) => !ends.has(e.index)).map((e) => e.index));
    const next: SelectionRange[] = [];
    let main = 0;
    ranges.forEach((range, i) => {
      if (losers.has(i)) return;
      if (i <= mainIndex) main = next.length;
      const end = ends.get(i);
      if (end !== undefined) next.push(EditorSelection.cursor(end));
      else if (valid(range.anchor) === range.anchor && valid(range.head) === range.head) next.push(range);
      else next.push(EditorSelection.range(valid(range.anchor), valid(range.head)));
    });
    view.dispatch(
      state.update({
        changes,
        selection: EditorSelection.create(next, main),
        scrollIntoView: true,
        userEvent: 'move.character',
      }),
    );
  }
  // 无可对调时也吃掉按键(VSCode 键绑定照常命中),不落到系统的 ⌃T
  return true;
};

/** Markdown 代码块(Crepe 自带 CodeMirror 原版键表)的 mac ⌃T 同样换成 transposeLetters(markdownCodeBlockTheme 挂上)。 */
export const replaceBasicSetupTransposeKey: Extension = Prec.high(keymap.of([{ mac: 'Ctrl-t', run: transposeLetters }]));
