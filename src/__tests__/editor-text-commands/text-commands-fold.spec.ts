// @vitest-environment jsdom
// BDD: editor-text-commands 第 5 条 —— 折叠(editor.fold)折叠包住光标的最内层可折叠区域(VSCode 同),不只在区域首行有效;
// 已折叠的跳过取外一层;多光标各自处理;光标不藏进折叠内容。展开(editor.unfold)光标在折叠占位所在行即展开。
// 有选区时折叠 / 展开都按选区起始行(VSCode getSelectedLines = startLineNumber)。
// 全部折叠(editor.foldAll)折叠所有层级、全部展开去掉所有层级(第 5 条)。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection, EditorState, type Text } from '@codemirror/state';
import { codeFolding, foldEffect, foldState, foldedRanges, forceParsing, unfoldEffect } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { selectAll } from '@codemirror/commands';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { useCommandHotkeys } from '@/plugins/command-palette/useCommandHotkeys';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { cursorUndo } from '@/panels/Editor/codemirror-cursor-undo';
import { moveLinesDown, moveLinesUp } from '@/panels/Editor/codemirror-line-operations';
import { codeEditorTextCommands, revealHiddenSelections } from '@/panels/Editor/codemirror-text-commands';
import { pickLanguage } from '@/panels/Editor/CodeEditor';
import { restorableFoldEffects } from '@/panels/Editor/editor-view-state-cache';
import { cpuMs } from '../_helpers/cpu-time';

const SRC = [
  'function a() {', // 1
  '  if (x) {', // 2
  '    foo();', // 3
  '  }', // 4
  '  bar();', // 5
  '}', // 6
  'function b() {', // 7
  '  baz();', // 8
  '}', // 9
  'const z = 1;', // 10
].join('\n');

const views: EditorView[] = [];

/** cursors:光标位置,或 [anchor, head] 选区。 */
function mount(cursors: ReadonlyArray<number | readonly [number, number]>, mainIndex = 0): EditorView {
  const parent = document.body.appendChild(document.createElement('div'));
  const state = EditorState.create({ doc: SRC, extensions: [codeEditorBasicSetup, codeEditorTextCommands(), javascript()] });
  const view = new EditorView({
    parent,
    state: state.update({
      selection: EditorSelection.create(
        cursors.map((c) => (typeof c === 'number' ? EditorSelection.cursor(c) : EditorSelection.range(c[0], c[1]))),
        mainIndex,
      ),
    }).state,
  });
  // 语法树解析完再测:首次解析只有约 20ms 预算,高负载(并行跑全量)下没解析完,foldable() 为 null → 折叠偶发不生效
  forceParsing(view, view.state.doc.length, 5000);
  useEditorStore.getState().openTab(createTab('/w/a.js', SRC), { groupId: 'editor' });
  useEditorStore.getState().registerView('/w/a.js', view, 'editor');
  views.push(view);
  return view;
}

/** 第 n 行(1 起)行首偏移 col 处的位置。 */
const at = (line: number, col = 0) => EditorState.create({ doc: SRC }).doc.line(line).from + col;
/** 已折叠区域:[首行号, 末行号](按首行排序)。 */
const folds = (v: EditorView): [number, number][] => {
  const out: [number, number][] = [];
  foldedRanges(v.state).between(0, v.state.doc.length, (from, to) => {
    out.push([v.state.doc.lineAt(from).number, v.state.doc.lineAt(to).number]);
  });
  // 嵌套折叠在 RangeSet 里分层存放,between 不保证按起点排序
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
};
const fold = () => coApp.commands.execute('editor.fold');
const unfold = () => coApp.commands.execute('editor.unfold');

beforeAll(() => bootCorePlugins());
afterAll(() => shutdownCorePlugins());
beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useKeybindingsStore.setState({ overrides: {} });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});
afterEach(() => {
  cleanup();
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

describe('折叠:包住光标的最内层区域', () => {
  it('光标在函数体中间一行(不是首行)→ 折叠该函数', async () => {
    const v = mount([at(5, 3)]);
    await fold();
    expect(folds(v)).toEqual([[1, 6]]);
  });

  it('嵌套:光标在 if 块内 → 折叠 if;再折叠 → 跳过已折叠的 if,折叠外层函数', async () => {
    const v = mount([at(3, 6)]);
    await fold();
    expect(folds(v)).toEqual([[2, 4]]);
    await fold();
    // 外层函数折叠;里面的 if 仍保持折叠(VSCode 同,展开外层后它还是折着的)
    expect(folds(v)).toEqual([
      [1, 6],
      [2, 4],
    ]);
  });

  it('光标在区域首行 / 末行(`}` 所在行)→ 折叠该区域', async () => {
    const v = mount([at(2, 1)]);
    await fold();
    expect(folds(v)).toEqual([[2, 4]]);
    await unfold();
    v.dispatch({ selection: EditorSelection.cursor(at(4, 3)) });
    await fold();
    expect(folds(v)).toEqual([[2, 4]]);
  });

  it('多光标:各自折叠所在区域(同一区域只折一次)', async () => {
    const v = mount([at(5, 2), at(8, 2), at(5, 4)]);
    await fold();
    expect(folds(v)).toEqual([
      [1, 6],
      [7, 9],
    ]);
  });

  it('被折叠内容里的光标移到折叠起点(首行行尾),不藏在占位符后面', async () => {
    const v = mount([at(3, 6)]);
    await fold();
    expect(v.state.selection.main.head).toBe(EditorState.create({ doc: SRC }).doc.line(2).to);
    expect(folds(v)).toEqual([[2, 4]]);
  });

  it('不在任何可折叠区域里 → 不动', async () => {
    const v = mount([at(10, 3)]);
    await fold();
    expect(folds(v)).toEqual([]);
  });

  it('从上往下的选区按起始行折叠(VSCode getSelectedLines 取 startLineNumber):起点在 if 块、终点在 function b → 只折叠 if', async () => {
    const v = mount([[at(3, 6), at(8, 2)]]);
    await fold();
    expect(folds(v)).toEqual([[2, 4]]);
  });

  it('从下往上的选区同样按起始行(上端)折叠', async () => {
    const v = mount([[at(8, 2), at(3, 6)]]);
    await fold();
    expect(folds(v)).toEqual([[2, 4]]);
  });

  it('按键(Windows / Linux Ctrl+Shift+[)经注册表同样生效', () => {
    renderHook(() => useCommandHotkeys(coApp.commands));
    const v = mount([at(8, 2)]);
    v.contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { key: '[', code: 'BracketLeft', keyCode: 219, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }),
    );
    expect(folds(v)).toEqual([[7, 9]]);
  });
});

