// @vitest-environment jsdom
// BDD: editor-word-navigation —— ⌥← / ⌥→ / ⌥⇧← / ⌥⇧→ / ⌥⌫ / ⌥⌦(Windows / Linux Ctrl+…)按 VSCode 的词规则移动 / 选择 / 删除。见同目录 README。
// jsdom 的 navigator.platform 不是 Mac → CodeMirror 键表按 Windows / Linux 键位(Ctrl+…);mac 的 ⌥ 键位由 e2e 覆盖。
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { undo } from '@codemirror/commands';
import { basicSetup } from 'codemirror';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { markdownCodeBlockTheme } from '@/panels/Editor/code-editor-theme';

const views: EditorView[] = [];

afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mount(doc: string, anchor = 0, head = anchor, extensions: Extension = codeEditorBasicSetup, readOnly = false): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(anchor, head),
      extensions: [extensions, EditorState.readOnly.of(readOnly)],
    }),
    parent,
  });
  views.push(view);
  return view;
}

/** 在编辑器里按下 Ctrl(+Shift)+key(走 CodeMirror 键表,同真实按键)。 */
function press(view: EditorView, key: string, shift = false): boolean {
  const e = new KeyboardEvent('keydown', { key, code: key, ctrlKey: true, shiftKey: shift, bubbles: true, cancelable: true });
  return runScopeHandlers(view, e, 'editor');
}

/** VSCode wordTestUtils 的 `|` 记号:去掉 `|` 的正文 + 各 `|` 的偏移。 */
function deserialize(marked: string): [string, number[]] {
  const offsets: number[] = [];
  let text = '';
  for (const ch of marked) {
    if (ch === '|') offsets.push(text.length);
    else text += ch;
  }
  return [text, offsets];
}
function serialize(text: string, offsets: readonly number[]): string {
  const set = new Set(offsets);
  let out = '';
  for (let i = 0; i <= text.length; i++) {
    if (set.has(i)) out += '|';
    if (i < text.length) out += text[i];
  }
  return out;
}

/** 从 start 反复按键,记下每次光标位置,直到 done。 */
function stops(view: EditorView, key: string, done: (v: EditorView) => boolean, shift = false): number[] {
  const out: number[] = [];
  for (let i = 0; i < 1000; i++) {
    press(view, key, shift);
    out.push(view.state.selection.main.head);
    if (done(view)) return out;
  }
  throw new Error('endless loop');
}

const head = (v: EditorView): number => v.state.selection.main.head;

describe('按词移动:单个分隔符不单独停(VSCode cursorWordLeft / cursorWordEndRight)', () => {
  it('`foo.bar baz_qux(a)`:Ctrl+→ 停 3 / 7 / 15 / 17 / 18,Ctrl+← 停 16 / 8 / 4 / 0', () => {
    const doc = 'foo.bar baz_qux(a)';
    const v = mount(doc);
    expect(stops(v, 'ArrowRight', (x) => head(x) === doc.length)).toEqual([3, 7, 15, 17, 18]);
    expect(stops(v, 'ArrowLeft', (x) => head(x) === 0)).toEqual([16, 8, 4, 0]);
  });

  // 以下期望逐字取自 VSCode src/vs/editor/contrib/wordOperations/test/browser/wordOperations.test.ts
  it.each([
    ['cursorWordLeft - simple', ['|    \t|My |First |Line\t ', '|\t|My |Second |Line', '|    |Third |Line🐶', '|', '|1'].join('\n')],
    ['cursorWordLeft - issue #832', '|   |/* |Just |some   |more   |text |a|+= |3 |+|5-|3 |+ |7 |*/  '],
    ['cursorWordLeft - issue #48046', '|deep.|object.|property'],
  ])('Ctrl+← %s', (_name, marked) => {
    const [text] = deserialize(marked);
    const v = mount(text, text.length);
    expect(serialize(text, stops(v, 'ArrowLeft', (x) => head(x) === 0))).toBe(marked);
  });

  it.each([
    ['cursorWordRight - simple', ['    \tMy| First| Line|\t |', '\tMy| Second| Line|', '    Third| Line🐶|', '|', '1|'].join('\n')],
    ['cursorWordRight - issue #832', '   /*| Just| some|   more|   text| a|+=| 3| +5|-3| +| 7| */|  |'],
  ])('Ctrl+→ %s', (_name, marked) => {
    const [text] = deserialize(marked);
    const v = mount(text, 0);
    expect(serialize(text, stops(v, 'ArrowRight', (x) => head(x) === text.length))).toBe(marked);
  });

  it('Ctrl+Shift+← 与 Ctrl+← 停在同样的位置,锚点不动(issue #74369)', () => {
    const marked = '|this.|is.|a.|test';
    const [text] = deserialize(marked);
    const v = mount(text, 14);
    expect(serialize(text, stops(v, 'ArrowLeft', (x) => head(x) === 0, true))).toBe(marked);
    expect(v.state.selection.main.anchor).toBe(14);
  });

  it('有选区时从光标端出发(不先收拢到选区一端)', () => {
    // 选区 anchor 8 → head 4(反向选中 `bar `),Ctrl+→ 从 head 4 走到 `bar` 词尾 7
    const v = mount('foo bar baz', 8, 4);
    press(v, 'ArrowRight');
    expect(v.state.selection.main.empty).toBe(true);
    expect(head(v)).toBe(7);
  });

  it('中日韩文字与全角标点、全角空格同属普通字符(VSCode 默认不分词)', () => {
    const doc = '中文，测试　好 abc';
    const v = mount(doc);
    expect(stops(v, 'ArrowRight', (x) => head(x) === doc.length)).toEqual([7, 11]);
    expect(stops(v, 'ArrowLeft', (x) => head(x) === 0)).toEqual([8, 0]);
  });

  it('多光标时 Ctrl+← 不跳过单个分隔符(各光标停法一致,VSCode hasMulticursor)', () => {
    const v = mount('a.b\na.b');
    // 单光标在 `a.|b`:跳过 `.` 到 0;多光标各停在 `.` 前
    const single = mount('a.b', 2);
    press(single, 'ArrowLeft');
    expect(head(single)).toBe(0);
    v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(2), EditorSelection.cursor(6)]) });
    press(v, 'ArrowLeft');
    expect(v.state.selection.ranges.map((r) => r.head)).toEqual([1, 5]);
  });
});

