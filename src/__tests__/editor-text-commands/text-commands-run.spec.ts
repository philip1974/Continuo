// @vitest-environment jsdom
// BDD: editor-text-commands 第 2 / 3 条 —— 作用于触发窗口活动编辑器组的 CodeMirror 视图、各命令效果、无编辑器静默、
// 按键经注册表分发(CodeMirror 键表不再处理这些键)。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { EditorView, keymap } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldedRanges, forceParsing } from '@codemirror/language';
import { simplifySelection } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { useCommandHotkeys } from '@/plugins/command-palette/useCommandHotkeys';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands } from '@/panels/Editor/codemirror-text-commands';

const views: { tabId: string; view: EditorView }[] = [];

function mount(tabId: string, doc: string, groupId = 'editor', anchor = 0, head = anchor): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(anchor, head),
      extensions: [codeEditorBasicSetup, codeEditorTextCommands(), javascript()],
    }),
    parent,
  });
  // 语法树解析完再测(首次解析只有约 20ms 预算,高负载下没解析完:折叠 / 匹配括号 / 按语法选择偶发不生效)
  forceParsing(view, view.state.doc.length, 5000);
  // 新 tab 成为活动 tab:上一个视图(命令执行后获焦)让出焦点(真实应用里切 tab 时旧编辑器随之隐藏;获焦的视图优先接命令)
  (document.activeElement as HTMLElement | null)?.blur();
  useEditorStore.getState().openTab(createTab(tabId, doc), { groupId });
  useEditorStore.getState().registerView(tabId, view, groupId);
  views.push({ tabId, view });
  return view;
}

const run = (id: string): Promise<void> => coApp.commands.execute(id);
const text = (v: EditorView): string => v.state.doc.toString();
const sel = (v: EditorView): readonly [number, number][] => v.state.selection.ranges.map((r) => [r.from, r.to]);

beforeAll(() => bootCorePlugins());
afterAll(() => shutdownCorePlugins());

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useKeybindingsStore.setState({ overrides: {} });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [
      { id: 'editor', tabIds: [], activeTabId: null },
      { id: 'editor-2', tabIds: [], activeTabId: null },
    ],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});

afterEach(() => {
  cleanup();
  for (const { tabId, view } of views.splice(0)) {
    useEditorStore.getState().unregisterView(tabId, view);
    view.destroy();
  }
  document.body.innerHTML = '';
});

