// @vitest-environment jsdom
// ↓ / ↑ / PageDown / PageUp 有选区、不扩选时从选区终点 / 起点照常移动(VSCode MoveOperations.moveDown / moveUp),不是只收成光标
//(CodeMirror cursorByLine / cursorByPage)。Shift 扩选、←/→ 收起不移动照旧。jsdom 无布局:按行移动用桩(一行 = 同列下一行,
// 一页 = 5 行)。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});

const DOC = Array.from({ length: 30 }, (_, i) => `line ${String(i + 1).padStart(2, '0')} text`).join('\n');

/** 桩收到的移动起点(用来核对折叠到端点时的侧向 assoc) */
const starts: SelectionRange[] = [];

function mount(selection: EditorSelection): EditorView {
  const view = new EditorView({ state: EditorState.create({ doc: DOC, selection, extensions: codeEditorBasicSetup }), parent: document.body });
  views.push(view);
  starts.length = 0;
  // 桩:不带 distance = 一行,带 distance(翻页)= 5 行;列取 goal column 或当前列
  view.moveVertically = (start: SelectionRange, forward: boolean, distance?: number): SelectionRange => {
    starts.push(start);
    const { doc } = view.state;
    const line = doc.lineAt(start.head);
    const col = start.goalColumn ?? start.head - line.from;
    const n = Math.min(doc.lines, Math.max(1, line.number + (forward ? 1 : -1) * (distance === undefined ? 1 : 5)));
    const target = doc.line(n);
    return EditorSelection.cursor(Math.min(target.from + col, target.to), 0, undefined, col);
  };
  return view;
}

const pos = (view: EditorView, line: number, col: number): number => view.state.doc.line(line).from + col;
const at = (view: EditorView, r: SelectionRange): [number, number, number] => {
  const l = view.state.doc.lineAt(r.head);
  return [l.number, r.head - l.from, r.anchor];
};

function press(view: EditorView, key: string, shiftKey = false): void {
  view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, shiftKey }));
}

describe('有选区时 ↓ / ↑ / PageDown / PageUp 照常移动', () => {
  it('第 10 行选中 8 个字符按 ↓ → 光标落到第 11 行(选区终点的列),不是留在第 10 行', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({ selection: EditorSelection.single(pos(view, 10, 0), pos(view, 10, 8)) });
    press(view, 'ArrowDown');
    const [line, col] = at(view, view.state.selection.main);
    expect(view.state.selection.main.empty).toBe(true);
    expect([line, col]).toEqual([11, 8]);
  });

  it('反向选区按 ↓ 同样以终点(选区末尾)为基准;按 ↑ 以起点为基准', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({ selection: EditorSelection.single(pos(view, 12, 9), pos(view, 10, 3)) });
    press(view, 'ArrowDown');
    expect(at(view, view.state.selection.main).slice(0, 2)).toEqual([13, 9]);
    view.dispatch({ selection: EditorSelection.single(pos(view, 10, 3), pos(view, 12, 9)) });
    press(view, 'ArrowUp');
    expect(at(view, view.state.selection.main).slice(0, 2)).toEqual([9, 3]);
  });

  it('PageDown / PageUp 有选区时一次就翻页(从终点 / 起点移一页)', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({ selection: EditorSelection.single(pos(view, 5, 0), pos(view, 5, 4)) });
    press(view, 'PageDown');
    expect(at(view, view.state.selection.main).slice(0, 2)).toEqual([10, 4]);
    view.dispatch({ selection: EditorSelection.single(pos(view, 20, 2), pos(view, 21, 6)) });
    press(view, 'PageUp');
    expect(at(view, view.state.selection.main).slice(0, 2)).toEqual([15, 2]);
  });

  it('多光标逐个处理:空光标照常下移,选区从终点下移', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(pos(view, 2, 1)), EditorSelection.range(pos(view, 6, 0), pos(view, 6, 5))], 1),
    });
    press(view, 'ArrowDown');
    const ranges = view.state.selection.ranges.map((r) => at(view, r).slice(0, 2));
    expect(ranges).toEqual([
      [3, 1],
      [7, 5],
    ]);
    expect(view.state.selection.mainIndex).toBe(1);
  });

  it('⇧↓ 扩选出的选区再按 ↓:沿用其 goal column', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({ selection: EditorSelection.create([EditorSelection.range(pos(view, 3, 2), pos(view, 4, 2), 12)]) });
    press(view, 'ArrowDown');
    expect(at(view, view.state.selection.main).slice(0, 2)).toEqual([5, 12]);
  });

  it('Shift 版本照旧扩选(锚点不动);←/→ 有选区只收起不移动', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    const anchor = pos(view, 10, 0);
    view.dispatch({ selection: EditorSelection.single(anchor, pos(view, 10, 8)) });
    press(view, 'ArrowDown', true);
    expect(view.state.selection.main.anchor).toBe(anchor);
    expect(at(view, view.state.selection.main).slice(0, 2)).toEqual([11, 8]);
    press(view, 'PageDown', true);
    expect(view.state.selection.main.anchor).toBe(anchor);
    expect(at(view, view.state.selection.main).slice(0, 2)).toEqual([16, 8]);

    view.dispatch({ selection: EditorSelection.single(pos(view, 10, 2), pos(view, 10, 6)) });
    press(view, 'ArrowRight');
    expect(view.state.selection.main.head).toBe(pos(view, 10, 6));
    expect(view.state.selection.main.empty).toBe(true);
  });

  it('无选区时 ↓ 行为不变', () => {
    const view = mount(EditorSelection.create([EditorSelection.cursor(0)]));
    view.dispatch({ selection: EditorSelection.single(pos(view, 4, 3)) });
    press(view, 'ArrowDown');
    expect(at(view, view.state.selection.main).slice(0, 2)).toEqual([5, 3]);
  });
});

