// 可见列(VSCode CursorColumns):tab 展开到下一个 tab stop,全角字符 / 表情占 2 列,按字形簇走。纯函数,不依赖编辑器视图
//(加光标、列选择与 Quick Open 转到行共用)。
// Ported from microsoft/vscode src/vs/editor/common/core/cursorColumns.ts,MIT License,© Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。

import { findClusterBreak } from '@codemirror/state';

/**
 * VSCode strings.isFullWidthCharacter(Tab 展开时按 2 列计;加光标的可见列同样按 2 列计):CJK 各区段 2E80–D7AF、兼容表意文字
 * F900–FAFF、全角 ASCII FF01–FF5E、全角符号 FFE0–FFE6(¢ £ ¬ ￣ ¦ ¥ ₩)。
 */
export function isFullWidth(code: number): boolean {
  return (
    (code >= 0x2e80 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff01 && code <= 0xff5e) ||
    (code >= 0xffe0 && code <= 0xffe6)
  );
}

/** 可见列的下一列(VSCode CursorColumns._nextVisibleColumn:tab 到下一个 tab stop,全角字符 / 表情占 2 列)。 */
function nextVisibleColumn(codePoint: number, col: number, tabSize: number): number {
  if (codePoint === 9) return col + tabSize - (col % tabSize);
  return isFullWidth(codePoint) || isEmojiImprecise(codePoint) ? col + 2 : col + 1;
}

/** VSCode strings.isEmojiImprecise。 */
function isEmojiImprecise(x: number): boolean {
  return (
    (x >= 0x1f1e6 && x <= 0x1f1ff) || x === 8986 || x === 8987 || x === 9200 || x === 9203 || (x >= 9728 && x <= 10175) ||
    x === 11088 || x === 11093 || (x >= 127744 && x <= 128591) || (x >= 128640 && x <= 128764) ||
    (x >= 128992 && x <= 129008) || (x >= 129280 && x <= 129535) || (x >= 129648 && x <= 129782)
  );
}

/** 行内偏移 index 处的可见列(VSCode CursorColumns.visibleColumnFromColumn,按字形簇走)。 */
export function visibleColumnAt(text: string, index: number, tabSize: number): number {
  let col = 0;
  for (let i = 0; i < index; i = findClusterBreak(text, i)) col = nextVisibleColumn(text.codePointAt(i)!, col, tabSize);
  return col;
}

/** 可见列 col 对应的行内偏移(VSCode CursorColumns.columnFromVisibleColumn:落在字形簇中间取较近的一侧)。 */
export function indexAtVisibleColumn(text: string, col: number, tabSize: number): number {
  if (col <= 0) return 0;
  let before = 0;
  for (let i = 0; i < text.length; ) {
    const next = findClusterBreak(text, i);
    const after = nextVisibleColumn(text.codePointAt(i)!, before, tabSize);
    if (after >= col) return after - col < col - before ? next : i;
    before = after;
    i = next;
  }
  return text.length;
}
