// @vitest-environment jsdom
// BDD: editor-mouse-multicursor —— 编辑器内部文本拖放落在被拖选区上不执行(VSCode _onEditorMouseDrop);复制只允许放在选区首尾边。
// 见同目录 README。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { undoDepth } from '@codemirror/commands';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { dropAllowed } from '@/panels/Editor/codemirror-drag-drop-guard';

const views: EditorView[] = [];
beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
});
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

/** 'abcdef',选中 'bc'(1–3);jsdom 无布局:clientX 即文档位置。 */
function mount(): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({ doc: 'abcdef', selection: EditorSelection.range(1, 3), extensions: codeEditorBasicSetup }),
    parent,
  });
  views.push(view);
  view.posAtCoords = ((c: { x: number }) => c.x) as EditorView['posAtCoords'];
  return view;
}

function dragEvent(type: string, data: Map<string, string>, init: { x?: number; copy?: boolean } = {}): Event {
  const e = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.x ?? 0,
    // 复制修饰键:mac ⌥ / 其它 Ctrl(两个都按,与平台无关)
    altKey: init.copy === true,
    ctrlKey: init.copy === true,
  });
  Object.defineProperty(e, 'dataTransfer', {
    value: {
      files: [] as unknown as FileList,
      types: [...data.keys()],
      setData: (k: string, v: string) => data.set(k, v),
      getData: (k: string) => data.get(k) ?? '',
      effectAllowed: 'none',
    },
  });
  return e;
}

/** 从选区拖起,放在 x。 */
function dragTo(view: EditorView, x: number, copy = false): void {
  const data = new Map<string, string>();
  view.contentDOM.dispatchEvent(dragEvent('dragstart', data));
  view.contentDOM.dispatchEvent(dragEvent('drop', data, { x, copy }));
  view.contentDOM.dispatchEvent(dragEvent('dragend', data));
}

describe('文本拖放落点(VSCode DragAndDropController._onEditorMouseDrop)', () => {
  it('移动落在被拖选区内 / 边上 → 不执行,选区保持,无撤销步', () => {
    for (const x of [1, 2, 3]) {
      const v = mount();
      dragTo(v, x);
      expect(v.state.doc.toString()).toBe('abcdef');
      expect([v.state.selection.main.anchor, v.state.selection.main.head]).toEqual([1, 3]);
      expect(undoDepth(v.state)).toBe(0);
    }
  });

  it('复制落在被拖选区内部 → 不执行;落在首 / 尾边 → 复制到选区旁', () => {
    const inside = mount();
    dragTo(inside, 2, true);
    expect(inside.state.doc.toString()).toBe('abcdef');
    const atEnd = mount();
    dragTo(atEnd, 3, true);
    expect(atEnd.state.doc.toString()).toBe('abcbcdef');
    const atStart = mount();
    dragTo(atStart, 1, true);
    expect(atStart.state.doc.toString()).toBe('abcbcdef');
  });

  it('落在选区外照常移动', () => {
    const v = mount();
    dragTo(v, 5);
    expect(v.state.doc.toString()).toBe('adebcf');
  });

  it('dropAllowed:选区外总可;选区内只有复制且在首尾边', () => {
    const r = { from: 2, to: 6 };
    expect(dropAllowed(r, 1, false)).toBe(true);
    expect(dropAllowed(r, 7, false)).toBe(true);
    expect(dropAllowed(r, 2, false)).toBe(false);
    expect(dropAllowed(r, 4, true)).toBe(false);
    expect(dropAllowed(r, 6, true)).toBe(true);
  });
});
