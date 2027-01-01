// @vitest-environment jsdom
// BDD: editor-close-brackets-multicursor / 多光标键入右括号 / 引号:只有全部光标都能越过自己自动补上的那个才越过,否则全部按普通输入。
//   VSCode cursorTypeEditOperations.ts AutoClosingOvertypeOperation.isAutoClosingOvertype 对每个选区检查其后字符在
//   autoClosedCharacters 里,任一不满足即整体不越过;随后 getAutoClosingPair 同样全部满足才闭合,否则按普通输入。
//   - 右括号:上游 handleClose 只对主光标查 closedBracketAt,次光标只看「后一个字符是 `)`」→ 把文件里本来就有的 `)` 也越过了。
//   - 引号:上游 handleSame 逐个光标各自处理 → 主光标越过自动补上的 `"`、次光标在行尾又补一对(混合结果)。
// 需加进 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(跑在 codemirror-patched project)。(边界审计第 335 轮)
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { pickLanguage } from '../../panels/Editor/CodeEditor';

let view: EditorView | null = null;
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList; // jsdom 无此方法(CodeMirror 测量要用)
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  view?.destroy();
  view = null;
});

function openAt(file: string, doc: string, cursor: number): EditorView {
  view?.destroy();
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(cursor),
      extensions: [codeEditorBasicSetup, pickLanguage(file), EditorState.allowMultipleSelections.of(true)],
    }),
    parent: document.body,
  });
  return view;
}

/** 键入(走输入处理器,同真实键入)。 */
function type(v: EditorView, text: string): void {
  for (const ch of text) {
    const { from, to } = v.state.selection.main;
    const typed = () => v.state.update(v.state.replaceSelection(ch), { userEvent: 'input.type' });
    if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, ch, typed))) v.dispatch(typed());
  }
}

/** 主光标在 positions[0](⌥ 点击加光标,同一行内不动 → 自动补上的记录还在)。 */
function setCursors(v: EditorView, positions: readonly number[]): void {
  v.dispatch({ selection: EditorSelection.create(positions.map((p) => EditorSelection.cursor(p)), 0) });
}

function show(v: EditorView): string {
  let out = v.state.doc.toString();
  for (const r of [...v.state.selection.ranges].sort((a, b) => b.head - a.head)) out = `${out.slice(0, r.head)}|${out.slice(r.head)}`;
  return out;
}

describe('多光标越过:全部光标都在自动补上的字符前才越过', () => {
  it('主光标在自动补上的 ) 前、次光标在文件原有的 ) 前 → 都按普通输入,不越过原有的 )', () => {
    const v = openAt('a.js', 'f\ng(x)', 1);
    type(v, '(');
    expect(show(v)).toBe('f(|)\ng(x)');
    setCursors(v, [2, v.state.doc.length - 1]);
    type(v, ')');
    expect(show(v)).toBe('f()|)\ng(x)|)');
  });

  it('Python ] 同理', () => {
    const v = openAt('a.py', 'a\nb = [1]', 1);
    type(v, '[');
    setCursors(v, [2, v.state.doc.length - 1]);
    type(v, ']');
    expect(show(v)).toBe('a[]|]\nb = [1]|]');
  });

  it('主光标在自动补上的 " 前、次光标在行尾 → 都按普通输入(不是一处越过、一处补一对)', () => {
    const v = openAt('a.js', 'x = \ny = 1;', 4);
    type(v, '"');
    expect(show(v)).toBe('x = "|"\ny = 1;');
    setCursors(v, [5, v.state.doc.length]);
    type(v, '"');
    expect(show(v)).toBe('x = ""|"\ny = 1;"|');
  });
});
