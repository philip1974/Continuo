// @vitest-environment jsdom
// BDD: editor-jsx-auto-close / JSX / TSX 输入 `>` 时按 VSCode(TypeScript isUnclosedTag)的规则补结束标签。
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { undo } from '@codemirror/commands';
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

/** `|` 标光标(可多个);在光标处依次「键入」text 的每个字符(走输入处理器,同真实键入)。 */
function typeIn(file: string, doc: string, text: string): string {
  const cursors: number[] = [];
  const plain = doc.replace(/\|/g, (_m, at: number) => {
    cursors.push(at - cursors.length);
    return '';
  });
  view = new EditorView({
    state: EditorState.create({
      doc: plain,
      selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))),
      extensions: [codeEditorBasicSetup, pickLanguage(file), EditorState.allowMultipleSelections.of(true)],
    }),
    parent: document.body,
  });
  for (const ch of text) {
    const v = view;
    const { from, to } = v.state.selection.main;
    const typed = () => v.state.update(v.state.replaceSelection(ch), { userEvent: 'input.type' });
    if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, ch, typed))) v.dispatch(typed());
  }
  return withCursors(view.state);
}

function withCursors(state: EditorState): string {
  let out = state.doc.toString();
  for (const r of [...state.selection.ranges].sort((a, b) => b.head - a.head)) out = `${out.slice(0, r.head)}|${out.slice(r.head)}`;
  return out;
}

describe('输入 `>` 补结束标签', () => {
  it.each(['a.jsx', 'a.js', 'a.tsx'])('%s:新开元素补 </name>,光标在中间', (file) => {
    expect(typeIn(file, 'const x = |;', '<div>')).toBe('const x = <div>|</div>;');
    expect(typeIn(file, 'const x = |;', '<Foo.Bar a="1">')).toBe('const x = <Foo.Bar a="1">|</Foo.Bar>;');
  });

  it('父元素结束标签前写子元素也补(第七十七轮审计)', () => {
    expect(typeIn('a.tsx', 'const x = <main>|</main>;', '<p>')).toBe('const x = <main><p>|</p></main>;');
    expect(typeIn('a.jsx', 'const x = (\n  <main>\n    |\n  </main>\n);', '<p>')).toBe(
      'const x = (\n  <main>\n    <p>|</p>\n  </main>\n);',
    );
    expect(typeIn('a.jsx', 'const x = <main><span></span>|</main>;', '<em>')).toBe('const x = <main><span></span><em>|</em></main>;');
  });

  it('已有自己的同名结束标签不补', () => {
    expect(typeIn('a.jsx', 'const x = <p|</p>;', '>')).toBe('const x = <p>|</p>;');
    expect(typeIn('a.jsx', 'const x = <p|foo</p>;', '>')).toBe('const x = <p>|foo</p>;');
    expect(typeIn('a.tsx', 'const x = <a><b|</b></a>;', '>')).toBe('const x = <a><b>|</b></a>;');
  });

  it('同名嵌套:外层也未闭合 → 补', () => {
    expect(typeIn('a.jsx', 'const x = <div>|</div>;', '<div>')).toBe('const x = <div><div>|</div></div>;');
    expect(typeIn('a.jsx', 'const x = <div><div|</div></div>;', '>')).toBe('const x = <div><div>|</div></div>;');
  });

  it('片段 <> 同理', () => {
    expect(typeIn('a.jsx', 'const x = |;', '<>')).toBe('const x = <>|</>;');
    expect(typeIn('a.jsx', 'const x = <main>|</main>;', '<>')).toBe('const x = <main><>|</></main>;');
    expect(typeIn('a.jsx', 'const x = <|</>;', '>')).toBe('const x = <>|</>;');
  });

  it('自闭合、属性值 / 表达式里的 >、比较运算、.ts 不补', () => {
    expect(typeIn('a.jsx', 'const x = |;', '<br/>')).toBe('const x = <br/>|;');
    expect(typeIn('a.jsx', 'const x = <p title="|" />;', 'a>b')).toBe('const x = <p title="a>b|" />;');
    expect(typeIn('a.jsx', 'const x = <p onClick={() => a |} />;', '> b')).toBe('const x = <p onClick={() => a > b|} />;');
    expect(typeIn('a.jsx', 'if (a |) {}', '> b')).toBe('if (a > b|) {}');
    expect(typeIn('a.ts', 'const x = |;', '<div>')).toBe('const x = <div>|;');
  });

  it('多光标各自判定;补的结束标签一次撤销', () => {
    expect(typeIn('a.jsx', 'a = <ul>|</ul>;\nb = |;', '<li>')).toBe('a = <ul><li>|</li></ul>;\nb = <li>|</li>;');
    typeIn('a.jsx', 'const x = <p|;', '>');
    expect(view!.state.doc.toString()).toBe('const x = <p></p>;');
    undo(view!);
    expect(view!.state.doc.toString()).toBe('const x = <p>;');
  });
});
