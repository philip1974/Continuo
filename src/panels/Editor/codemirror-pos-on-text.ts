import type { EditorView } from '@codemirror/view';

/**
 * 鼠标坐标处的文档位置;鼠标在该行文字之外(行尾右侧的空白、最后一行之下)→ null。
 * view.posAtCoords 对视口内的行总是返回最近的位置:鼠标在行尾右侧时得到行尾 —— ⌘ 悬停 / ⌘ 单击空白处会命中行末的单词 / 链接
 * (VSCode goToDefinitionAtPosition / 链接点击要求鼠标目标是 CONTENT_TEXT,行尾之后是 CONTENT_EMPTY)。
 * 没有布局(行尾坐标高度为 0,如 jsdom)时不做行尾右侧的判断。宁可漏拦(软换行时前面视觉行的行尾右侧)不误拦。
 */
const RTL_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

export function posAtCoordsOnText(view: EditorView, x: number, y: number): number | null {
  const pos = view.posAtCoords({ x, y });
  if (pos === null) return null;
  const line = view.state.doc.lineAt(pos);
  // 最后一行之下:按行块的下沿(行尾坐标是字形的矩形,比行框矮 —— 用它判断会把每行底部几像素也拦掉)
  if (y > view.documentTop + view.lineBlockAt(pos).bottom) return null;
  // 含从右到左文字的行:逻辑行尾不在视觉右端,不做行尾右侧的判断
  if (RTL_RE.test(line.text)) return pos;
  const end = view.coordsAtPos(line.to, -1);
  if (end === null || end.bottom <= end.top) return pos;
  // 行尾右侧:鼠标在行尾所在的视觉行(软换行时是最后一个)且在行尾之右
  if (y >= end.top && x > end.right) return null;
  return pos;
}
