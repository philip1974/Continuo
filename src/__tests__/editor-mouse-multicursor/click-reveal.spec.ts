// @vitest-environment jsdom
// BDD: editor-mouse-multicursor —— 单击 / ⇧ 单击 / 双击按下后选区变了 → 主光标最小滚动露出(VSCode MoveTo revealAllCursors Minimal);
// ⌥ 单击加光标不滚(VSCode CreateCursor);选区没变(点在光标原处 / 按下开始拖放)不滚。见同目录 README。
// jsdom 无布局:CodeMirror 自己按下时算的位置不可靠,按下后的选区由同步派发的 select.pointer 事务模拟(CodeMirror 在同一个 mousedown
// 里派发),记下之后派发的 scrollIntoView 目标。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, StateEffect } from '@codemirror/state';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';

const views: EditorView[] = [];
beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mount(): { view: EditorView; reveals: { head: number; y: string }[] } {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({ state: EditorState.create({ doc: 'abc\ndef\nghi\n', extensions: codeEditorBasicSetup }), parent });
  views.push(view);
  const reveals: { head: number; y: string }[] = [];
  view.dispatch({
    effects: StateEffect.appendConfig.of(
      EditorView.updateListener.of((u) => {
        for (const tr of u.transactions)
          for (const e of tr.effects) {
            const v = e.value as { range?: { head: number }; y?: string } | null;
            if (v && typeof v === 'object' && v.range && typeof v.y === 'string') reveals.push({ head: v.range.head, y: v.y });
          }
      }),
    ),
  });
  return { view, reveals };
}

/** 按下后同步派发指针选区(null = 选区不变),等微任务。 */
async function click(view: EditorView, init: MouseEventInit, selection: EditorSelection | null): Promise<void> {
  view.contentDOM.dispatchEvent(new MouseEvent('mousedown', { button: 0, detail: 1, bubbles: true, ...init }));
  if (selection) view.dispatch({ selection, userEvent: 'select.pointer' });
  await Promise.resolve();
}

describe('单击放置光标后最小滚动露出(VSCode MoveTo revealAllCursors Minimal)', () => {
  it('单击 / ⇧ 单击改了选区 → 主光标就近滚入视口', async () => {
    const { view, reveals } = mount();
    await click(view, {}, EditorSelection.single(9));
    expect(reveals.at(-1)).toEqual({ head: 9, y: 'nearest' });
    await click(view, { shiftKey: true }, EditorSelection.single(9, 5));
    expect(reveals.at(-1)).toEqual({ head: 5, y: 'nearest' });
  });

  it('⌥ 单击加光标不滚;右键不滚', async () => {
    const { view, reveals } = mount();
    view.dispatch({ selection: EditorSelection.single(1) });
    const n = reveals.length;
    await click(view, { altKey: true }, view.state.selection.addRange(EditorSelection.cursor(9)));
    await click(view, { button: 2 }, EditorSelection.single(5));
    expect(reveals.length).toBe(n);
  });

  it('选区没变(点在光标原处)不滚', async () => {
    const { view, reveals } = mount();
    view.dispatch({ selection: EditorSelection.single(5) });
    const n = reveals.length;
    view.posAtCoords = (() => 5) as EditorView['posAtCoords'];
    view.posAndSideAtCoords = (() => ({ pos: 5, assoc: 1 })) as unknown as EditorView['posAndSideAtCoords'];
    await click(view, {}, null);
    expect(view.state.selection.toJSON()).toEqual(EditorSelection.single(5).toJSON());
    expect(reveals.slice(n)).toEqual([]);
  });
});