// 自动换行下选区端点正好在折行点时,同一文档位置可以是上一视觉行行尾(assoc -1)或下一视觉行行首(assoc 1)。收到端点时保留它属于
// 哪一视觉行(VSCode 在视图坐标里从选区终点 / 起点各移一个视图行):端点是 head 用 head 的 assoc;端点是 anchor 时按端点推断 ——
// 终点属于上一视觉行行尾(-1),起点属于下一视觉行行首(1)。jsdom 无视觉行,这里核对交给 moveVertically 的起点。
describe('折行点上的选区端点保留所在视觉行', () => {
  it('⇧End 选到视觉行尾(head assoc -1)按 ↓:从该视觉行行尾起移(assoc -1),不当成下一视觉行行首', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({ selection: EditorSelection.create([EditorSelection.range(pos(view, 3, 2), pos(view, 3, 9), undefined, undefined, -1)]) });
    press(view, 'ArrowDown');
    expect(starts.map((s) => [s.head, s.assoc, s.empty])).toEqual([[pos(view, 3, 9), -1, true]]);
  });

  it('⇧↓ 落到下一视觉行行首(head assoc 1)按 ↓:从那一视觉行起移(assoc 1)', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({ selection: EditorSelection.create([EditorSelection.range(pos(view, 3, 2), pos(view, 3, 9), undefined, undefined, 1)]) });
    press(view, 'ArrowDown');
    expect(starts.map((s) => [s.head, s.assoc])).toEqual([[pos(view, 3, 9), 1]]);
  });

  it('拖选整条视觉行:↓ 从终点按上一视觉行行尾(-1)、↑ 从起点(anchor)按下一视觉行行首(1)', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({ selection: EditorSelection.single(pos(view, 3, 2), pos(view, 3, 9)) });
    press(view, 'ArrowDown');
    view.dispatch({ selection: EditorSelection.single(pos(view, 3, 2), pos(view, 3, 9)) });
    press(view, 'ArrowUp');
    expect(starts.map((s) => [s.head, s.assoc])).toEqual([
      [pos(view, 3, 9), -1],
      [pos(view, 3, 2), 1],
    ]);
  });

  it('反向选区:↑ 从起点(head)按下一视觉行行首(1),↓ 从终点(anchor)按上一视觉行行尾(-1)', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({ selection: EditorSelection.single(pos(view, 3, 9), pos(view, 3, 2)) });
    press(view, 'ArrowUp');
    view.dispatch({ selection: EditorSelection.single(pos(view, 3, 9), pos(view, 3, 2)) });
    press(view, 'ArrowDown');
    expect(starts.map((s) => [s.head, s.assoc])).toEqual([
      [pos(view, 3, 2), 1],
      [pos(view, 3, 9), -1],
    ]);
  });

  it('PageDown / PageUp 同样保留端点所在视觉行', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({ selection: EditorSelection.create([EditorSelection.range(pos(view, 3, 2), pos(view, 3, 9), undefined, undefined, -1)]) });
    press(view, 'PageDown');
    view.dispatch({ selection: EditorSelection.single(pos(view, 8, 2), pos(view, 8, 9)) });
    press(view, 'PageUp');
    expect(starts.map((s) => [s.head, s.assoc])).toEqual([
      [pos(view, 3, 9), -1],
      [pos(view, 8, 2), 1],
    ]);
  });

  it('鼠标拖选出的选区(CodeMirror 把 assoc 误存成 goal column -1 / 0 / 1)按 ↓ / ↑:不沿用这个 goal,按端点重算', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({ selection: EditorSelection.create([EditorSelection.range(pos(view, 10, 0), pos(view, 10, 8), -1)]) });
    press(view, 'ArrowDown');
    expect(at(view, view.state.selection.main).slice(0, 2)).toEqual([11, 8]);
    view.dispatch({ selection: EditorSelection.create([EditorSelection.range(pos(view, 10, 8), pos(view, 10, 3), 1)]) });
    press(view, 'ArrowUp');
    expect(at(view, view.state.selection.main).slice(0, 2)).toEqual([9, 3]);
    expect(starts.map((s) => s.goalColumn)).toEqual([undefined, undefined]);
  });

  it('空光标原样交给 moveVertically(assoc 不改)', () => {
    const view = mount(EditorSelection.create([EditorSelection.range(0, 0)]));
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(pos(view, 3, 9), -1)]) });
    press(view, 'ArrowDown');
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(pos(view, 4, 9))]) });
    press(view, 'ArrowDown');
    expect(starts.map((s) => [s.head, s.assoc])).toEqual([
      [pos(view, 3, 9), -1],
      [pos(view, 4, 9), 0],
    ]);
  });
});
