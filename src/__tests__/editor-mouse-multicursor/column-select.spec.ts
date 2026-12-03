// @vitest-environment jsdom
// BDD: editor-mouse-multicursor —— ⇧⌥ 拖动列选择照 VSCode ColumnSelection.columnSelect:列宽 > 0 跳过短行(全短则各行行尾)、
// 锚点在按下列 / 头在鼠标列、主光标为起始行。见同目录 README。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState, type EditorSelection } from '@codemirror/state';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';

const CHAR_W = 10;
const LINE_H = 20;
const views: EditorView[] = [];
beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
});
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

/** jsdom 无布局:坐标按「第 y/LINE_H+1 行、第 x/CHAR_W 列(超出行尾落行尾)」换算。 */
function mount(doc: string): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({ state: EditorState.create({ doc, extensions: codeEditorBasicSetup }), parent });
  views.push(view);
  view.posAtCoords = ((c: { x: number; y: number }) => {
    const line = view.state.doc.line(Math.floor(c.y / LINE_H) + 1);
    return line.from + Math.min(Math.round(c.x / CHAR_W), line.length);
  }) as EditorView['posAtCoords'];
  view.coordsAtPos = (() => ({ left: 0, right: 0, top: 0, bottom: 0 })) as EditorView['coordsAtPos'];
  Object.defineProperty(view, 'defaultCharacterWidth', { get: () => CHAR_W });
  return view;
}

const at = (line: number, col: number): MouseEvent =>
  new MouseEvent('mousedown', { button: 0, altKey: true, shiftKey: true, clientX: col * CHAR_W, clientY: (line - 1) * LINE_H + 1 });

/** ⇧⌥ 从 from 拖到 to 时的选区(经已装的 mouseSelectionStyle)。 */
function drag(view: EditorView, from: [number, number], to: [number, number]): EditorSelection {
  const style = view.state.facet(EditorView.mouseSelectionStyle).map((s) => s(view, at(...from))).find((s) => s);
  expect(style).toBeTruthy();
  return style!.get(at(...to), false, false);
}

const pairs = (sel: EditorSelection) => sel.ranges.map((r) => [r.anchor, r.head]);

describe('⇧⌥ 拖动列选择(VSCode columnSelect)', () => {
  // 行 1 'abcdef' 0–6,行 2 'ab' 7–9,行 3 'abcdef' 10–16
  const DOC = 'abcdef\nab\nabcdef\n';

  it('从左上往右下拖:跳过两列都超出行尾的短行,主光标在起始行', () => {
    const sel = drag(mount(DOC), [1, 4], [3, 6]);
    expect(pairs(sel)).toEqual([[4, 6], [14, 16]]);
    expect(sel.mainIndex).toBe(0);
  });

  it('从右下往左上拖:锚点在按下列、头在鼠标列,短行跳过,主光标在起始(下方)行', () => {
    const sel = drag(mount(DOC), [3, 6], [1, 4]);
    expect(pairs(sel)).toEqual([[6, 4], [16, 14]]);
    expect([sel.main.anchor, sel.main.head]).toEqual([16, 14]);
  });

  it('所有行都短于两列 → 各行行尾一个光标', () => {
    const sel = drag(mount('ab\nab\n'), [1, 4], [2, 6]);
    expect(pairs(sel)).toEqual([[2, 2], [5, 5]]);
  });

  it('竖直拖(列宽 0)不跳过:短行光标落行尾', () => {
    const sel = drag(mount(DOC), [1, 4], [3, 4]);
    expect(pairs(sel)).toEqual([[4, 4], [9, 9], [14, 14]]);
  });
});