describe('展开:按选区起始行(VSCode UnfoldAction = setCollapseStateLevelsDown(model, false, 1, 起始行))', () => {
  const unfoldKey = (v: EditorView) =>
    v.contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { key: ']', code: 'BracketRight', keyCode: 221, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }),
    );

  it('从上往下的选区:起始行是已折叠 function b 的首行、终点在其后 → 展开 function b', async () => {
    const v = mount([at(8, 2)]);
    await fold();
    expect(folds(v)).toEqual([[7, 9]]);
    v.dispatch({ selection: EditorSelection.range(at(7, 3), at(10, 3)) });
    await unfold();
    expect(folds(v)).toEqual([]);
  });

  it('起始行所在的最内层区域没折叠(function a 的 bar() 行)→ 不展开终点所在行的 function b', async () => {
    const v = mount([at(8, 2)]);
    await fold();
    v.dispatch({ selection: EditorSelection.range(at(5, 2), at(7, 3)) });
    await unfold();
    expect(folds(v)).toEqual([[7, 9]]);
  });

  it('从下往上的选区按上端所在行展开;按键(Ctrl+Shift+])同样按起始行', async () => {
    renderHook(() => useCommandHotkeys(coApp.commands));
    const v = mount([at(8, 2)]);
    await fold();
    v.dispatch({ selection: EditorSelection.range(at(10, 3), at(7, 3)) });
    unfoldKey(v);
    expect(folds(v)).toEqual([]);
    await fold();
    v.dispatch({ selection: EditorSelection.range(at(5, 2), at(7, 3)) });
    unfoldKey(v);
    expect(folds(v)).toEqual([[7, 9]]);
  });
});

describe('全部折叠 / 全部展开:所有层级(VSCode editor.foldAll / unfoldAll)', () => {
  const foldAll = () => coApp.commands.execute('editor.foldAll');
  const unfoldAll = () => coApp.commands.execute('editor.unfoldAll');

  it('全部折叠折叠所有层级:展开外层函数后里面的 if 仍是折着的', async () => {
    const v = mount([at(10, 3)]);
    await foldAll();
    expect(folds(v)).toEqual([
      [1, 6],
      [2, 4],
      [7, 9],
    ]);
    v.dispatch({ selection: EditorSelection.cursor(at(1, 3)) });
    await unfold();
    expect(folds(v)).toEqual([
      [2, 4],
      [7, 9],
    ]);
  });

  it('已有折叠不重复加;全部展开去掉所有层级的折叠', async () => {
    const v = mount([at(3, 6)]);
    await fold(); // if 已折叠
    await foldAll();
    expect(folds(v)).toEqual([
      [1, 6],
      [2, 4],
      [7, 9],
    ]);
    await unfoldAll();
    expect(folds(v)).toEqual([]);
  });

  it('被折叠内容里的光标移到包住它的最外层折叠起点(首行行尾)', async () => {
    const v = mount([at(3, 6), at(8, 2)]);
    await foldAll();
    const doc = EditorState.create({ doc: SRC }).doc;
    expect(v.state.selection.ranges.map((r) => r.head)).toEqual([doc.line(1).to, doc.line(7).to]);
    expect(folds(v)).toHaveLength(3);
  });
});

