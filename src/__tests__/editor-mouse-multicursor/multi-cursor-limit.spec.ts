// @vitest-environment jsdom
// BDD: editor-mouse-multicursor —— 多光标数量上限(VSCode cursor.ts setStates 的 multiCursorLimit:超出截断并提示「光标数量已
// 限制为 N」)。CodeMirror 多光标输入走 changeByRange(O(n²)),几千个光标输入一个字符冻结数秒 → 所有入口(⇧⌥ 列选择、
// ⌥⌘↑ / ↓、⌥ 单击、程序化设置选区)在选区层统一截断到 1000 个,同一手势只提示一次。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const notifyMock = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), success: vi.fn() }));
vi.mock('@/notifications/notify', () => ({ notify: notifyMock }));

import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { basicSetup } from 'codemirror';
import { codeEditorBasicSetup, withCodeBlockBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { insertCursorBelow } from '@/panels/Editor/codemirror-text-commands';
import { MULTI_CURSOR_LIMIT } from '@/panels/Editor/codemirror-multi-cursor-limit';

const CHAR_W = 10;
const LINE_H = 20;
const views: EditorView[] = [];
beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  notifyMock.warn.mockClear();
});
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mount(doc: string, extensions: Extension = codeEditorBasicSetup): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({ state: EditorState.create({ doc, extensions }), parent });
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

/** ⇧⌥ 从 from 按下、依次拖到 moves 的各点(同 CodeMirror MouseSelection:每次移动派发 select.pointer 事务)。 */
function columnDrag(view: EditorView, from: [number, number], ...moves: [number, number][]): void {
  const e = at(...from);
  view.dispatch({ selection: { anchor: view.posAtCoords({ x: e.clientX, y: e.clientY }, false) } });
  const style = view.state.facet(EditorView.mouseSelectionStyle).map((s) => s(view, e)).find((s) => s)!;
  for (const to of moves) view.dispatch({ selection: style.get(at(...to), false, false), userEvent: 'select.pointer' });
}

const lineOf = (view: EditorView, pos: number) => view.state.doc.lineAt(pos).number;
const DOC = (n: number) => 'abcdef\n'.repeat(n);
const cursorsOnLines = (view: EditorView, from: number, to: number) =>
  EditorSelection.create(Array.from({ length: to - from + 1 }, (_, i) => EditorSelection.cursor(view.state.doc.line(from + i).from)));

