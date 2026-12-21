import { describe, expect, it, vi } from 'vitest';
import { scrollToLine } from '@/panels/Editor/scrollToLine';

function makeView() {
  return {
    state: {
      doc: {
        lines: 3,
        line: vi.fn((line: number) => ({ from: line * 10, length: 6, text: 'abcdef' })),
      },
    },
    dispatch: vi.fn(),
    focus: vi.fn(),
  };
}

describe('scrollToLine', () => {
  it('T1 dispatches selection, scrolls, focuses, and returns applied', () => {
    const view = makeView();

    const result = scrollToLine(view as never, 2);

    expect(result).toBe('applied');
    expect(view.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { anchor: 20, head: 20 },
      }),
    );
    expect(view.focus).toHaveBeenCalledTimes(1);
  });

  it.each([0, 4, Number.NaN, 1.5])(
    'T2-T4 returns out-of-range for invalid line=%s',
    (line) => {
      const view = makeView();

      const result = scrollToLine(view as never, line);

      expect(result).toBe('out-of-range');
      expect(view.dispatch).not.toHaveBeenCalled();
      expect(view.focus).not.toHaveBeenCalled();
    },
  );

  it('T5 column(1 起)落到行内对应列;超出行长落在行尾;非法 / ≤1 落在行首', () => {
    const at = (column: number | undefined) => {
      const view = makeView();
      scrollToLine(view as never, 2, column);
      return view.dispatch.mock.calls[0]![0].selection.anchor;
    };
    expect(at(3)).toBe(22);
    expect(at(99)).toBe(26);
    expect(at(undefined)).toBe(20);
    expect(at(1)).toBe(20);
    expect(at(0)).toBe(20);
    expect(at(2.5)).toBe(20);
  });

  it('T6 length(UTF-16)选中匹配:anchor = 起点,head = 起点 + length(截到行尾);非法 / ≤0 只放光标', () => {
    const sel = (column: number | undefined, length: number | undefined) => {
      const view = makeView();
      scrollToLine(view as never, 2, column, length);
      return view.dispatch.mock.calls[0]![0].selection;
    };
    expect(sel(3, 2)).toEqual({ anchor: 22, head: 24 });
    expect(sel(3, 99)).toEqual({ anchor: 22, head: 26 });
    expect(sel(undefined, 3)).toEqual({ anchor: 20, head: 23 });
    expect(sel(3, 0)).toEqual({ anchor: 22, head: 22 });
    expect(sel(3, -1)).toEqual({ anchor: 22, head: 22 });
    expect(sel(3, 1.5)).toEqual({ anchor: 22, head: 22 });
    expect(sel(3, undefined)).toEqual({ anchor: 22, head: 22 });
  });

  it('T6b 选区起点 / 终点落在代理对(emoji)中间 → 起点退到它之前、终点包住整个字符(VSCode validateRange)', () => {
    const sel = (column: number, length: number) => {
      const view = makeView();
      view.state.doc.line = vi.fn((line: number) => ({ from: line * 10, length: 4, text: 'a😀b' }));
      scrollToLine(view as never, 2, column, length);
      return view.dispatch.mock.calls[0]![0].selection;
    };
    expect(sel(2, 1)).toEqual({ anchor: 21, head: 23 }); // a|😀 选 1 个码元 → 整个 emoji
    expect(sel(3, 1)).toEqual({ anchor: 21, head: 23 }); // 起点在 emoji 中间 → 退到它之前
    expect(sel(1, 2)).toEqual({ anchor: 20, head: 23 });
  });
});