describe('折叠后选区两端各自不留在折叠内容里(VSCode HiddenRangeModel.adjustSelections)', () => {
  const doc = EditorState.create({ doc: SRC }).doc;
  const end = (line: number) => doc.line(line).to;
  const sel = (v: EditorView) => v.state.selection.ranges.map((r) => [r.anchor, r.head]);
  const foldAll = () => coApp.commands.execute('editor.foldAll');

  it('全部折叠:anchor 在折叠里、head 在外 → anchor 移到最外层折叠起点,head 不动(不再整段留在看不见的代码里)', async () => {
    const v = mount([[at(3, 6), at(10, 3)]]);
    await foldAll();
    expect(sel(v)).toEqual([[end(1), at(10, 3)]]);
  });

  it('全部折叠:head 在折叠里、anchor 在外 → head 移到最外层折叠起点,anchor 不动', async () => {
    const v = mount([[at(10, 3), at(8, 2)]]);
    await foldAll();
    expect(sel(v)).toEqual([[at(10, 3), end(7)]]);
  });

  it('全部折叠:两端在不同折叠里 → 各自移到所在最外层折叠起点', async () => {
    const v = mount([[at(3, 2), at(8, 2)]]);
    await foldAll();
    expect(sel(v)).toEqual([[end(1), end(7)]]);
  });

  it('全部折叠:多光标各自调整(非主选区同样)', async () => {
    const v = mount(
      [
        [at(3, 2), at(7, 0)],
        [at(10, 5), at(8, 2)],
      ],
      1,
    );
    await foldAll();
    expect(sel(v)).toEqual([
      [end(1), at(7, 0)],
      [at(10, 5), end(7)],
    ]);
  });

  it('全部折叠后打字:替换的正是看得见的选区,被折叠的代码不受影响', async () => {
    // 从 if 体内向上选到函数首行行尾,再全部折叠:anchor 被藏起来;此前打字会删掉 if / 函数的一半括号
    const v = mount([[at(3, 6), end(1)]]);
    await foldAll();
    v.dispatch(v.state.replaceSelection('X'));
    expect(v.state.doc.toString()).toBe(SRC.replace('function a() {', 'function a() {X'));
  });

  it('折叠(editor.fold):head 在区域首行、anchor 在区域内 → anchor 移到折叠起点,head 不动', async () => {
    const v = mount([[at(3, 6), at(2, 1)]]);
    await fold();
    expect(folds(v)).toEqual([[2, 4]]);
    expect(sel(v)).toEqual([[end(2), at(2, 1)]]);
  });

  it('折叠(editor.fold):head 在区域内、anchor 在区域外 → 只移 head,选区不被换成光标', async () => {
    const v = mount([[at(8, 2), at(5, 2)]]);
    await fold();
    expect(folds(v)).toEqual([[1, 6]]);
    expect(sel(v)).toEqual([[at(8, 2), end(1)]]);
  });

  it('点击折叠栏等直接加折叠的事务同样调整(非主光标在折叠内容里)', () => {
    const v = mount([at(10, 1), at(3, 6)]);
    v.dispatch({ effects: foldEffect.of({ from: end(2), to: doc.line(4).from + 2 }) });
    expect(folds(v)).toEqual([[2, 4]]);
    expect(sel(v)).toEqual([
      [end(2), end(2)],
      [at(10, 1), at(10, 1)],
    ]);
  });

  it('端点在折叠起点 / 终点上(看得见)→ 不动', () => {
    const v = mount([[end(2), doc.line(4).from + 2]]);
    v.dispatch({ effects: foldEffect.of({ from: end(2), to: doc.line(4).from + 2 }) });
    expect(sel(v)).toEqual([[end(2), doc.line(4).from + 2]]);
  });
});