describe('多光标数量上限(VSCode multiCursorLimit;本项目 1000)', () => {
  it('上限与查找 / ⇧⌘L 的选中全部相同:1000', () => {
    expect(MULTI_CURSOR_LIMIT).toBe(1000);
  });

  it('⇧⌥ 从第 1 行往下拖到第 5001 行:只留起始行起的 1000 行,主光标仍是起始行;拖动中多次移动只提示一次', () => {
    const view = mount(DOC(5001));
    columnDrag(view, [1, 1], [3000, 3], [5001, 3], [5001, 4]);
    const { ranges, main } = view.state.selection;
    expect(ranges).toHaveLength(1000);
    expect(lineOf(view, ranges[0]!.head)).toBe(1);
    expect(lineOf(view, ranges[999]!.head)).toBe(1000);
    expect(lineOf(view, main.head)).toBe(1);
    expect([main.anchor, main.head]).toEqual([1, 4]);
    expect(notifyMock.warn).toHaveBeenCalledTimes(1);
    expect(String(notifyMock.warn.mock.calls[0]![0])).toContain('1000');
  });

  it('⇧⌥ 从最后一行往上拖:留起始行及其上方相邻的 1000 行(VSCode 保留主光标起的前 N 个)', () => {
    const view = mount(DOC(3000));
    columnDrag(view, [3000, 2], [1, 2]);
    const { ranges, main } = view.state.selection;
    expect(ranges).toHaveLength(1000);
    expect(lineOf(view, ranges[0]!.head)).toBe(2001);
    expect(lineOf(view, main.head)).toBe(3000);
  });

  it('恰好 1000 个不截断、不提示', () => {
    const view = mount(DOC(1000));
    columnDrag(view, [1, 1], [1000, 1]);
    expect(view.state.selection.ranges).toHaveLength(1000);
    expect(notifyMock.warn).not.toHaveBeenCalled();
  });

  it('⌥⌘↓ 在 1000 个光标时不再增加:原有光标保留、新加的丢弃(VSCode 新光标排在后面被截掉),只提示一次', () => {
    const view = mount(DOC(1200));
    view.dispatch({ selection: cursorsOnLines(view, 1, 1000) });
    expect(notifyMock.warn).not.toHaveBeenCalled();
    expect(insertCursorBelow(view)).toBe(true);
    insertCursorBelow(view);
    const { ranges, main } = view.state.selection;
    expect(ranges).toHaveLength(1000);
    expect(lineOf(view, ranges[999]!.head)).toBe(1000);
    expect(lineOf(view, main.head)).toBe(1);
    expect(notifyMock.warn).toHaveBeenCalledTimes(1);
  });

  it('⌥⌘↓ 从 700 个光标加到超出:保留原有 700 个 + 离主光标近的新光标,共 1000 个', () => {
    const view = mount(DOC(1600));
    const sel = EditorSelection.create(
      Array.from({ length: 700 }, (_, i) => EditorSelection.cursor(view.state.doc.line(1 + i * 2).from)),
      0,
    );
    view.dispatch({ selection: sel });
    insertCursorBelow(view);
    const { ranges, main } = view.state.selection;
    expect(ranges).toHaveLength(1000);
    expect(lineOf(view, main.head)).toBe(1);
    const lines = new Set(ranges.map((r) => lineOf(view, r.head)));
    for (let i = 0; i < 700; i++) expect(lines.has(1 + i * 2)).toBe(true);
    // 新光标在偶数行,按文档顺序离主光标(第 1 行)近的先留
    expect(lines.has(600)).toBe(true);
    expect(lines.has(602)).toBe(false);
  });

  it('⌥ 单击在 1000 个光标时加的光标被截掉,其余不变并提示', () => {
    const view = mount(DOC(1200));
    view.dispatch({ selection: cursorsOnLines(view, 1, 1000) });
    const before = view.state.selection;
    view.dispatch({
      selection: before.addRange(EditorSelection.cursor(view.state.doc.line(1100).from), false),
      userEvent: 'select.pointer',
    });
    expect(view.state.selection.eq(before)).toBe(true);
    expect(notifyMock.warn).toHaveBeenCalledTimes(1);
  });

  it('真实 ⌥ 单击(addRange 新选区为主 + keepPrimaryOnPointerAdd)在 1000 个光标时:主光标仍是原光标,新光标被截掉', () => {
    const view = mount(DOC(1300));
    view.dispatch({ selection: EditorSelection.cursor(0) });
    columnDrag(view, [1, 0], [1000, 0]);
    expect(view.state.selection.ranges).toHaveLength(1000);
    // jsdom 无布局:按下打在另一个编辑器上只为记下「这次指针选择按着 ⌥」(同 multicursor-modifier.spec),
    // view 的选区由 CodeMirror 鼠标添加选区的同款事务模拟(startSel.addRange,默认新选区为主)
    const other = mount(DOC(1));
    const pressOther = (altKey: boolean) =>
      other.contentDOM.dispatchEvent(new MouseEvent('mousedown', { button: 0, altKey, bubbles: true }));
    pressOther(true);
    view.dispatch({
      selection: view.state.selection.addRange(EditorSelection.cursor(view.state.doc.line(1100).from)),
      userEvent: 'select.pointer',
    });
    pressOther(false);
    const { ranges, main } = view.state.selection;
    expect(ranges).toHaveLength(1000);
    expect(lineOf(view, main.head)).toBe(1);
    expect(lineOf(view, ranges[0]!.head)).toBe(1);
    expect(lineOf(view, ranges[999]!.head)).toBe(1000);
    expect(notifyMock.warn).toHaveBeenCalledTimes(1);
  });

  it('整体替换选区(⇧⌥ 列选择覆盖原有 1000 个选区)按主选区起连续保留,不因事务前已有而留下断档', () => {
    const view = mount(DOC(2000));
    const line = (n: number) => view.state.doc.line(n).from;
    view.dispatch({
      selection: EditorSelection.create(
        [...Array.from({ length: 999 }, (_, i) => EditorSelection.range(line(i + 1), line(i + 1) + 3)), EditorSelection.cursor(line(2000))],
        999,
      ),
    });
    const style = view.state.facet(EditorView.mouseSelectionStyle).map((s) => s(view, at(2000, 0))).find((s) => s)!;
    view.dispatch({ selection: style.get(at(1, 3), false, false), userEvent: 'select.pointer' });
    const { ranges, main } = view.state.selection;
    expect(ranges).toHaveLength(1000);
    expect(lineOf(view, ranges[0]!.head)).toBe(1001);
    expect(lineOf(view, ranges[999]!.head)).toBe(2000);
    expect(lineOf(view, main.head)).toBe(2000);
  });

  it('程序化设置几千个选区也截断;两次超限之间有未超限的选区变化 → 再次提示', () => {
    const view = mount(DOC(3000));
    view.dispatch({ selection: cursorsOnLines(view, 1, 3000) });
    expect(view.state.selection.ranges).toHaveLength(1000);
    expect(notifyMock.warn).toHaveBeenCalledTimes(1);
    view.dispatch({ selection: { anchor: 0 } });
    view.dispatch({ selection: cursorsOnLines(view, 1, 3000) });
    expect(view.state.selection.ranges).toHaveLength(1000);
    expect(notifyMock.warn).toHaveBeenCalledTimes(2);
  });

  it('截断后输入一个字符只改 1000 处', () => {
    const view = mount(DOC(2000));
    view.dispatch({ selection: cursorsOnLines(view, 1, 2000) });
    view.dispatch(view.state.replaceSelection('Z'));
    expect(view.state.doc.toString().split('Z').length - 1).toBe(1000);
  });

  it('Markdown 代码块的 basicSetup(withCodeBlockBasicSetup)同样截断', () => {
    const view = mount(DOC(1500), withCodeBlockBasicSetup([basicSetup]));
    view.dispatch({ selection: cursorsOnLines(view, 1, 1500) });
    expect(view.state.selection.ranges).toHaveLength(1000);
  });
});