describe('作用于活动编辑器组的活动文本编辑器', () => {
  it('切换行注释 / 块注释', async () => {
    const v = mount('/w/a.js', 'let a = 1;');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('// let a = 1;');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('let a = 1;');
    v.dispatch({ selection: EditorSelection.single(0, 10) });
    await run('editor.action.blockComment');
    expect(text(v)).toBe('/* let a = 1; */');
  });

  it('上移 / 下移行,向上 / 向下复制行,删除行', async () => {
    const v = mount('/w/a.js', 'a\nb\nc', 'editor', 2); // 光标在 b
    await run('editor.action.moveLinesUpAction');
    expect(text(v)).toBe('b\na\nc');
    await run('editor.action.moveLinesDownAction');
    expect(text(v)).toBe('a\nb\nc');
    await run('editor.action.copyLinesDownAction');
    expect(text(v)).toBe('a\nb\nb\nc');
    await run('editor.action.deleteLines');
    expect(text(v)).toBe('a\nb\nc');
    v.dispatch({ selection: EditorSelection.cursor(0) });
    await run('editor.action.copyLinesUpAction');
    expect(text(v)).toBe('a\na\nb\nc');
    expect(sel(v)).toEqual([[0, 0]]);
  });

  it.each([
    // ⌘L 选中末行有内容的 `y`(文件以换行结尾):不与结尾空行对调、不丢结尾换行
    ['x\ny\n', 2, 4],
    ['a\nb', 0, 2],
    ['a\nb\nc', 0, 4],
    ['x\n\n', 2, 3],
  ])('下移行:选区终点在最后一行(含行首)→ 原地不动(VSCode endLineNumber === lineCount):%j [%i, %i]', async (doc, anchor, head) => {
    const v = mount('/w/a.js', doc, 'editor', 0);
    v.dispatch({ selection: EditorSelection.single(anchor, head) });
    await run('editor.action.moveLinesDownAction');
    expect(text(v)).toBe(doc);
    expect(sel(v)).toEqual([[anchor, head]]);
  });

  it('在下方 / 上方插入行(光标落在新行;上方 = 在上一行行尾回车,缩进按上一行算)', async () => {
    const v = mount('/w/a.js', 'x\n  yy', 'editor', 5); // 光标在 yy 中间
    await run('editor.action.insertLineBefore');
    expect(text(v)).toBe('x\n\n  yy');
    expect(sel(v)).toEqual([[2, 2]]);
    v.dispatch({ selection: EditorSelection.cursor(0) });
    await run('editor.action.insertLineAfter');
    expect(text(v)).toBe('x\n\n\n  yy');
    expect(sel(v)).toEqual([[2, 2]]);
  });

  it('在上方插入行(VSCode lineInsertBefore):`}` 行上方缩进到块内;第 1 行上方插无缩进空行', async () => {
    // 测试视图的缩进单位是 CodeMirror 默认 2 空格
    const v = mount('/w/a.js', 'function f() {\n  foo();\n}', 'editor', 24); // 光标在 `}` 行
    await run('editor.action.insertLineBefore');
    expect(text(v)).toBe('function f() {\n  foo();\n  \n}');
    expect(sel(v)).toEqual([[26, 26]]);
    const w = mount('/w/b.js', '    a\nb', 'editor', 5); // 第 1 行行尾
    await run('editor.action.insertLineBefore');
    expect(text(w)).toBe('\n    a\nb');
    expect(sel(w)).toEqual([[0, 0]]);
  });

  it('在上方插入行:多个光标都在第 1 行 → 每个光标各落在一个新空行(VSCode ReplaceCommandWithoutChangingPosition),不合并成一个', async () => {
    const v = mount('/w/a.js', 'abc\nd', 'editor', 0);
    v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(2), EditorSelection.cursor(5)]) });
    await run('editor.action.insertLineBefore');
    expect(text(v)).toBe('\n\nabc\n\nd');
    expect(sel(v)).toEqual([[0, 0], [1, 1], [6, 6]]);
  });

  it('切换块注释:空光标加注释后光标在两个空格之间(VSCode blockCommentCommand);有选区照旧包住选区', async () => {
    const v = mount('/w/a.js', 'foo bar', 'editor', 1);
    await run('editor.action.blockComment');
    expect(text(v)).toBe('f/*  */oo bar');
    expect(sel(v)).toEqual([[4, 4]]);
    await run('editor.action.blockComment'); // 再按一次去掉
    expect(text(v)).toBe('foo bar');
    expect(sel(v)).toEqual([[1, 1]]);
    v.dispatch({ selection: EditorSelection.single(4, 7) });
    await run('editor.action.blockComment');
    expect(text(v)).toBe('foo /* bar */');
  });

  it('光标撤销(⌘U)只还原光标、不撤文字;改过文字后不做事(VSCode cursorUndo)', async () => {
    const v = mount('/w/a.js', 'one\ntwo\nthree', 'editor', 0);
    v.dispatch({ selection: EditorSelection.cursor(7), userEvent: 'select' }); // two 行末
    v.dispatch({ changes: { from: 7, insert: 'XY' }, selection: EditorSelection.cursor(9), userEvent: 'input.type' });
    await run('cursorUndo');
    expect(text(v)).toBe('one\ntwoXY\nthree');
    expect(sel(v)).toEqual([[9, 9]]);
    v.dispatch({ selection: EditorSelection.cursor(2), userEvent: 'select' });
    v.dispatch({ selection: EditorSelection.single(10, 12), userEvent: 'select' });
    await run('cursorUndo');
    expect(sel(v)).toEqual([[2, 2]]);
    await run('cursorUndo');
    expect(sel(v)).toEqual([[9, 9]]);
    await run('cursorUndo'); // 栈到底(再往前是文字修改)
    expect(sel(v)).toEqual([[9, 9]]);
    expect(text(v)).toBe('one\ntwoXY\nthree');
    await run('cursorRedo');
    expect(sel(v)).toEqual([[2, 2]]);
    await run('cursorRedo');
    expect(sel(v)).toEqual([[10, 12]]);
  });

  it('在上方 / 下方添加光标:主光标仍是原光标(Esc 回到它)', async () => {
    // jsdom 无布局:新光标落在哪一列不可测(e2e 测),只看个数与主光标
    const v = mount('/w/a.js', 'aaa\nbbb\nccc', 'editor', 5); // b 行第 1 列
    await run('editor.action.insertCursorBelow');
    expect(sel(v)).toHaveLength(2);
    expect(v.state.selection.main.head).toBe(5);
    await run('editor.action.insertCursorAbove');
    expect(sel(v)).toHaveLength(3);
    expect(v.state.selection.main.head).toBe(5);
    simplifySelection(v);
    expect(sel(v)).toEqual([[5, 5]]);
  });

  it('在上方 / 下方添加光标按逻辑行平移整个选区(VSCode translateUp / translateDown:选区形状不变,按可见列,记住剩余列)', async () => {
    // 有选区:平移锚点与光标两端(不是只在光标端建空光标)
    const v = mount('/w/a.js', 'abcdef\nabcdef\nabcdef', 'editor', 8, 11); // 第 2 行 bcd
    await run('editor.action.insertCursorAbove');
    expect(sel(v)).toEqual([
      [1, 4],
      [8, 11],
    ]);
    expect(v.state.selection.main.from).toBe(8);
    await run('editor.action.insertCursorBelow');
    expect(sel(v)).toEqual([
      [1, 4],
      [8, 11],
      [15, 18],
    ]);
    // 反向选区保持方向
    const r = mount('/w/r.js', 'abcdef\nabcdef', 'editor', 11, 8);
    await run('editor.action.insertCursorAbove');
    expect(r.state.selection.ranges.map((x) => [x.anchor, x.head])).toEqual([
      [4, 1],
      [11, 8],
    ]);
    // 可见列:tab 按 tab stop、全角字符占 2 列;短行之后连按仍回到原来的列(VSCode leftoverVisibleColumns)
    const w = mount('/w/w.js', 'abcdefgh\nab\n\tcd\n中文x\nabcdx', 'editor', 24); // 第 5 行 abcd|x
    await run('editor.action.insertCursorAbove');
    expect(w.state.selection.ranges.map((x) => x.head)).toEqual([18, 24]); // 中文|x
    await run('editor.action.insertCursorAbove');
    expect(w.state.selection.ranges.map((x) => x.head)).toEqual([13, 18, 24]); // \t|cd(tab 占 4 列)
    await run('editor.action.insertCursorAbove');
    expect(w.state.selection.ranges.map((x) => x.head)).toEqual([11, 13, 18, 24]); // ab|(短行)
    await run('editor.action.insertCursorAbove');
    expect(w.state.selection.ranges.map((x) => x.head)).toEqual([4, 11, 13, 18, 24]); // abcd|efgh
    expect(w.state.selection.main.head).toBe(24);
    // 第 1 行再加 → 没有新位置,不处理
    await run('editor.action.insertCursorAbove');
    expect(w.state.selection.ranges).toHaveLength(5);
    // 全角符号 U+FFE0–FFE6(¢ £ ¬ ￣ ¦ ¥ ₩)同样占 2 列(VSCode isFullWidthCharacter)
    const y = mount('/w/y.js', 'ab\n￥￥x\nabcd', 'editor', 11); // 第 3 行 abcd|
    await run('editor.action.insertCursorAbove');
    expect(y.state.selection.ranges.map((x) => x.head)).toEqual([5, 11]); // ￥￥|x
  });

  // 普通 ↑ / ↓ 把目标列记在光标的 goalColumn(像素)里:此前 ⌥⌘↑ 只认自己记的剩余列,短行上的光标加出的新光标落在短行的列
  //(VSCode cursorUp 与 addCursorUp 共用 leftoverVisibleColumns)。反过来新光标也带着 goalColumn,接着按普通 ↑ 不丢剩余列
  it('在上方添加光标沿用普通 ↑ 记下的目标列;新光标带上目标列', async () => {
    const long = 'a'.repeat(20);
    const v = mount('/w/g.js', `${long}\n${long}\nab\n${long}`, 'editor', 0);
    const cw = v.defaultCharacterWidth;
    const shortLine = v.state.doc.line(3);
    // 模拟从第 4 行第 15 列按 ↑ 到短行:光标停在行尾(列 2),goalColumn = 15 列
    v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(shortLine.from + 2, 0, undefined, 15 * cw)]) });
    await run('editor.action.insertCursorAbove');
    const line2 = v.state.doc.line(2);
    expect(v.state.selection.ranges.map((x) => x.head)).toEqual([line2.from + 15, shortLine.from + 2]);
    const fresh = mount('/w/h.js', `${long}\nab\n${long}`, 'editor', 0);
    fresh.dispatch({ selection: EditorSelection.single(fresh.state.doc.line(3).from + 15) });
    await run('editor.action.insertCursorAbove');
    const added = fresh.state.selection.ranges.find((x) => x.head === fresh.state.doc.line(2).from + 2)!;
    expect(added.goalColumn).toBe(15 * fresh.defaultCharacterWidth);
  });

  // goalColumn 是 coordsAtPos − 内容区左缘,含 .cm-line 左内边距(默认 6px):此前按「列 × 字宽」读写,两个方向各偏一列
  it('目标列按光标实际像素换算(含行左内边距)', async () => {
    const long = 'a'.repeat(20);
    const pad = 6;
    const cw = 8;
    const stub = (v: EditorView) => {
      Object.defineProperty(v, 'defaultCharacterWidth', { get: () => cw });
      v.coordsAtPos = (pos: number) => {
        const line = v.state.doc.lineAt(pos);
        const left = pad + (pos - line.from) * cw;
        return { left, right: left, top: 0, bottom: 0 };
      };
    };
    const v = mount('/w/p.js', `${long}\n${long}\nab\n${long}`, 'editor', 0);
    stub(v);
    const shortLine = v.state.doc.line(3);
    v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(shortLine.from + 2, 0, undefined, pad + 15 * cw)]) });
    await run('editor.action.insertCursorAbove');
    expect(v.state.selection.ranges.map((x) => x.head)).toEqual([v.state.doc.line(2).from + 15, shortLine.from + 2]);
    const w = mount('/w/q.js', `${long}\nab\n${long}`, 'editor', 0);
    stub(w);
    w.dispatch({ selection: EditorSelection.single(w.state.doc.line(3).from + 15) });
    await run('editor.action.insertCursorAbove');
    const added = w.state.selection.ranges.find((x) => x.head === w.state.doc.line(2).from + 2)!;
    expect(added.goalColumn).toBe(pad + 15 * cw);
  });

  // 自动换行:goalColumn 相对光标所在的视觉行。此前按逻辑行首起算,续行上加出的光标带着超出行宽的目标列,再按 ↓ 跑到远处
  it('自动换行续行上:目标列从视觉行起点算', async () => {
    const pad = 6;
    const cw = 8;
    const wrap = 71;
    const v = mount('/w/wr.js', `${'a'.repeat(90)}\n${'b'.repeat(75)}\n${'c'.repeat(90)}`, 'editor', 0);
    Object.defineProperty(v, 'defaultCharacterWidth', { get: () => cw });
    const col = (pos: number) => pos - v.state.doc.lineAt(pos).from;
    v.moveToLineBoundary = (start, forward, includeWrap) => {
      const line = v.state.doc.lineAt(start.head);
      if (forward || !includeWrap) return EditorSelection.cursor(forward ? line.to : line.from);
      return EditorSelection.cursor(col(start.head) >= wrap ? line.from + wrap : line.from);
    };
    v.coordsAtPos = (pos: number) => {
      const left = pad + (col(pos) >= wrap ? col(pos) - wrap : col(pos)) * cw;
      return { left, right: left, top: 0, bottom: 0 };
    };
    v.dispatch({ selection: EditorSelection.single(v.state.doc.line(1).to) });
    await run('editor.action.insertCursorBelow');
    const added = v.state.selection.ranges.find((x) => x.head === v.state.doc.line(2).to)!;
    expect(added.goalColumn).toBe(pad + (90 - wrap) * cw);
  });

  it('光标正好在折行点上(属于上一视觉行行尾,assoc -1):按它所在的视觉行算', async () => {
    const pad = 6;
    const cw = 8;
    const wrap = 41;
    const v = mount('/w/wa.js', `${'a'.repeat(55)}\n${'b'.repeat(40)} ${'c'.repeat(50)}\n${'d'.repeat(100)}`, 'editor', 0);
    Object.defineProperty(v, 'defaultCharacterWidth', { get: () => cw });
    const col = (pos: number) => pos - v.state.doc.lineAt(pos).from;
    const onSecond = (pos: number, assoc: number) => v.state.doc.lineAt(pos).number === 2 && (col(pos) > wrap || (col(pos) === wrap && assoc >= 0));
    v.moveToLineBoundary = (start, forward, includeWrap) => {
      const line = v.state.doc.lineAt(start.head);
      if (forward || !includeWrap) return EditorSelection.cursor(forward ? line.to : line.from);
      return EditorSelection.cursor(onSecond(start.head, start.assoc) ? line.from + wrap : line.from);
    };
    v.coordsAtPos = (pos: number, side = 1) => {
      const left = pad + (onSecond(pos, side) ? col(pos) - wrap : col(pos)) * cw;
      return { left, right: left, top: 0, bottom: 0 };
    };
    const l2 = v.state.doc.line(2);
    v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(l2.from + wrap, -1, undefined, pad + 55 * cw)]) });
    await run('editor.action.insertCursorBelow');
    expect(v.state.selection.ranges.map((x) => x.head)).toEqual([l2.from + wrap, v.state.doc.line(3).from + 55]);
  });

  // 全角字形实际宽(约 1em)不等于 2 × 字宽:剩余列按像素算时每个全角字少算约 0.3 列,逐字累积偏右
  it('短行是全角字:剩余列按可见列算,不按字形像素', async () => {
    const pad = 6;
    const cw = 8;
    const v = mount('/w/c.js', `${'a'.repeat(40)}\n中文中文\n${'a'.repeat(40)}`, 'editor', 0);
    Object.defineProperty(v, 'defaultCharacterWidth', { get: () => cw });
    v.coordsAtPos = (pos: number) => {
      const line = v.state.doc.lineAt(pos);
      const left = pad + (pos - line.from) * (line.number === 2 ? 13 : cw);
      return { left, right: left, top: 0, bottom: 0 };
    };
    const short = v.state.doc.line(2);
    v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(short.to, 0, undefined, pad + 20 * cw)]) });
    await run('editor.action.insertCursorBelow');
    expect(v.state.selection.ranges.map((x) => x.head)).toEqual([short.to, v.state.doc.line(3).from + 20]);
  });

  it('缩进 / 减少缩进', async () => {
    const v = mount('/w/a.js', 'a', 'editor', 1);
    await run('editor.action.indentLines');
    expect(text(v)).toBe('  a');
    await run('editor.action.outdentLines');
    expect(text(v)).toBe('a');
  });

  it('添加下一个匹配到选区 / 选择所有匹配(空选区先取光标处单词)', async () => {
    const v = mount('/w/a.js', 'foo bar foo foo', 'editor', 1);
    await run('editor.action.addSelectionToNextFindMatch');
    expect(sel(v)).toEqual([[0, 3]]);
    await run('editor.action.addSelectionToNextFindMatch');
    expect(sel(v)).toEqual([
      [0, 3],
      [8, 11],
    ]);
    v.dispatch({ selection: EditorSelection.cursor(1) });
    await run('editor.action.selectHighlights');
    expect(sel(v)).toHaveLength(3);
  });

  it('⌘D 经注册表走分片搜索:大文档里按键当下不扫完整篇,之后的宏任务里扫完再加选区(第 6 条)', async () => {
    const doc = `needle ${'lorem ipsum '.repeat(20_000)}needle`;
    const v = mount('/w/big.log', doc, 'editor', 0, 6);
    // 时钟每读一次前进 100ms:每个时间片只扫一块就让出
    let clock = 0;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 100));
    try {
      await run('editor.action.addSelectionToNextFindMatch');
      expect(sel(v)).toEqual([[0, 6]]);
      await vi.waitFor(() => expect(sel(v)).toEqual([[0, 6], [doc.length - 6, doc.length]]));
    } finally {
      now.mockRestore();
    }
  });

  it('选中行(连按向下扩展),撤销光标', async () => {
    const v = mount('/w/a.js', 'one\ntwo\nthree', 'editor', 1);
    await run('expandLineSelection');
    expect(sel(v)).toEqual([[0, 4]]);
    await run('expandLineSelection');
    expect(sel(v)).toEqual([[0, 8]]);
    v.dispatch({ selection: EditorSelection.cursor(9) }); // three 中间
    await run('expandLineSelection');
    expect(sel(v)).toEqual([[8, 13]]); // 末行:到文档末尾
    await run('cursorUndo');
    expect(sel(v)).toEqual([[9, 9]]);
  });

  it('折叠 / 展开 / 全部折叠 / 全部展开,跳到匹配括号', async () => {
    const v = mount('/w/a.js', 'function f() {\n  return 1;\n}\n', 'editor', 14);
    await run('editor.fold');
    expect(foldedRanges(v.state).size).toBe(1);
    await run('editor.unfold');
    expect(foldedRanges(v.state).size).toBe(0);
    await run('editor.foldAll');
    expect(foldedRanges(v.state).size).toBe(1);
    await run('editor.unfoldAll');
    expect(foldedRanges(v.state).size).toBe(0);
    v.dispatch({ selection: EditorSelection.cursor(13) }); // `{` 前
    await run('editor.action.jumpToBracket');
    expect(v.state.selection.main.head).toBe(27); // 匹配的 `}` 起点(VSCode jumpToBracket)
  });

  it('多个编辑器组:作用于活动组的视图,不动另一组', async () => {
    const a = mount('/w/a.js', 'a');
    const b = mount('/w/b.js', 'b', 'editor-2');
    useEditorStore.setState({ activeGroupId: 'editor-2' });
    await run('editor.action.commentLine');
    expect(text(a)).toBe('a');
    expect(text(b)).toBe('// b');
  });

  it('没有文本编辑器 → 静默(不抛、不改动)', async () => {
    await expect(run('editor.action.commentLine')).resolves.toBeUndefined();
    await expect(run('editor.foldAll')).resolves.toBeUndefined();
  });
});