describe('任何选区的起点落进折叠内容 → 展开包住它的折叠(VSCode FoldingController.revealCursor)', () => {
  const doc = EditorState.create({ doc: SRC }).doc;
  const end = (line: number) => doc.line(line).to;
  /** 折叠 if 块(第 2–4 行)。 */
  const foldIf = (v: EditorView) => v.dispatch({ effects: foldEffect.of({ from: end(2), to: doc.line(4).from + 2 }) });

  it('⌥⌘↓ 把新光标加进折叠区 → 展开该折叠,打字落在看得见的行', async () => {
    const v = mount([at(10, 0)]);
    foldIf(v);
    v.dispatch({ selection: EditorSelection.cursor(at(2, 0)) });
    await coApp.commands.execute('editor.action.insertCursorBelow');
    expect(v.state.selection.ranges.map((r) => r.head)).toEqual([at(2, 0), at(3, 0)]);
    expect(folds(v)).toEqual([]);
    v.dispatch(v.state.replaceSelection('Z'));
    expect(v.state.doc.line(3).text).toBe('Z    foo();');
  });

  it('非主选区(⌘D / ⇧⌘L / ⌥ 单击加出来的)起点在折叠里 → 展开包住它的所有层级,别的折叠不动', async () => {
    const v = mount([at(5, 2), at(8, 2)]);
    await coApp.commands.execute('editor.foldAll');
    expect(folds(v)).toHaveLength(3);
    v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(at(10, 1)), EditorSelection.range(at(3, 4), at(3, 7))], 0) });
    expect(folds(v)).toEqual([[7, 9]]);
  });

  it('大量折叠同时展开不按平方:1 万个折叠 × 2 万个选区(含嵌套折叠)一次事务,每个折叠只展开一次', () => {
    const n = 10000;
    const text = Array.from({ length: n }, (_, i) => `f${i}() {\n  if (a) {\n    b;\n  }\n}`).join('\n');
    const lineFrom = (doc: Text, k: number) => doc.line(k).from;
    const plain = EditorState.create({ doc: text });
    const outer: number[][] = [];
    const inner: number[][] = [];
    for (let i = 0; i < n; i++) {
      outer.push([plain.doc.line(5 * i + 1).to, lineFrom(plain.doc, 5 * i + 5)]);
      // 每隔一个函数另折叠其内层 if 块(嵌套)
      if (i % 2 === 0) inner.push([plain.doc.line(5 * i + 2).to, lineFrom(plain.doc, 5 * i + 4) + 2]);
    }
    // 经 foldState 的 JSON 直接建出折叠(逐个 foldEffect 建 1 万个折叠本身就要数秒)
    const state = EditorState.fromJSON(
      { doc: text, selection: { ranges: [{ anchor: 0, head: 0 }], main: 0 }, fold: [...outer, ...inner].sort((a, b) => a[0]! - b[0]!).flat() },
      { extensions: [codeFolding(), revealHiddenSelections, EditorState.allowMultipleSelections.of(true)] },
      { fold: foldState },
    );
    expect(foldedRanges(state).size).toBe(outer.length + inner.length);
    // 每个函数两个光标:一个在 if 行(只在外层折叠里),一个在 b; 行(内外两层折叠里)
    const cursors = [];
    for (let i = 0; i < n; i++) {
      cursors.push(EditorSelection.cursor(lineFrom(state.doc, 5 * i + 2) + 2), EditorSelection.cursor(lineFrom(state.doc, 5 * i + 3) + 4));
    }
    const selection = EditorSelection.create(cursors, cursors.length - 1);
    let tr!: ReturnType<typeof state.update>;
    const elapsed = cpuMs(() => {
      tr = state.update({ selection });
    });
    const unfolded = tr.effects.filter((e) => e.is(unfoldEffect)).map((e) => [e.value.from, e.value.to]);
    // 主光标(最后一个)所在的两层折叠由 CodeMirror foldState 自己展开(tr.state 里已不在),其余每个折叠各展开一次
    const last = (n - 1) % 2 === 0 ? 2 : 1;
    const expected = [...outer, ...inner].sort((a, b) => a[0]! - b[0]!).slice(0, -last);
    expect(unfolded.sort((a, b) => a[0]! - b[0]!)).toEqual(expected);
    // 修前逐个起点 between(每次走一遍折叠集的分块)+ 在已收集的折叠里线性查重:本机约 10 秒;修后约 10ms
    expect(elapsed).toBeLessThan(1000);
  });

  it('只有 head 在折叠里(起点看得见)→ 不展开(VSCode 只看 selectionStart)', () => {
    const v = mount([at(10, 0)]);
    foldIf(v);
    v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(at(10, 1)), EditorSelection.range(at(1, 0), at(3, 2))], 0) });
    expect(folds(v)).toEqual([[2, 4]]);
  });
});

describe('展开:光标在折叠占位所在行', () => {
  it('折叠后光标在占位行 → 展开;多光标各自展开', async () => {
    const v = mount([at(5, 2), at(8, 2)]);
    await fold();
    expect(folds(v)).toHaveLength(2);
    await unfold();
    expect(folds(v)).toEqual([]);
  });
});