describe('按词删除(VSCode deleteWordLeft / deleteWordRight,带空白启发)', () => {
  it('Ctrl+Backspace 从行尾删到空(issue #832)', () => {
    const marked = '|   |/* |Just |some |text |a|+= |3 |+|5 |*/|  ';
    const [text] = deserialize(marked);
    const v = mount(text, text.length);
    expect(serialize(text, stops(v, 'Backspace', (x) => x.state.doc.length === 0))).toBe(marked);
  });

  it('Ctrl+Delete 从行首删到空(issue #832)', () => {
    const marked = '   |/*| |Just| |some| |text| |a|+=| |3| |+|5|-|3| |*/|  |';
    const [text] = deserialize(marked);
    const v = mount(text, 0);
    const deleted: number[] = [];
    for (let i = 0; i < 100 && v.state.doc.length > 0; i++) {
      press(v, 'Delete');
      deleted.push(text.length - v.state.doc.length);
    }
    expect(serialize(text, deleted)).toBe(marked);
  });

  it('行尾 Ctrl+Delete 删掉换行与下一行行首空白(issue #3882)', () => {
    const v = mount('public void Add( int x,\n                 int y )', 23);
    press(v, 'Delete');
    expect(v.state.doc.toString()).toBe('public void Add( int x,int y )');
  });

  it('有选区删选区;每次按词删除单独一步撤销', () => {
    const v = mount('foo bar baz', 11);
    press(v, 'Backspace');
    press(v, 'Backspace');
    expect(v.state.doc.toString()).toBe('foo ');
    undo(v);
    expect(v.state.doc.toString()).toBe('foo bar ');
    v.dispatch({ selection: EditorSelection.single(1, 6) });
    press(v, 'Delete');
    expect(v.state.doc.toString()).toBe('fr ');
  });

  it('只读文档不删', () => {
    const v = mount('foo bar', 7, 7, codeEditorBasicSetup, true);
    press(v, 'Backspace');
    expect(v.state.doc.toString()).toBe('foo bar');
  });
});

describe('Markdown 编辑模式代码块(Crepe 的 basicSetup)同一套规则', () => {
  it('代码块里 Ctrl+→ / Ctrl+← / Ctrl+Backspace 同 CodeEditor', () => {
    const doc = 'foo.bar baz_qux(a)';
    const v = mount(doc, 0, 0, [basicSetup, markdownCodeBlockTheme]);
    expect(stops(v, 'ArrowRight', (x) => head(x) === doc.length)).toEqual([3, 7, 15, 17, 18]);
    expect(stops(v, 'ArrowLeft', (x) => head(x) === 0)).toEqual([16, 8, 4, 0]);
    v.dispatch({ selection: EditorSelection.cursor(7) });
    press(v, 'Backspace');
    expect(v.state.doc.toString()).toBe('foo. baz_qux(a)');
  });
});