describe('按键经注册表分发(Windows / Linux:mod = Ctrl)', () => {
  const press = (target: EventTarget, init: KeyboardEventInit): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(e);
    return e;
  };

  it('CodeMirror 键表不再处理这些键(交给注册表分发);撤销等其它键照旧', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new EditorView({ state: EditorState.create({ doc: 'a\nb', extensions: codeEditorBasicSetup }), parent });
    try {
      for (const init of [
        { key: '/', code: 'Slash', keyCode: 191, ctrlKey: true },
        { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38, altKey: true },
        { key: 'l', code: 'KeyL', keyCode: 76, altKey: true },
        { key: 'd', code: 'KeyD', keyCode: 68, ctrlKey: true },
        { key: 'Enter', code: 'Enter', keyCode: 13, ctrlKey: true },
        { key: ']', code: 'BracketRight', keyCode: 221, ctrlKey: true },
        { key: 'u', code: 'KeyU', keyCode: 85, ctrlKey: true },
        { key: '[', code: 'BracketLeft', keyCode: 219, ctrlKey: true, shiftKey: true },
      ]) {
        expect(press(view.contentDOM, init).defaultPrevented, JSON.stringify(init)).toBe(false);
      }
      expect(press(view.contentDOM, { key: 'z', code: 'KeyZ', keyCode: 90, ctrlKey: true }).defaultPrevented).toBe(true);
      const bindings = EditorState.create({ extensions: codeEditorBasicSetup }).facet(keymap).flat();
      expect(bindings.some((b) => b.key === 'Mod-z')).toBe(true);
    } finally {
      view.destroy();
    }
  });

  it('编辑器正文里按 Ctrl+/ → 切换注释;改键后新键生效、旧键失效', () => {
    renderHook(() => useCommandHotkeys(coApp.commands));
    const v = mount('/w/a.js', 'x');
    press(v.contentDOM, { key: '/', code: 'Slash', keyCode: 191, ctrlKey: true });
    expect(text(v)).toBe('// x');

    cleanup();
    useKeybindingsStore.setState({ overrides: { 'editor.action.commentLine': 'mod+shift+7' } });
    renderHook(() => useCommandHotkeys(coApp.commands));
    press(v.contentDOM, { key: '/', code: 'Slash', keyCode: 191, ctrlKey: true });
    expect(text(v)).toBe('// x');
    press(v.contentDOM, { key: '&', code: 'Digit7', keyCode: 55, ctrlKey: true, shiftKey: true });
    expect(text(v)).toBe('x');
  });

  it('Milkdown 代码块里的 CodeMirror(非 CodeEditor)按 Ctrl+/ → 不动', () => {
    renderHook(() => useCommandHotkeys(coApp.commands));
    const pm = document.createElement('div');
    pm.className = 'ProseMirror';
    document.body.appendChild(pm);
    const block = new EditorView({ state: EditorState.create({ doc: 'x', extensions: [javascript()] }), parent: pm });
    const editor = mount('/w/a.js', 'y');
    try {
      press(block.contentDOM, { key: '/', code: 'Slash', keyCode: 191, ctrlKey: true });
      expect(block.state.doc.toString()).toBe('x');
      expect(text(editor)).toBe('y');
    } finally {
      block.destroy();
    }
  });
});