// 第 172 轮 A1-1:冲突在已折叠区域内时「下一个冲突」按折叠时的布局算滚动(折叠行可见 → 不滚),展开后光标落到视口外
describe('选区移进折叠、展开后主光标在视口外 → 滚到视口中央(VSCode revealCursor → revealPositionInCenterIfOutsideViewport)', () => {
  const doc = EditorState.create({ doc: SRC }).doc;
  const foldIf = (v: EditorView) => v.dispatch({ effects: foldEffect.of({ from: doc.line(2).to, to: doc.line(4).from + 2 }) });
  /** 视口 [0, 100];主光标坐标 top。 */
  const layout = (v: EditorView, top: number) => {
    vi.spyOn(v.scrollDOM, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 100 } as DOMRect);
    vi.spyOn(v, 'coordsAtPos').mockReturnValue({ top, bottom: top + 10, left: 0, right: 0 });
  };
  const frames = () => new Promise((r) => setTimeout(r, 120));
  afterEach(() => vi.restoreAllMocks());

  it('光标移进折叠(折叠因此展开),展开后在视口外 → 居中滚到光标', async () => {
    const v = mount([at(10, 0)]);
    foldIf(v);
    layout(v, 500);
    const scroll = vi.spyOn(EditorView, 'scrollIntoView');
    v.dispatch({ selection: EditorSelection.cursor(at(3, 4)) });
    expect(folds(v)).toEqual([]);
    await vi.waitFor(() => expect(scroll).toHaveBeenCalledWith(at(3, 4), { y: 'center' }));
  });

  it('展开后光标已在视口内 → 不滚', async () => {
    const v = mount([at(10, 0)]);
    foldIf(v);
    layout(v, 50);
    const scroll = vi.spyOn(EditorView, 'scrollIntoView');
    v.dispatch({ selection: EditorSelection.cursor(at(3, 4)) });
    await frames();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('没有展开折叠的光标移动 → 不滚(视口外也不管,只处理展开)', async () => {
    const v = mount([at(10, 0)]);
    foldIf(v);
    layout(v, 500);
    const scroll = vi.spyOn(EditorView, 'scrollIntoView');
    v.dispatch({ selection: EditorSelection.cursor(at(8, 1)) });
    await frames();
    expect(folds(v)).toEqual([[2, 4]]);
    expect(scroll).not.toHaveBeenCalled();
  });
});

// Markdown 节 / 缩进折叠的终点是被藏起的末行行尾:终点上的光标藏在占位符后(VSCode 按行隐藏)。此前转到行 `:N:99` / 后退落到
// 节末行行尾时不展开,打字改到看不见的行;括号折叠终点在 `}` 前(那一行看得见),终点上不展开(上一 describe「端点在折叠起点 / 终点上」)
describe('光标落在藏起的末行行尾(折叠终点即该行行尾)', () => {
  const MD = '# A\n\npara one\npara two end\n\n# B\n\ntext\n';
  const mdView = () => {
    const parent = document.body.appendChild(document.createElement('div'));
    const v = new EditorView({ state: EditorState.create({ doc: MD, extensions: [codeEditorBasicSetup, codeEditorTextCommands()] }), parent });
    views.push(v);
    return v;
  };
  const range = { from: 3, to: MD.indexOf('end') + 3 };

  it('非主光标移到折叠终点(藏起的末行行尾)→ 展开', () => {
    const v = mdView();
    v.dispatch({ effects: foldEffect.of(range) });
    v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(MD.length), EditorSelection.cursor(range.to)], 0) });
    expect(folds(v)).toEqual([]);
  });

  // VSCode 隐藏区域按整行,光标停不到隐藏行。CodeMirror 把终点画在首行占位符之后:用户从首行移到终点(End / 单击占位符右侧)时换到
  // 首行行尾、折叠不动(此前光标留在终点,看着在首行,⌘C / ⌘X / ⌥↑↓ / ⇧⌘K 却作用于藏起的末行);在首行行尾再 → 到下一可见行行首
  const press = (v: EditorView, init: KeyboardEventInit) => runScopeHandlers(v, new KeyboardEvent('keydown', init), 'editor');
  // CodeMirror 的 Mod:mac 为 ⌘,其余为 Ctrl(按 navigator 判定)
  const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? 'metaKey' : 'ctrlKey';
  const firstLineEnd = MD.indexOf('\n');

  it('折叠首行上按 End / 单击占位符右侧 → 光标到首行行尾,不展开;再按 End 不动', () => {
    const v = mdView();
    v.dispatch({ effects: foldEffect.of(range) });
    v.dispatch({ selection: EditorSelection.cursor(1) });
    expect(press(v, { key: 'End' })).toBe(true);
    expect(v.state.selection.main.head).toBe(firstLineEnd);
    expect(folds(v)).toHaveLength(1);
    press(v, { key: 'End' });
    expect(v.state.selection.main.head).toBe(firstLineEnd);
    v.dispatch({ selection: EditorSelection.cursor(1) });
    v.dispatch({ selection: EditorSelection.cursor(range.to), userEvent: 'select.pointer' });
    expect(v.state.selection.main.head).toBe(firstLineEnd);
    expect(folds(v)).toHaveLength(1);
  });

  // 上一修复对所有选择事务都换位:⌘A 选不到折叠到文末那节、查找命中折叠里的文字时选区被拉回首行;多光标 End 只换主光标
  it('全选 / 查找命中 / 多光标 End', () => {
    const doc = '# A\n\npara\n\n# B\n\ntext end';
    const bLine = doc.indexOf('# B');
    const parent = document.body.appendChild(document.createElement('div'));
    const v = new EditorView({ state: EditorState.create({ doc, extensions: [codeEditorBasicSetup, codeEditorTextCommands()] }), parent });
    views.push(v);
    v.dispatch({ effects: foldEffect.of({ from: bLine + 3, to: doc.length }) });
    v.dispatch({ selection: EditorSelection.cursor(bLine + 1) });
    selectAll(v);
    expect([v.state.selection.main.from, v.state.selection.main.to]).toEqual([0, doc.length]);
    const m = new EditorView({ state: EditorState.create({ doc: MD, extensions: [codeEditorBasicSetup, codeEditorTextCommands()] }), parent });
    views.push(m);
    m.dispatch({ effects: foldEffect.of(range) });
    m.dispatch({ selection: EditorSelection.cursor(1) });
    m.dispatch({ selection: EditorSelection.range(range.to - 3, range.to), userEvent: 'select.search' });
    expect([m.state.selection.main.anchor, m.state.selection.main.head]).toEqual([range.to - 3, range.to]);
    // 两节都折叠、两个光标分别在两个标题行按 End → 都到各自首行行尾,都不展开
    const two = '# A\none\n# B\ntwo\n';
    const w = new EditorView({
      state: EditorState.create({ doc: two, extensions: [codeEditorBasicSetup, codeEditorTextCommands(), EditorState.allowMultipleSelections.of(true)] }),
      parent,
    });
    views.push(w);
    const bAt = two.indexOf('# B');
    w.dispatch({ effects: [foldEffect.of({ from: 3, to: bAt - 1 }), foldEffect.of({ from: bAt + 3, to: two.length - 1 })] });
    w.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(bAt + 1)], 0) });
    press(w, { key: 'End' });
    expect(w.state.selection.ranges.map((r) => r.head)).toEqual([3, bAt + 3]);
    expect(folds(w)).toHaveLength(2);
    // 同一行两个光标按 End 后合并(新旧选区下标错开)→ 照样各到首行行尾
    w.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(1), EditorSelection.cursor(bAt + 1)], 0) });
    press(w, { key: 'End' });
    expect(w.state.selection.ranges.map((r) => r.head)).toEqual([3, bAt + 3]);
    expect(folds(w)).toHaveLength(2);
    // ⇧单击 / 拖选到占位符右侧:head 到首行行尾
    m.dispatch({ selection: EditorSelection.cursor(1) });
    m.dispatch({ effects: foldEffect.of(range) });
    m.dispatch({ selection: EditorSelection.range(0, range.to), userEvent: 'select.pointer' });
    expect([m.state.selection.main.anchor, m.state.selection.main.head]).toEqual([0, firstLineEnd]);
  });

  it('首行上 End 后的行命令作用于首行(⌘C 复制的是首行)', () => {
    const v = mdView();
    v.dispatch({ effects: foldEffect.of(range) });
    v.dispatch({ selection: EditorSelection.cursor(1) });
    press(v, { key: 'End' });
    expect(v.state.doc.lineAt(v.state.selection.main.head).text).toBe('# A');
  });

  // 上一修复按「不带 userEvent」才展开:⌘↓ 进文末折叠的节(带 userEvent select)不再展开,打字落进隐藏行;
  // 再上一修复按「起点在折叠首行」不展开:从 `# B` 行 ⌘↓、光标撤销、程序化跳到终点也不展开
  it('⌘↓ / ⌘End 到文末折叠的节(含从其首行出发)、从首行程序化跳到终点 → 展开', () => {
    const doc = '# A\n\npara\n\n# B\n\ntext end';
    const bLine = doc.indexOf('# B');
    for (const [startAt, move] of [
      [0, (v: EditorView) => press(v, { key: 'End', [MOD]: true })],
      [bLine + 1, (v: EditorView) => press(v, { key: 'End', [MOD]: true })],
      [bLine + 1, (v: EditorView) => v.dispatch({ selection: EditorSelection.cursor(v.state.doc.length) })],
    ] as const) {
      const parent = document.body.appendChild(document.createElement('div'));
      const v = new EditorView({ state: EditorState.create({ doc, extensions: [codeEditorBasicSetup, codeEditorTextCommands()] }), parent });
      views.push(v);
      v.dispatch({ effects: foldEffect.of({ from: bLine + 3, to: doc.length }) });
      v.dispatch({ selection: EditorSelection.cursor(startAt) });
      move(v);
      expect([startAt, v.state.selection.main.head, folds(v)]).toEqual([startAt, doc.length, []]);
    }
  });

  // 上一修复按「终点不在文末」区分 ⌘↓ 与 End:折叠到文末的节在首行按 End 被展开
  it('折叠到文末的节:首行上按 End → 首行行尾,不展开', () => {
    const doc = '# A\n\npara\n\n# B\n\ntext end';
    const bLine = doc.indexOf('# B');
    const parent = document.body.appendChild(document.createElement('div'));
    const v = new EditorView({ state: EditorState.create({ doc, extensions: [codeEditorBasicSetup, codeEditorTextCommands()] }), parent });
    views.push(v);
    v.dispatch({ effects: foldEffect.of({ from: bLine + 3, to: doc.length }) });
    v.dispatch({ selection: EditorSelection.cursor(bLine + 1) });
    press(v, { key: 'End' });
    expect(v.state.selection.main.head).toBe(bLine + 3);
    expect(folds(v)).toHaveLength(1);
  });

  it('文中折叠:从首行程序化跳到终点 / 光标撤销回到终点 → 展开', () => {
    const v = mdView();
    v.dispatch({ effects: foldEffect.of(range) });
    v.dispatch({ selection: EditorSelection.cursor(1) });
    v.dispatch({ selection: EditorSelection.cursor(range.to) });
    expect(folds(v)).toEqual([]);
    // 光标在终点 → 回到首行 → 折叠该节 → ⌘U 回到终点
    v.dispatch({ selection: EditorSelection.cursor(1), userEvent: 'select' });
    v.dispatch({ effects: foldEffect.of(range) });
    expect(cursorUndo(v)).toBe(true);
    expect(v.state.selection.main.head).toBe(range.to);
    expect(folds(v)).toEqual([]);
  });

  it('折叠首行上按 End 后再折叠别处 → 光标不动', () => {
    const v = mdView();
    v.dispatch({ effects: foldEffect.of(range) });
    v.dispatch({ selection: EditorSelection.cursor(1) });
    press(v, { key: 'End' });
    const bFrom = MD.indexOf('# B') + 3;
    v.dispatch({ effects: foldEffect.of({ from: bFrom, to: MD.length - 1 }) });
    expect(v.state.selection.main.head).toBe(firstLineEnd);
  });

  it('加折叠时光标在折叠终点(藏起的末行行尾)→ 移到折叠起点', () => {
    const v = mdView();
    v.dispatch({ selection: EditorSelection.cursor(range.to) });
    v.dispatch({ effects: foldEffect.of(range) });
    expect(v.state.selection.main.head).toBe(range.from);
  });
});

