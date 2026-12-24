import type { EditorView } from '@codemirror/view';

/**
 * 鼠标坐标处的文档位置;鼠标在该行文字之外(行尾右侧的空白、最后一行之下)→ null。
 * view.posAtCoords 对视口内的行总是返回最近的位置:鼠标在行尾右侧时得到行尾 —— ⌘ 悬停 / ⌘ 单击空白处会命中行末的单词 / 链接
 * (VSCode goToDefinitionAtPosition / 链接点击要求鼠标目标是 CONTENT_TEXT,行尾之后是 CONTENT_EMPTY)。
 * 没有布局(行尾坐标高度为 0,如 jsdom)时不做这层判断。
 */
export function posAtCoordsOnText(view: EditorView, x: number, y: number): number | null {
  const pos = view.posAtCoords({ x, y });
  if (pos === null) return null;
  const end = view.coordsAtPos(view.state.doc.lineAt(pos).to, -1);
  if (end === null || end.bottom <= end.top) return pos;
  if (y > end.bottom || (y >= end.top && x > end.right)) return null;
  return pos;
}
