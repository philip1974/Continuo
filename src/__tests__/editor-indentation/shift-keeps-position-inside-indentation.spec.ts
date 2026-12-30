// @vitest-environment jsdom
// BDD: editor-indentation / ⌘] / ⌘[(Tab / ⇧Tab 同)时落在旧缩进中间的光标 / 选区起点不跳走。README「有选区时起点原在缩进里 → 起点列不动」:
// `    foo⏎    bar` 从第 1 行第 2 列选到末尾 ⌘],选区起点应仍在第 2 列(现在跳到第 0 列);⌘[ 同。空光标在缩进中间(`  |  foo`)⌘] / ⌘[
// 光标应留在原列(现在跳到新缩进末尾)。VSCode ShiftCommand 把整段旧缩进替换成新缩进,跟踪的选区按 IntervalTree nodeAcceptEdit:
// 落在替换前后公共长度内的位置原地不动(intervalTree.ts commonLength 分支),起点再经 _selectionStartColumnStaysPut 不前移。(边界审计第 308 轮)
import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state';
import { indentUnit } from '@codemirror/language';
import type { EditorView } from '@codemirror/view';
import { indentLines, outdentLines } from '@/panels/Editor/codemirror-shift-command';

/** 在 4 空格缩进的文档上执行命令,返回新文档与选区(命令只用 state / dispatch)。 */
function shift(doc: string, anchor: number, head: number, command: typeof indentLines) {
  const target = {
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(anchor, head),
      extensions: [indentUnit.of('    '), EditorState.tabSize.of(4)],
    }),
    dispatch(tr: Transaction) {
      target.state = tr.state;
    },
  };
  command(target as unknown as EditorView);
  const { main } = target.state.selection;
  return { doc: target.state.doc.toString(), anchor: main.anchor, head: main.head };
}

describe('缩进 / 减少缩进:旧缩进中间的位置留在原列', () => {
  it('⌘]:选区起点在缩进第 2 列 → 起点仍在第 2 列,终点随缩进后移', () => {
    expect(shift('    foo\n    bar', 2, 15, indentLines)).toEqual({ doc: '        foo\n        bar', anchor: 2, head: 23 });
  });

  it('⌘]:反向选区(head 在缩进第 2 列)同样不动', () => {
    expect(shift('    foo\n    bar', 15, 2, indentLines)).toEqual({ doc: '        foo\n        bar', anchor: 23, head: 2 });
  });

  it('⌘[:选区起点在缩进第 2 列 → 起点仍在第 2 列', () => {
    expect(shift('        foo\n        bar', 2, 23, outdentLines)).toEqual({ doc: '    foo\n    bar', anchor: 2, head: 15 });
  });

  it('⌘] / ⌘[:空光标在缩进第 2 列 → 光标留在第 2 列', () => {
    expect(shift('    foo', 2, 2, indentLines)).toEqual({ doc: '        foo', anchor: 2, head: 2 });
    expect(shift('        foo', 2, 2, outdentLines)).toEqual({ doc: '    foo', anchor: 2, head: 2 });
  });
});