// 折叠只按位置映射:⌥↑ / ⌥↓ 与折叠区域交换行后,移来的行被画进占位符(`function b() {…const z = 1;`)或折叠挂到不再是首行的
// `}` 上(VSCode FoldingModel.update 按行重算区域,光标进隐藏行即展开)→ 移动的块或与它交换的行和折叠相交时展开
describe('移动行跨过折叠区域', () => {
  const JS = 'function a() {\n  x();\n}\nfunction b() {\n  baz();\n}\nconst z = 1;';
  const jsView = () => {
    const parent = document.body.appendChild(document.createElement('div'));
    const v = new EditorView({
      state: EditorState.create({ doc: JS, extensions: [codeEditorBasicSetup, javascript(), codeEditorTextCommands()] }),
      parent,
    });
    views.push(v);
    const from = JS.indexOf('{', JS.indexOf('function b')) + 1;
    v.dispatch({ effects: foldEffect.of({ from, to: JS.indexOf('}', from) }) });
    return v;
  };
  const lineStart = (v: EditorView, n: number) => v.state.doc.line(n).from;

  it('折叠后一行上移 / 折叠末行下移 / 折叠前一行下移 / 折叠首行上移 → 展开', () => {
    for (const [line, cmd] of [
      [7, moveLinesUp],
      [6, moveLinesDown],
      [3, moveLinesDown],
      [4, moveLinesUp],
      // 两端在交换里被平移(此前同一事务里的展开按改动前坐标,认不出,残留盖住换行的折叠)
      [4, moveLinesDown],
      [6, moveLinesUp],
    ] as const) {
      const v = jsView();
      expect(folds(v)).toHaveLength(1);
      v.dispatch({ selection: EditorSelection.cursor(lineStart(v, line)) });
      expect(cmd(v)).toBe(true);
      expect([line, folds(v)]).toEqual([line, []]);
    }
  });

  it('不与折叠相交的移动 → 折叠保持', () => {
    const v = jsView();
    v.dispatch({ selection: EditorSelection.cursor(lineStart(v, 1)) });
    moveLinesDown(v);
    expect(folds(v)).toHaveLength(1);
  });
});

