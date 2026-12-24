// BDD:⌘ 悬停 / ⌘ 单击只认文字上的位置(行尾右侧的空白、最后一行之下不算)。见同目录 README。
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { posAtCoordsOnText } from '../../panels/Editor/codemirror-pos-on-text';

/** 假视图:每字符宽 10、行高 20;posAtCoords 同 CodeMirror —— 行外的坐标夹到最近的位置。 */
function fakeView(text: string, layout = true): EditorView {
  const state = EditorState.create({ doc: text });
  return {
    state,
    posAtCoords: ({ x, y }: { x: number; y: number }) => {
      const line = state.doc.line(Math.min(state.doc.lines, Math.max(1, Math.floor(y / 20) + 1)));
      return line.from + Math.min(line.length, Math.max(0, Math.round(x / 10)));
    },
    coordsAtPos: (pos: number) => {
      if (!layout) return { left: 0, right: 0, top: 0, bottom: 0 };
      const line = state.doc.lineAt(pos);
      const x = (pos - line.from) * 10;
      return { left: x, right: x, top: (line.number - 1) * 20, bottom: line.number * 20 };
    },
  } as unknown as EditorView;
}

describe('posAtCoordsOnText', () => {
  const view = fakeView('return foo\nbar');

  it('文字上 → 该位置', () => {
    expect(posAtCoordsOnText(view, 85, 5)).toBe(9);
    expect(posAtCoordsOnText(view, 100, 5)).toBe(10);
  });

  it('行尾右侧的空白 → null(此前得到行尾,命中行末的单词)', () => {
    expect(posAtCoordsOnText(view, 300, 5)).toBeNull();
  });

  it('最后一行之下 → null', () => {
    expect(posAtCoordsOnText(view, 5, 500)).toBeNull();
  });

  it('没有布局(行尾坐标高度为 0)→ 不做判断', () => {
    expect(posAtCoordsOnText(fakeView('return foo', false), 300, 5)).toBe(10);
  });
});
