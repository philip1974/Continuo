// @vitest-environment jsdom
// BDD: editor-word-navigation —— 双击选词 / 双击拖动按词扩展、⌘D / ⇧⌘L / ⌘F 从空光标取词、全字匹配的词边界都按 VSCode 默认
// editor.wordSeparators(与 ⌥← / ⌥→ 同一套),不按语言包的 wordChars(lang-css `-`、lang-javascript `$`)。见同目录 README。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { addSelectionToNextFindMatch, selectHighlights } from '@/panels/Editor/codemirror-occurrence-commands';
import { selectionSearchString } from '@/panels/Editor/codemirror-find';
import { literalCursor, wordBoundaryTest } from '@/panels/Editor/literal-search';

const CHAR_W = 10;
const LINE_H = 20;
const views: EditorView[] = [];
beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
});
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

/** jsdom 无布局:坐标按「第 y/LINE_H+1 行、第 x/CHAR_W 列(超出行尾落行尾)」换算。 */
function mount(doc: string, lang: Extension = [], cursor = 0): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.cursor(cursor), extensions: [codeEditorBasicSetup, lang] }),
    parent,
  });
  views.push(view);
  view.posAtCoords = ((c: { x: number; y: number }) => {
    const line = view.state.doc.line(Math.floor(c.y / LINE_H) + 1);
    return line.from + Math.min(Math.round(c.x / CHAR_W), line.length);
  }) as EditorView['posAtCoords'];
  return view;
}

/** 第 line 行第 col 列(0 起)偏右一点处(落在该字符内,四舍五入回 col)。 */
const at = (line: number, col: number, init: MouseEventInit = {}): MouseEvent =>
  new MouseEvent('mousedown', { button: 0, detail: 2, clientX: col * CHAR_W + 2, clientY: (line - 1) * LINE_H + 1, ...init });

/** 在 press 处双击并(可选)拖到 to 时的选区(经已装的 mouseSelectionStyle,同 CodeMirror 鼠标选择)。 */
function dblclick(view: EditorView, press: [number, number], to: [number, number] = press): EditorSelection {
  const style = view.state.facet(EditorView.mouseSelectionStyle).map((s) => s(view, at(...press))).find((s) => s);
  expect(style, '双击应由按 VSCode 选词的 mouseSelectionStyle 接手').toBeTruthy();
  return style!.get(at(...to), false, false);
}

const text = (view: EditorView, sel: EditorSelection): string => view.state.sliceDoc(sel.main.from, sel.main.to);

describe('双击选词按 VSCode wordSeparators(WordOperations.word)', () => {
  it('.css 双击 background-color 的 background → background(lang-css 把 - 当词字符)', () => {
    const v = mount('a { background-color: red; }', css());
    expect(text(v, dblclick(v, [1, 6]))).toBe('background');
    expect(text(v, dblclick(v, [1, 17]))).toBe('color');
  });

  it('.js 双击 $foo 的 foo → foo(lang-javascript 把 $ 当词字符)', () => {
    const v = mount('const $foo = 1;', javascript());
    const sel = dblclick(v, [1, 8]);
    expect(text(v, sel)).toBe('foo');
    expect([sel.main.anchor, sel.main.head]).toEqual([7, 10]);
  });

  it('a·b 整体是一个词(· 不是分隔符)', () => {
    const v = mount('x a·b y');
    expect(text(v, dblclick(v, [1, 2]))).toBe('a·b');
  });

  it('中文，测试 整体是一个词(全角逗号不在默认分隔符里)', () => {
    const v = mount('中文，测试 abc');
    expect(text(v, dblclick(v, [1, 0]))).toBe('中文，测试');
  });

  it('双击分隔符 → 选中连续分隔符;双击空白 → 选中两词之间', () => {
    const v = mount('a => b   c');
    expect(text(v, dblclick(v, [1, 2]))).toBe('=>');
    expect(dblclick(v, [1, 7]).main).toMatchObject({ from: 6, to: 9 });
  });

  it('双击后拖动:落在词内扩到该词词尾 / 词首,落在词外停在鼠标处(VSCode WordSelectDrag)', () => {
    // 'foo bar baz':foo 0–3,bar 4–7,baz 8–11
    const v = mount('foo bar baz');
    const right = dblclick(v, [1, 5], [1, 9]);
    expect([right.main.anchor, right.main.head]).toEqual([4, 11]);
    // 拖到 bar 与 baz 之间的空白:停在鼠标处(CodeMirror 按组扩到空白组末尾 8)
    const gap = dblclick(v, [1, 5], [1, 7]);
    expect([gap.main.anchor, gap.main.head]).toEqual([4, 7]);
    // 向左拖进 foo:锚点在 bar 词尾,头在 foo 词首
    const left = dblclick(v, [1, 5], [1, 1]);
    expect([left.main.anchor, left.main.head]).toEqual([7, 0]);
  });

  it('三击不受影响(仍选整行)', () => {
    const v = mount('foo bar\nbaz');
    const styles = v.state.facet(EditorView.mouseSelectionStyle).map((s) => s(v, at(1, 1, { detail: 3 })));
    expect(styles.every((s) => s === null)).toBe(true);
  });
});

describe('⌘D / ⇧⌘L / ⌘F 从空光标取词按 VSCode getConfiguredWordAtPosition', () => {
  it('.js 光标在 $foo 的 foo 上 ⌘D → 选中 foo;再 ⌘D 整词匹配到下一个 $foo 里的 foo($ 是分隔符)', () => {
    const v = mount('$foo + $foo', javascript(), 2);
    addSelectionToNextFindMatch(v);
    expect(v.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([[1, 4]]);
    addSelectionToNextFindMatch(v);
    expect(v.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [1, 4],
      [8, 11],
    ]);
  });

  it('.css 光标在 background 上 ⇧⌘L → 选中各处 background(不含 -color)', () => {
    const v = mount('a { background-color: red; background: blue; }', css(), 6);
    selectHighlights(v);
    expect(v.state.selection.ranges.map((r) => v.state.sliceDoc(r.from, r.to))).toEqual(['background', 'background']);
  });

  it('⌘F 带入光标处单词:.css 在 background 上 → background', () => {
    const v = mount('a { background-color: red; }', css(), 6);
    expect(selectionSearchString(v.state, true)).toBe('background');
  });

  it('全字匹配的词边界按 wordSeparators:.js 里 $foo 的 foo 算整词,a·foo 的 foo 不算', () => {
    const v = mount('$foo a·foo foo', javascript());
    const test = wordBoundaryTest(v.state);
    const hits: number[] = [];
    const cursor = literalCursor(v.state.doc, 'foo', true, 0, v.state.doc.length, test);
    for (cursor.next(); !cursor.done; cursor.next()) hits.push(cursor.value.from);
    expect(hits).toEqual([1, 11]);
  });
});