// 第 85 轮:CodeMirror 的折叠只按位置映射 —— 在折叠首行行尾(折叠起点)回车,折叠整体被推到新插入的空行上(函数体藏在空行后面);
// 首行改得不再可折叠(注释掉、删掉 `{`)折叠仍在。VSCode 每次改动后重算区域,起始行上没有同起点的区域就丢弃折叠状态。
describe('编辑让折叠的首行不再是该区域的首行 → 展开(VSCode FoldingModel.update)', () => {
  const type = (v: EditorView, key: string) => runScopeHandlers(v, new KeyboardEvent('keydown', { key }), 'editor');

  it('折叠首行行尾回车 → 展开,不把折叠挂到新的空行上', async () => {
    const v = mount([at(1, 14)]);
    await fold();
    expect(folds(v)).toEqual([[1, 6]]);
    type(v, 'Enter');
    expect(v.state.doc.line(2).text.trim()).toBe('');
    expect(folds(v)).toEqual([]);
  });

  it('⌘Enter(在下方插入行)同样', async () => {
    const v = mount([at(1, 3)]);
    await fold();
    await coApp.commands.execute('editor.action.insertLineAfter');
    expect(folds(v)).toEqual([]);
  });

  it('首行注释掉 → 展开', async () => {
    const v = mount([at(1, 3)]);
    await fold();
    await coApp.commands.execute('editor.action.commentLine');
    expect(v.state.doc.line(1).text).toBe('// function a() {');
    expect(folds(v)).toEqual([]);
  });

  it('删掉首行的左括号 → 展开', async () => {
    const v = mount([at(7, 14)]);
    await fold();
    expect(folds(v)).toEqual([[7, 9]]);
    v.dispatch({ changes: { from: at(7, 13), to: at(7, 14) } });
    expect(folds(v)).toEqual([]);
  });

  it('首行上不影响区域的编辑(改名、行内加字)、别处的编辑 → 折叠保留', async () => {
    const v = mount([at(1, 3)]);
    await fold();
    v.dispatch({ changes: { from: at(1, 10), insert: 'bc' } });
    expect(folds(v)).toEqual([[1, 6]]);
    v.dispatch({ changes: { from: v.state.doc.length, insert: '\n// tail' } });
    v.dispatch({ changes: { from: 0, insert: '// head\n' } });
    expect(folds(v)).toEqual([[2, 7]]);
  });
});

