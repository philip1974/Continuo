// @vitest-environment jsdom
// BDD: editor-mouse-multicursor —— ⇧⌥ 拖动列选择照 VSCode ColumnSelection.columnSelect:列宽 > 0 跳过短行(全短则各行行尾)、
// 起点是已有主光标的锚点(不是按下处)、各行锚点在起点列 / 头在鼠标列、主光标为起点行。见同目录 README。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState, type EditorSelection } from '@codemirror/state';
import { foldEffect, foldedRanges } from '@codemirror/language';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { handleLineNumberMouseDown } from '@/panels/Editor/codemirror-line-number-select';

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

/** 在 press 处按下 ⇧⌥ 拖到 to 时的选区(经已装的 mouseSelectionStyle)。 */
function columnSelect(view: EditorView, press: [number, number], to: [number, number]): EditorSelection {
  const style = view.state.facet(EditorView.mouseSelectionStyle).map((s) => s(view, at(...press))).find((s) => s);
  expect(style).toBeTruthy();
  return style!.get(at(...to), false, false);
}

/** 光标先放在 from(普通单击),再 ⇧⌥ 从 from 拖到 to。 */
function drag(view: EditorView, from: [number, number], to: [number, number]): EditorSelection {
  const e = at(...from);
  view.dispatch({ selection: { anchor: view.posAtCoords({ x: e.clientX, y: e.clientY }, false) } });
  return columnSelect(view, from, to);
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

  it('从右下往左上拖:锚点在起点列、头在鼠标列,短行跳过,主光标在起始(下方)行', () => {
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

describe('⇧⌥ 单击 / 拖动的起点是已有光标(VSCode ColumnSelect doColumnSelect=true → getCursorColumnSelectData)', () => {
  // 行 1–5 各 'abcdefgh':行 n 起点 9(n-1)
  const DOC5 = 'abcdefgh\nabcdefgh\nabcdefgh\nabcdefgh\nabcdefgh\n';

  it('第 2 行第 2 列有光标,⇧⌥ 单击第 5 行第 5 列 → 行 2–5 列 2→5,主光标在第 2 行', () => {
    const view = mount(DOC5);
    view.dispatch({ selection: { anchor: 9 + 2 } });
    const sel = columnSelect(view, [5, 5], [5, 5]);
    expect(pairs(sel)).toEqual([[11, 14], [20, 23], [29, 32], [38, 41]]);
    expect([sel.main.anchor, sel.main.head]).toEqual([11, 14]);
  });

  it('⇧⌥ 拖动同样从已有光标起算,按下处不是锚点', () => {
    const view = mount(DOC5);
    view.dispatch({ selection: { anchor: 9 + 2 } });
    const sel = columnSelect(view, [4, 7], [3, 5]);
    expect(pairs(sel)).toEqual([[11, 14], [20, 23]]);
  });

  it('有选区时起点是锚点(selectionStart);连续 ⇧⌥ 单击仍以首次列选的起点为锚', () => {
    const view = mount(DOC5);
    view.dispatch({ selection: { anchor: 9 + 6, head: 9 + 1 } }); // 第 2 行 6 → 1(反向选)
    let sel = columnSelect(view, [3, 3], [3, 3]);
    expect(pairs(sel)).toEqual([[15, 12], [24, 21]]);
    view.dispatch({ selection: sel, userEvent: 'select.pointer' });
    sel = columnSelect(view, [4, 2], [4, 2]);
    expect(pairs(sel)).toEqual([[15, 11], [24, 20], [33, 29]]);
    expect([sel.main.anchor, sel.main.head]).toEqual([15, 11]);
  });

  it('行号选行后(行模式,selectionStart 是进入行整行)→ 起点取进入行行首,不是锚点', () => {
    const view = mount(DOC5);
    const press = (line: number, shiftKey = false) => {
      handleLineNumberMouseDown(view, view.lineBlockAt(view.state.doc.line(line).from),
        new MouseEvent('mousedown', { button: 0, shiftKey }));
      document.dispatchEvent(new MouseEvent('mouseup'));
    };
    press(3);
    press(2, true); // 第 3 行起按行扩展到第 2 行:锚点在第 4 行行首
    expect([view.state.selection.main.anchor, view.state.selection.main.head]).toEqual([27, 9]);
    const sel = columnSelect(view, [5, 3], [5, 3]);
    expect(pairs(sel)).toEqual([[18, 21], [27, 30], [36, 39]]);
    expect([sel.main.anchor, sel.main.head]).toEqual([18, 21]);
  });
});

describe('列选择的可见列(VSCode CursorColumns:全角 / 表情 2 列,tab 中间取较近一侧)', () => {
  it('中文行按每字 2 列:可见列 7–9 选中第 4 个字(不再整行跳过)', () => {
    // 行 1 'abcdefghij' 0–10,行 2 '中文中文中文' 11–17,行 3 'abcdefghij' 18–28
    const sel = drag(mount('abcdefghij\n中文中文中文\nabcdefghij\n'), [1, 7], [3, 9]);
    expect(pairs(sel)).toEqual([[7, 9], [14, 15], [25, 27]]);
  });

  it('表情行按每个表情 2 列', () => {
    // 行 2 '😀😀😀😀' 每个表情 2 个 UTF-16 码元、2 列:可见列 2–6 → 第 2、3 个表情
    const sel = drag(mount('abcdefgh\n😀😀😀😀\nabcdefgh\n'), [1, 2], [3, 6]);
    expect(pairs(sel)).toEqual([[2, 6], [11, 15], [20, 24]]);
  });

  it('tab 缩进行:可见列落在 tab 中间取较近一侧,tab 行不被跳过', () => {
    // tabSize 4:行 2 '\tabcd' 的 tab 占 0–4 列;可见列 1–3 → 起点取 tab 前、终点取 tab 后
    const sel = drag(mount('    abcd\n\tabcd\n    abcd\n'), [1, 1], [3, 3]);
    expect(pairs(sel)).toEqual([[1, 3], [9, 10], [16, 18]]);
  });
});

describe('列选择跳过折叠隐藏的行(VSCode 按视图行做列选择)', () => {
  it('拖过已折叠区域:隐藏行不加选区,折叠保持不动', () => {
    // 行 1 'f() {' 0–5、行 2–3 折叠('  aaaa' 6–12、'  bbbb' 13–19)、行 4 '}' 20–21、行 5 'cccccc' 22–28
    const view = mount('f() {\n  aaaa\n  bbbb\n}\ncccccc\n');
    view.dispatch({ effects: foldEffect.of({ from: 5, to: 19 }) });
    const sel = drag(view, [1, 1], [5, 3]);
    expect(pairs(sel)).toEqual([[1, 3], [21, 21], [23, 25]]);
    view.dispatch({ selection: sel });
    expect(foldedRanges(view.state).size).toBe(1);
  });
});
