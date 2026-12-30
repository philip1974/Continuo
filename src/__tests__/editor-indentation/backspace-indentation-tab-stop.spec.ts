// @vitest-environment jsdom
// BDD: editor-indentation / 缩进里退格删到上一个 tab stop(VSCode DeleteOperations.getDeleteLeftRange,useTabStops 默认开):
// 光标在行首空白内时按可视列删到 prevIndentTabStop(visibleColumn, indentSize),与空白由空格还是 tab 组成、缩进有多深无关。
// ` \t|x`(tab 宽 4)可视列 4 → 删到第 0 列得 `|x`;`  \t|` 同样整段删掉;203 / 204 个空格后退格删到 200 列。
// 此前 CodeMirror deleteCharBackward 光标前是 tab 只删那个 tab(留下 ` `)、超过 200 列只删一个空格。(边界审计第 310 轮)
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { indentationExtension } from '../../panels/Editor/CodeEditor';

let view: EditorView | null = null;
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList; // jsdom 无此方法(CodeMirror 测量要用)
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  view?.destroy();
  view = null;
});

/** `|` 标光标;缩进 4、插入空格。 */
function open(marked: string): EditorView {
  const head = marked.indexOf('|');
  view = new EditorView({
    state: EditorState.create({
      doc: marked.replace('|', ''),
      selection: EditorSelection.cursor(head),
      extensions: [codeEditorBasicSetup, indentationExtension({ tabSize: 4, insertSpaces: true })],
    }),
    parent: document.body,
  });
  return view;
}

function backspace(marked: string): string {
  const v = open(marked);
  runScopeHandlers(v, new KeyboardEvent('keydown', { key: 'Backspace' }), 'editor');
  const { doc, selection } = v.state;
  const text = doc.toString();
  const head = selection.main.head;
  v.destroy();
  view = null;
  return text.slice(0, head) + '|' + text.slice(head);
}

describe('缩进里退格删到上一个 tab stop', () => {
  it('空格 + tab 组成的缩进:删到前一个 tab stop(第 0 列)', () => {
    expect(backspace(' \t|x')).toBe('|x');
    expect(backspace('  \t|')).toBe('|');
  });

  it('超过 200 列的缩进同样按 tab stop 删', () => {
    expect(backspace(' '.repeat(204) + '|x')).toBe(' '.repeat(200) + '|x');
    expect(backspace(' '.repeat(203) + '|x')).toBe(' '.repeat(200) + '|x');
  });

  it('既有行为不变:tab 后的空格删到 tab stop、纯空格缩进删一级', () => {
    expect(backspace('\t |x')).toBe('\t|x');
    expect(backspace('      |x')).toBe('    |x');
  });
});