// 第 86 轮(上一提交的回归):折叠起点在 `{` 之后,在这一点打字,折叠起点被映射到新文字之后、与重算的区域起点不同 → 被当成过期展开
describe('折叠首行仍可折叠、只是区间变了 → 换成新区间,保持折着', () => {
  it.each([' ', ' // c', 'x'])('在 `{` 后的折叠起点(可见行尾)输入 %j → 折叠保留,新文字看得见', async (insert) => {
    const v = mount([at(1, 14)]);
    await fold();
    v.dispatch({ changes: { from: at(1, 14), insert }, selection: EditorSelection.cursor(at(1, 14) + insert.length) });
    expect(folds(v)).toEqual([[1, 6]]);
    let start = -1;
    foldedRanges(v.state).between(0, v.state.doc.length, (from) => void (start = from));
    expect(start).toBe(at(1, 14) + insert.length);
  });

  // 第 87 轮:起点被推后的折叠仍是「这个区域已折叠」—— 再折叠 / 全部折叠不叠第二个,会话恢复不丢
  it('在折叠起点打过字后:再折叠不叠第二个折叠(没有外层 → 不动),全部折叠不重复加,展开一次即开', async () => {
    const v = mount([at(1, 14)]);
    await fold();
    v.dispatch({ changes: { from: at(1, 14), insert: ' // c' }, selection: EditorSelection.cursor(at(1, 19)) });
    await fold();
    expect(folds(v)).toEqual([[1, 6]]);
    await coApp.commands.execute('editor.foldAll');
    expect(folds(v).filter(([from]) => from === 1)).toEqual([[1, 6]]);
    await coApp.commands.execute('editor.unfoldAll');
    v.dispatch({ selection: EditorSelection.cursor(at(1, 3)) });
    await fold();
    expect(folds(v)).toEqual([[1, 6]]);
    await unfold();
    expect(folds(v)).toEqual([]);
  });

  it('在折叠起点打过字后的折叠(起点在区域起点之后)可按持久化的区间恢复', () => {
    const v = mount([at(1, 14)]);
    v.dispatch({ changes: { from: at(1, 14), insert: 'x' } });
    forceParsing(v, v.state.doc.length, 5000);
    const to = v.state.doc.line(6).from;
    expect(restorableFoldEffects(v.state, [{ from: at(1, 15), to }])).toHaveLength(1);
    expect(restorableFoldEffects(v.state, [{ from: at(1, 15), to: to - 1 }])).toHaveLength(0);
    // 旧版本存下的同一区域两条(区域起点 + 推后的起点)只恢复一个
    expect(restorableFoldEffects(v.state, [{ from: at(1, 14), to }, { from: at(1, 15), to }])).toHaveLength(1);
  });

  it('纯文本(没挂语言,缩进折叠):首行行尾回车 → 展开;首行缩进到与块体同级 → 展开', () => {
    const doc = 'head\n  x\n  y\ntail';
    const make = () => {
      const view = new EditorView({
        parent: document.body.appendChild(document.createElement('div')),
        state: EditorState.create({ doc, extensions: [codeEditorBasicSetup, codeEditorTextCommands(), pickLanguage('a.txt', undefined, '')] }),
      });
      views.push(view);
      view.dispatch({ effects: foldEffect.of({ from: 4, to: 12 }) });
      expect(folds(view)).toEqual([[1, 3]]);
      return view;
    };
    const v = make();
    v.dispatch({ changes: { from: 4, insert: '\n' }, selection: EditorSelection.cursor(5) });
    expect(folds(v)).toEqual([]);
    const w = make();
    w.dispatch({ changes: { from: 0, insert: '  ' } });
    expect(folds(w)).toEqual([]);
  });

  it('区域变短(同一事务里改首行并在块内插入一行顶格语句)→ 折叠换成新区域,后面的行不再藏着', () => {
    const v = new EditorView({
      parent: document.body.appendChild(document.createElement('div')),
      state: EditorState.create({
        doc: 'head\n  x\n  y\n  z\ntail',
        extensions: [codeEditorBasicSetup, codeEditorTextCommands(), pickLanguage('a.txt', undefined, '')],
      }),
    });
    views.push(v);
    v.dispatch({ effects: foldEffect.of({ from: 4, to: 16 }) });
    expect(folds(v)).toEqual([[1, 4]]);
    v.dispatch({ changes: [{ from: 0, insert: 'H' }, { from: 9, insert: 'mid\n' }] });
    expect(folds(v)).toEqual([[1, 2]]);
  });
});

describe('展开:一条显示行上接着几个折叠(if {…} else {…})→ 展开光标所在文档行上开始的那个', () => {
  it('光标在 `} else {` 上 → 展开 else,不是前面的 if', async () => {
    const doc = ['function a() {', '  if (x) {', '    foo();', '  } else {', '    bar();', '  }', '}'].join('\n');
    const v = mount([0]);
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: doc } });
    forceParsing(v, v.state.doc.length, 5000);
    const pos = (line: number, col: number) => v.state.doc.line(line).from + col;
    v.dispatch({ selection: EditorSelection.cursor(pos(3, 2)) });
    await fold();
    v.dispatch({ selection: EditorSelection.cursor(pos(5, 2)) });
    await fold();
    expect(folds(v)).toEqual([
      [2, 4],
      [4, 6],
    ]);
    v.dispatch({ selection: EditorSelection.cursor(pos(4, 5)) });
    await unfold();
    expect(folds(v)).toEqual([[2, 4]]);
  });
});
