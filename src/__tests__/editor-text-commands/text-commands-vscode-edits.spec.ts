// @vitest-environment jsdom
// BDD: editor-text-commands 第 6 条 —— 在下方插入行(⌘Enter)不删正文、删除行(⇧⌘K)保留原列、转到括号(⇧⌘\)落点、只有块注释的语言里
// 切换行注释(⌘/)的光标落点,均照 VSCode。经命令注册表在真实 EditorView(codeEditorBasicSetup)上执行。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { markdownCodeBlockTheme } from '@/panels/Editor/code-editor-theme';
import { EditorSelection, EditorState, StateEffect, type Extension, type SelectionRange } from '@codemirror/state';
import { StreamLanguage, forceParsing, indentUnit } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { json } from '@codemirror/lang-json';
import { yaml } from '@codemirror/lang-yaml';
import { markdown } from '@codemirror/lang-markdown';
import { undo } from '@codemirror/commands';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, pickLanguage } from '@/panels/Editor/CodeEditor';
import { codeEditorTextCommands, jumpToBracket } from '@/panels/Editor/codemirror-text-commands';
import { cpuMs } from '../_helpers/cpu-time';

/** 10 万字符里转到括号一次的 CPU 时间上限。 */
const BRACKET_CPU_BUDGET_MS = 50;

const views: { tabId: string; view: EditorView }[] = [];

function mount(doc: string, ranges: readonly SelectionRange[], lang: Extension = javascript(), tabId = '/w/a.js'): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(ranges),
      extensions: [codeEditorBasicSetup, codeEditorTextCommands(), lang, EditorState.allowMultipleSelections.of(true)],
    }),
    parent,
  });
  forceParsing(view, view.state.doc.length, 5000);
  // 新 tab 成为活动 tab:上一个视图(命令执行后获焦)让出焦点(真实应用里切 tab 时旧编辑器随之隐藏;获焦的视图优先接命令)
  (document.activeElement as HTMLElement | null)?.blur();
  useEditorStore.getState().openTab(createTab(tabId, doc), { groupId: 'editor' });
  useEditorStore.getState().registerView(tabId, view, 'editor');
  views.push({ tabId, view });
  return view;
}

const cur = (pos: number): SelectionRange => EditorSelection.cursor(pos);
const range = (anchor: number, head: number): SelectionRange => EditorSelection.range(anchor, head);
const run = (id: string): Promise<void> => coApp.commands.execute(id);
const text = (v: EditorView): string => v.state.doc.toString();
const sel = (v: EditorView): readonly [number, number][] => v.state.selection.ranges.map((r) => [r.anchor, r.head]);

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
  for (const { tabId, view } of views.splice(0)) {
    useEditorStore.getState().unregisterView(tabId, view);
    view.destroy();
  }
  document.body.innerHTML = '';
});

describe('在下方插入行(⌘Enter;VSCode lineInsertAfter):在光标端所在行行尾回车,不删内容', () => {
  it('从空行选到下一行中间:在光标端那一行(foo 行)下方插入,foo 不被删', async () => {
    const v = mount('\nfoo();\nbar();', [range(0, 3)]); // 光标在空行,⇧↓ ⇧→ ⇧→
    await run('editor.action.insertLineAfter');
    expect(text(v)).toBe('\nfoo();\n\nbar();');
    expect(sel(v)).toEqual([[8, 8]]);
  });

  it('首行只有空白、选区到末行行首:不把整段替换掉,只在末行下方插一行', async () => {
    const v = mount('    \nfoo();\nbar();', [range(2, 12)]);
    await run('editor.action.insertLineAfter');
    expect(text(v)).toBe('    \nfoo();\nbar();\n');
    expect(sel(v)).toEqual([[19, 19]]);
  });

  it('反向选区按光标端(起点所在行)插入;多光标各自插入', async () => {
    const v = mount('a\nb\nc', [range(4, 0)]);
    await run('editor.action.insertLineAfter');
    expect(text(v)).toBe('a\n\nb\nc');
    expect(sel(v)).toEqual([[2, 2]]);
    const w = mount('a\nb\nc', [cur(1), cur(4)], javascript(), '/w/b.js');
    await run('editor.action.insertLineAfter');
    expect(text(w)).toBe('a\n\nb\nc\n');
    expect(sel(w)).toEqual([[2, 2], [7, 7]]);
  });

  it('新行缩进按语言规则(块内缩进)', async () => {
    const v = mount('function f() {\n  foo();\n}', [cur(3)]);
    await run('editor.action.insertLineAfter');
    expect(text(v)).toBe('function f() {\n  \n  foo();\n}');
    expect(sel(v)).toEqual([[17, 17]]);
  });
});

describe('删除行(⇧⌘K;VSCode DeleteLinesAction):光标保留原来的列', () => {
  it('删最后一行:光标落到上一行同一列(不是行尾)', async () => {
    const v = mount('abcdef\nxy', [cur(8)]); // x|y
    await run('editor.action.deleteLines');
    expect(text(v)).toBe('abcdef');
    expect(sel(v)).toEqual([[1, 1]]);
  });

  it('删中间行:光标落在下一行同一列;列超出行长取行尾', async () => {
    const v = mount('aaaa\nbbbb\ncccc', [cur(8)]);
    await run('editor.action.deleteLines');
    expect(text(v)).toBe('aaaa\ncccc');
    expect(sel(v)).toEqual([[8, 8]]);
    const w = mount('aaaa\nbbbbbb\nc', [cur(11)], javascript(), '/w/b.js');
    await run('editor.action.deleteLines');
    expect(text(w)).toBe('aaaa\nc');
    expect(sel(w)).toEqual([[6, 6]]);
  });

  it('沿用的列落在下一行的 emoji 中间 → 退到 emoji 之前(VSCode validatePosition;否则之后输入拆出孤立代理)', async () => {
    const v = mount('ab\n😀x', [cur(1)]);
    await run('editor.action.deleteLines');
    expect(text(v)).toBe('😀x');
    expect(sel(v)).toEqual([[0, 0]]);
  });

  it('多光标:各删所在行,光标按删除后的行号各保留列', async () => {
    const v = mount('l1\nl2\nl3\nl4\nl5', [cur(4), cur(11)]);
    await run('editor.action.deleteLines');
    expect(text(v)).toBe('l1\nl3\nl5');
    expect(sel(v)).toEqual([[4, 4], [8, 8]]);
  });

  it('跨行选区删所跨各行(止于下一行行首不含该行),光标取光标端的列;空文档不动', async () => {
    const v = mount('abc\ndef\nghi', [range(1, 6)]);
    await run('editor.action.deleteLines');
    expect(text(v)).toBe('ghi');
    expect(sel(v)).toEqual([[2, 2]]);
    const w = mount('a\nb\nc', [range(0, 2)], javascript(), '/w/b.js');
    await run('editor.action.deleteLines');
    expect(text(w)).toBe('b\nc');
    const e = mount('', [cur(0)], javascript(), '/w/c.js');
    await run('editor.action.deleteLines');
    expect(text(e)).toBe('');
  });
});

describe('转到括号(⇧⌘\\;VSCode jumpToBracket):落在另一个括号的起点,不贴着括号时跳到外层右括号', () => {
  it('贴着左括号 → 右括号起点;贴着右括号 → 左括号起点', async () => {
    const v = mount('f(a, b)', [cur(1)]);
    await run('editor.action.jumpToBracket');
    expect(sel(v)).toEqual([[6, 6]]); // f(a, b|)
    await run('editor.action.jumpToBracket');
    expect(sel(v)).toEqual([[1, 1]]); // f|(a, b)
    v.dispatch({ selection: EditorSelection.cursor(7) }); // f(a, b)|
    await run('editor.action.jumpToBracket');
    expect(sel(v)).toEqual([[1, 1]]);
  });

  it('空括号对 `(|)` → 左括号起点;多行块 `{` 前 → `}` 前', async () => {
    const v = mount('()', [cur(1)]);
    await run('editor.action.jumpToBracket');
    expect(sel(v)).toEqual([[0, 0]]);
    const w = mount('function f() {\n  return 1;\n}\n', [cur(13)], javascript(), '/w/b.js');
    await run('editor.action.jumpToBracket');
    expect(sel(w)).toEqual([[27, 27]]);
  });

  it('不贴着括号:跳到包住它的最内层右括号起点(跳过中间配好对的括号)', async () => {
    const v = mount('{ x; }', [cur(3)]); // { x|; }
    await run('editor.action.jumpToBracket');
    expect(sel(v)).toEqual([[5, 5]]);
    const w = mount('{ (a) [b] x }', [cur(11)], javascript(), '/w/b.js');
    await run('editor.action.jumpToBracket');
    expect(sel(w)).toEqual([[12, 12]]);
  });

  it('不在任何括号里:跳到其后第一个括号;没有括号 → 选区收成起点处的光标;多光标各自跳', async () => {
    const v = mount('a b (c)', [cur(0)]);
    await run('editor.action.jumpToBracket');
    expect(sel(v)).toEqual([[4, 4]]);
    const w = mount('abc def', [range(1, 5)], javascript(), '/w/b.js');
    await run('editor.action.jumpToBracket');
    expect(sel(w)).toEqual([[1, 1]]);
    const m = mount('(a)\n[b]', [cur(0), cur(4)], javascript(), '/w/c.js');
    await run('editor.action.jumpToBracket');
    expect(sel(m)).toEqual([[2, 2], [6, 6]]);
  });

  it('字符串 / 注释里的括号不算(VSCode 括号对按 token 排除):贴着字符串里的括号按不贴着处理', async () => {
    // x = "(" + y + ")"; 光标在第一个字符串的 ( 之后 → 不跳到另一个字符串的 ),也没有外层括号 → 其后第一个代码括号:没有 → 原地
    const v = mount('x = "(" + y + ")";', [cur(6)]);
    await run('editor.action.jumpToBracket');
    expect(sel(v)).toEqual([[6, 6]]);
    // 外层括号配对跳过字符串里的右括号:f(")", |a) → f(")", a|)
    const w = mount('f(")", a)', [cur(6)], javascript(), '/w/b.js');
    await run('editor.action.jumpToBracket');
    expect(sel(w)).toEqual([[8, 8]]);
    // 其后第一个括号跳过注释里的:g(); // (⏎(y) 在 ; 后 → 第二行的 (
    const c = mount('g(); // (\n(y)', [cur(4)], javascript(), '/w/c.js');
    await run('editor.action.jumpToBracket');
    expect(sel(c)).toEqual([[10, 10]]);
  });

  it('模板字符串 ${} 里的代码括号照常配对', async () => {
    const v = mount('`a ${f(x)} (`', [cur(6)]);
    await run('editor.action.jumpToBracket');
    expect(sel(v)).toEqual([[8, 8]]);
  });

  it('旧式模式(StreamLanguage)按高亮标签跳过字符串 / 注释里的括号', async () => {
    const mini = StreamLanguage.define({
      token(stream) {
        if (stream.match(/^"[^"]*"/)) return 'string';
        if (stream.match(/^#.*/)) return 'comment';
        stream.next();
        return null;
      },
    });
    const v = mount('f(")" a) # )', [cur(2)], mini, '/w/a.x');
    await run('editor.action.jumpToBracket');
    expect(sel(v)).toEqual([[7, 7]]);
  });

  it('高亮规则看上下文时按节点实例判断:YAML 先遇到带引号的键,值里的括号仍不算(同一进程先后两个文档)', async () => {
    const a = '"k": 1\nv: "("\nx: 1\nw: ")"';
    const va = mount(a, [cur(a.indexOf('x: 1') + 3)], yaml(), '/w/a.yaml');
    await run('editor.action.jumpToBracket');
    const b = 'v: "("\nx: 1\nw: ")"';
    const vb = mount(b, [cur(b.indexOf('x: 1') + 3)], yaml(), '/w/b.yaml');
    await run('editor.action.jumpToBracket');
    expect(sel(va)).toEqual([[a.indexOf('x: 1') + 3, a.indexOf('x: 1') + 3]]); // 没有代码括号 → 原地
    expect(sel(vb)).toEqual([[b.indexOf('x: 1') + 3, b.indexOf('x: 1') + 3]]);
  });

  it('JSON 带引号的键、Markdown 行内代码里的括号不算', async () => {
    const j = '{"f(": 1, "g)": 2}';
    const v = mount(j, [cur(j.indexOf('1') + 1)], json(), '/w/a.json');
    await run('editor.action.jumpToBracket');
    expect(sel(v)).toEqual([[j.length - 1, j.length - 1]]);
    const m = 'a (b `)` cd) e';
    const w = mount(m, [cur(m.indexOf('cd') + 1)], markdown(), '/w/a.md');
    await run('editor.action.jumpToBracket');
    expect(sel(w)).toEqual([[m.indexOf(') e'), m.indexOf(') e')]]);
  });

  it('不同类括号交错 `x( [ ) ]`:照 VSCode 括号 AST(右括号闭合外层同类左括号,中间的 [ 未闭合)贴着 [ 时跳到 )', async () => {
    const doc = 'x( [ ) ]';
    const v = mount(doc, [cur(doc.indexOf('['))]);
    await run('editor.action.jumpToBracket');
    expect(sel(v)).toEqual([[doc.indexOf(')'), doc.indexOf(')')]]);
  });

  it(`高亮规则看上下文的语言也不卡:10 万字符 YAML(带引号的键与值、含括号)转到括号 < ${BRACKET_CPU_BUDGET_MS}ms`, () => {
    const line = '"k(": "v)"\n';
    const doc = line.repeat(Math.ceil(100_000 / line.length));
    jumpToBracket(mount(doc, [cur(doc.length >> 2)], yaml(), '/w/warm.yaml')); // 预热(首次调用含 JIT 编译,冷启动约 40ms)
    const v = mount(doc, [cur(doc.length >> 1)], yaml(), '/w/big.yaml');
    expect(cpuMs(() => jumpToBracket(v))).toBeLessThan(BRACKET_CPU_BUDGET_MS);
    expect(sel(v)).toEqual([[doc.length >> 1, doc.length >> 1]]);
  });

  it(`大文件最坏情况不卡:10 万字符未配对的左括号 < ${BRACKET_CPU_BUDGET_MS}ms`, () => {
    const v = mount('(a'.repeat(50_000), [cur(100_000)]);
    const w = mount('(a'.repeat(50_000), [cur(50_001)], javascript(), '/w/b.js');
    // 预热(同上:首次调用含 JIT 编译;单独跑本用例时冷启动即超上限)
    jumpToBracket(mount('(a'.repeat(50_000), [cur(100_000)], javascript(), '/w/warm.js'));
    expect(cpuMs(() => jumpToBracket(v))).toBeLessThan(BRACKET_CPU_BUDGET_MS);
    expect(cpuMs(() => jumpToBracket(w))).toBeLessThan(BRACKET_CPU_BUDGET_MS);
    expect(sel(v)).toEqual([[100_000, 100_000]]);
    expect(sel(w)).toEqual([[50_002, 50_002]]); // 其后第一个括号(未配对的左括号)
  });
});

// 光标 / 选区在已有的块注释里:去掉它(VSCode blockCommentCommand _createOperationsForBlockComment / lineCommentCommand
// _attemptRemoveBlockComment 在首末行找符号)。此前交给 CodeMirror:它只认紧贴选区两端的符号,其余再套一层,内层 `*/` 把外层提前结束
describe('块注释里切换注释:去掉包住它的注释,不再套一层', () => {
  it.each([
    ['/* abc */', [cur(4)], 'abc'],
    ['/* abc */', [cur(3)], 'abc'],
    ['/* abc */', [range(4, 5)], 'abc'],
    ['x /* foo bar */ y', [range(5, 8)], 'x foo bar y'],
    ['/* a */ x /* b */', [cur(4), cur(15)], 'a x b'],
    ['/* abc */', [cur(4), cur(5)], 'abc'],
  ])('⇧⌥A %j %j → %j', async (doc, ranges, want) => {
    const v = mount(doc, ranges);
    await run('editor.action.blockComment');
    expect(text(v)).toBe(want);
  });

  it.each([
    ['/* abc */', [cur(4)], [[0, 3]]],
    ['/* abc */', [range(4, 5)], [[0, 3]]],
    ['x /* abc */', [cur(2)], [[2, 5]]],
    ['/* a */ x /* b */', [cur(4), cur(15)], [[0, 1], [4, 5]]],
  ])('⇧⌥A 去注释后选中原注释里的内容(VSCode computeCursorState):%j %j → %j', async (doc, ranges, want) => {
    const v = mount(doc, ranges);
    await run('editor.action.blockComment');
    expect(sel(v)).toEqual(want);
  });

  it('两个符号之间夹着结束符号(选区跨两段注释)→ 照旧包住选区加一层(VSCode 同)', async () => {
    const v = mount('/* a */ b /* c */', [range(5, 12)]);
    await run('editor.action.blockComment');
    expect(text(v)).toBe('/* a /* */ b /* */ c */');
  });

  it.each([
    ['/* a */ b', css(), '/w/a.css', 'a b'],
    ['a {} /* x */', css(), '/w/b.css', 'a {} x'],
    ['<!-- a --> b', html(), '/w/a.html', 'a b'],
  ])('⌘/ 只有块注释的语言:%j(行内已有一段注释)→ 去掉它', async (doc, lang, tab, want) => {
    const v = mount(doc, [cur(1)], lang, tab);
    await run('editor.action.commentLine');
    expect(text(v)).toBe(want);
  });

  // 选区止于下一行行首时不含该行(VSCode 先把终点挪到上一行行尾再找符号):此前去掉了下一行(没选中)的注释
  it.each([
    ['a {}\nb {} /* x */\n', css(), '/w/c.css', '/* a {} */\nb {} /* x */\n'],
    ['<a></a>\n<b></b> <!-- x -->\n', html(), '/w/c.html', '<!-- <a></a> -->\n<b></b> <!-- x -->\n'],
  ])('⌘/ 选中整行(止于下一行行首)、下一行有注释:%j → 只注释选中的行', async (doc, lang, tab, want) => {
    const v = mount(doc, [range(0, doc.indexOf('\n') + 1)], lang, tab);
    await run('editor.action.commentLine');
    expect(text(v)).toBe(want);
  });
});

// 第 82 轮:按行加块注释的符号按行首的语言取(VSCode _executeBlockComment 只取一次),此前交给 CodeMirror blockComment 在首个
// 非空白字符处重取 —— JSX 子节点里以 `{表达式}` 开头的行拿到 JS 的 `/* */`(成了会渲染出来的文字,再按一次又套一层)
describe('⌘/ 按行加块注释:符号按行首的语言', () => {
  it('JSX 子节点里以 {表达式} 开头的行 → {/* … */},再按一次还原', async () => {
    const doc = 'const a = <div>\n  {ok && <B/>}\n</div>;';
    const v = mount(doc, [cur(doc.indexOf('}') + 1)], javascript({ jsx: true }), '/w/a.jsx');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('const a = <div>\n  {/* {ok && <B/>} */}\n</div>;');
    await run('editor.action.commentLine');
    expect(text(v)).toBe(doc);
  });

  it('JSX 多行选区首行是 {表达式}', async () => {
    const doc = 'const a = <div>\n  {ok && <B/>}\n  <A/>\n</div>;';
    const v = mount(doc, [range(doc.indexOf('{'), doc.indexOf('<A/>') + 4)], javascript({ jsx: true }), '/w/b.jsx');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('const a = <div>\n  {/* {ok && <B/>}\n  <A/> */}\n</div>;');
  });

  // lang-vue 模板里的文本位置(缩进行的行首空白)取不到注释符:退到该行首个非空白处取
  it('.vue 模板里有缩进的行 → <!-- … -->(此前无反应)', async () => {
    const doc = '<template>\n  <p>x</p>\n</template>\n';
    await languageDescriptionFor('a.vue', '')?.load();
    const v = mount(doc, [cur(doc.indexOf('x'))], pickLanguage('a.vue', undefined, ''), '/w/a.vue');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('<template>\n  <!-- <p>x</p> -->\n</template>\n');
    await run('editor.action.commentLine');
    expect(text(v)).toBe(doc);
  });

  // JSX 开标签里的行(属性 / {...展开})是 JS:VSCode meta.tag.attributes 映射回 javascriptreact → 行注释;`{/* */}` 在属性位置是语法错误
  it.each([
    ['const a = <C\n  p="1"\n  {...q}\n/>;', '{...q}', 'const a = <C\n  p="1"\n  // {...q}\n/>;'],
    ['const a = <div\n  id="x"\n>y</div>;', 'id=', 'const a = <div\n  // id="x"\n>y</div>;'],
  ])('JSX 开标签里的属性行 → 行注释,再按一次还原:%j', async (doc, at, want) => {
    const v = mount(doc, [cur(doc.indexOf(at) + 2)], javascript({ jsx: true }), '/w/c.jsx');
    await run('editor.action.commentLine');
    expect(text(v)).toBe(want);
    await run('editor.action.commentLine');
    expect(text(v)).toBe(doc);
  });

  it.each([
    ['<template>\ntop\n</template>\n', 'top', '<template>\n<!-- top -->\n</template>\n'],
    ['<template>\n  <p>\n    text\n  </p>\n</template>\n', 'text', '<template>\n  <p>\n    <!-- text -->\n  </p>\n</template>\n'],
    ['<template>\n  {{ a }}\n</template>\n', '{{', '<template>\n  <!-- {{ a }} -->\n</template>\n'],
    ['<template>\n  hi <b>x</b>\n</template>\n', 'hi', '<template>\n  <!-- hi <b>x</b> -->\n</template>\n'],
  ])('.vue 模板里的文字 / 插值行同样(行上取不到注释符 → 沿外层节点取):%j', async (doc, at, want) => {
    await languageDescriptionFor('a.vue', '')?.load();
    const v = mount(doc, [cur(doc.indexOf(at))], pickLanguage('a.vue', undefined, ''), '/w/b.vue');
    await run('editor.action.commentLine');
    expect(text(v)).toBe(want);
    await run('editor.action.commentLine');
    expect(text(v)).toBe(doc);
  });

  // 结束符 /> 一起被注释后标签不再闭合(行首最内层是 JSXBuiltin,外层才是标签):再按一次照样按 // 去掉
  it('JSX 标签里连同 /> 一起注释,再按一次还原', async () => {
    const doc = 'const a = (\n  <div\n    id="x"\n  />\n);';
    const v = mount(doc, [range(doc.indexOf('id='), doc.indexOf('/>') + 2)], javascript({ jsx: true }), '/w/d.jsx');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('const a = (\n  <div\n  //   id="x"\n  // />\n);');
    await run('editor.action.commentLine');
    expect(text(v)).toBe(doc);
  });

  // 没挂解析器的外语言块(pug 模板、自定义块里的 JSON):不沿外层取到 HTML 注释符,照旧不动
  it.each([
    ['<template lang="pug">\ndiv\n  p hello\n</template>\n', 'hello'],
    ['<i18n>\n{\n  "a": 1\n}\n</i18n>\n', '"a"'],
  ])('.vue 里内容是别的语言的块不加 HTML 注释:%j', async (doc, at) => {
    await languageDescriptionFor('a.vue', '')?.load();
    const v = mount(doc, [cur(doc.indexOf(at))], pickLanguage('a.vue', undefined, ''), '/w/c.vue');
    await run('editor.action.commentLine');
    expect(text(v)).toBe(doc);
  });

  // 顶层块之间的空行 / 文字是 SFC 的 HTML:照常 <!-- -->;lang="html" 的模板同不带 lang
  it.each([
    ['<script setup>\nconst a = 1;\n</script>\nstray\n<template>\n  <p>x</p>\n</template>\n', 'stray', '<!-- stray -->'],
    ['<template lang="html">\n  hello\n</template>\n', 'hello', '<!-- hello -->'],
  ])('.vue 顶层块之间的文字、lang="html" 模板里的文字照常加 HTML 注释:%j', async (doc, at, want) => {
    await languageDescriptionFor('a.vue', '')?.load();
    const v = mount(doc, [cur(doc.indexOf(at) + 1)], pickLanguage('a.vue', undefined, ''), '/w/d.vue');
    await run('editor.action.commentLine');
    expect(text(v)).toBe(doc.replace(at, want));
  });
});

// 开闭符号相同的块注释(Python 三引号):CodeMirror blockUncomment 跨换行找紧邻选区的符号,把前一个字符串的收尾当「开」、后一个的
// 开头当「闭」,连同换行一起删掉。VSCode 只在选区首末行内找,没有就加注释。
describe('⇧⌥A 开闭符号相同的块注释(Python):夹在两个字符串之间的行加注释,不拆前后的字符串', () => {
  it('选中两个三引号字符串之间的一行', async () => {
    const doc = '"""a"""\nx = 1\n"""b"""';
    await languageDescriptionFor('a.py', '')?.load();
    const v = mount(doc, [range(8, 13)], pickLanguage('a.py', undefined, ''), '/w/a.py');
    await run('editor.action.blockComment');
    expect(text(v)).toBe('"""a"""\n""" x = 1 """\n"""b"""');
    await run('editor.action.blockComment');
    expect(text(v)).toBe(doc);
  });

  // 同一行内紧邻选区的符号照旧去掉(CodeMirror blockUncomment):只有跨换行才紧邻的不算
  it.each([
    ['x', [1, 1]],
    ['x = ab', [4, 6]],
    ['abc', [0, 3]],
  ])('⇧⌥A 两次还原:%j %j', async (doc, [from, to]) => {
    await languageDescriptionFor('a.py', '')?.load();
    const v = mount(doc, [range(from!, to!)], pickLanguage('a.py', undefined, ''), '/w/b.py');
    await run('editor.action.blockComment');
    expect(text(v)).not.toBe(doc);
    await run('editor.action.blockComment');
    expect(text(v)).toBe(doc);
  });

  it('选中整行 docstring 连同换行 → 去掉它的三引号', async () => {
    const doc = '"""doc"""\nx = 1';
    await languageDescriptionFor('a.py', '')?.load();
    const v = mount(doc, [range(0, 10)], pickLanguage('a.py', undefined, ''), '/w/c.py');
    await run('editor.action.blockComment');
    expect(text(v)).toBe('doc\nx = 1');
  });

  // 同一行两个字符串之间的代码(不在字符串里)同样是加,不把两侧字符串的引号当成一对注释符
  it.each([
    ['"""a""" x """b"""', [8, 9], '"""a""" """ x """ """b"""'],
    ['"""a"""x"""b"""', [7, 8], '"""a"""""" x """"""b"""'],
  ])('同一行夹在两个三引号字符串之间:%j', async (doc, [from, to], want) => {
    await languageDescriptionFor('a.py', '')?.load();
    const v = mount(doc, [range(from!, to!)], pickLanguage('a.py', undefined, ''), '/w/d.py');
    await run('editor.action.blockComment');
    expect(text(v)).toBe(want);
  });
});

describe('切换行注释(⌘/)在只有块注释的语言里:光标落在「开始符号 + 空格」之后(VSCode _executeBlockComment)', () => {
  it('CSS 行首光标:`|a {}` → `/* |a {} */`;再按一次去掉,光标回行首', async () => {
    const v = mount('a {}', [cur(0)], css(), '/w/a.css');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('/* a {} */');
    expect(sel(v)).toEqual([[3, 3]]);
    await run('editor.action.commentLine');
    expect(text(v)).toBe('a {}');
    expect(sel(v)).toEqual([[0, 0]]);
  });

  it('CSS 行尾光标留在结束符号前;空行落在两个空格之间', async () => {
    const v = mount('a {}', [cur(4)], css(), '/w/a.css');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('/* a {} */');
    expect(sel(v)).toEqual([[7, 7]]);
    const e = mount('', [cur(0)], css(), '/w/b.css');
    await run('editor.action.commentLine');
    expect(text(e)).toBe('/*  */');
    expect(sel(e)).toEqual([[3, 3]]);
  });

  it('HTML 空行:`<!-- | -->`', async () => {
    const v = mount('', [cur(0)], html(), '/w/a.html');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('<!--  -->');
    expect(sel(v)).toEqual([[5, 5]]);
  });

  it('有行注释的语言照旧用行注释', async () => {
    const v = mount('let a = 1;', [cur(0)]);
    await run('editor.action.commentLine');
    expect(text(v)).toBe('// let a = 1;');
  });
});

describe('切换行注释(⌘/)的缩进与空白行(VSCode LineCommentCommand._analyzeLines / _normalizeInsertionPoint)', () => {
  const fourSpaces = [javascript(), indentUnit.of('    ')];

  it('混合缩进按可见列对齐:`\\tfoo();⏎    bar();` 全选 → 两行都在第 4 列插入(此前按字符数取最小缩进,第 2 行插在行首)', async () => {
    const doc = '\tfoo();\n    bar();';
    const v = mount(doc, [range(0, doc.length)], fourSpaces);
    await run('editor.action.commentLine');
    expect(text(v)).toBe('\t// foo();\n    // bar();');
  });

  it('最小缩进向下取整到缩进单位的倍数:4 空格文档两行都缩进 6 → `//` 插在第 4 列', async () => {
    const doc = '      a\n      b';
    const v = mount(doc, [range(0, doc.length)], fourSpaces);
    await run('editor.action.commentLine');
    expect(text(v)).toBe('    //   a\n    //   b');
  });

  it('只把空格与 tab 当缩进:全角空格 / NBSP 开头的行注释符加在行首,`　// 中文` 不算已注释', async () => {
    const v = mount('　中文', [cur(0)], fourSpaces);
    await run('editor.action.commentLine');
    expect(text(v)).toBe('// 　中文');
    const w = mount('　// 中文', [cur(0)], fourSpaces, '/w/b.js');
    await run('editor.action.commentLine');
    expect(text(w)).toBe('// 　// 中文');
    const n = mount(' x', [cur(0)], fourSpaces, '/w/c.js');
    await run('editor.action.commentLine');
    expect(text(n)).toBe('//  x');
  });

  it('选区内全是空白行 → 都加注释(VSCode onlyWhitespaceLines;此前无变化)', async () => {
    const doc = '  \n\n  ';
    const v = mount(doc, [range(0, doc.length)], fourSpaces);
    await run('editor.action.commentLine');
    expect(text(v)).toBe('//   \n// \n//   ');
  });

  it('有非空白行时空白行照旧跳过;去注释也跳过空白行', async () => {
    const doc = '  a\n\n  b';
    const v = mount(doc, [range(0, doc.length)], fourSpaces);
    await run('editor.action.commentLine');
    expect(text(v)).toBe('//   a\n\n//   b'); // 最小缩进 2 向下取整到 4 的倍数 → 第 0 列
    await run('editor.action.commentLine');
    expect(text(v)).toBe(doc);
  });

  it('判断已注释时 ASCII 字母不分大小写(VSCode _haystackHasNeedleAtOffset):.bat `@rem foo` → `foo`,`@rem⏎@REM` 全选一起去', async () => {
    const bat = [indentUnit.of('    '), EditorState.languageData.of(() => [{ commentTokens: { line: '@REM' } }])];
    const v = mount('@rem foo', [cur(0)], bat, '/w/a.bat');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('foo');
    const doc = '@rem foo\n@REM bar';
    const w = mount(doc, [range(0, doc.length)], bat, '/w/b.bat');
    await run('editor.action.commentLine');
    expect(text(w)).toBe('foo\nbar');
  });

  it('只有块注释的语言(CSS)按行加块注释也只把空格与 tab 当缩进', async () => {
    const v = mount('　a {}', [cur(0)], css(), '/w/a.css');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('/* 　a {} */');
  });
});

describe('多选区切换注释(VSCode CommentLineAction / BlockCommentAction:每个选区各建一个命令、各自判断加还是去)', () => {
  it('⌘/:第 1、3 行各一光标,已注释的第 1 行去注释、第 3 行加注释(此前合起来判断,第 1 行被再注释)', async () => {
    const v = mount('// a\nx\nb', [cur(0), cur(7)]);
    await run('editor.action.commentLine');
    expect(text(v)).toBe('a\nx\n// b');
    expect(sel(v)).toEqual([[0, 0], [7, 7]]);
  });

  it('⌘/:后一个选区的首行是前一个选区的末行 → 该行归前一个选区判断(VSCode ignoreFirstLine);同一行的多个光标只切换一次', async () => {
    const v = mount('ab\ncd\n// ef', [range(0, 4), range(5, 9)]); // 第 1–2 行;第 2 行行尾 – 第 3 行
    await run('editor.action.commentLine');
    expect(text(v)).toBe('// ab\n// cd\nef');
    const w = mount('ab', [cur(0), cur(1)], javascript(), '/w/b.js');
    await run('editor.action.commentLine');
    expect(text(w)).toBe('// ab');
  });

  it('只有块注释的语言(CSS)⌘/:各行各自切换;同一行的两个光标只加一次', async () => {
    const v = mount('/* a {} */\nb {}', [cur(0), cur(11)], css(), '/w/a.css');
    await run('editor.action.commentLine');
    expect(text(v)).toBe('a {}\n/* b {} */');
    expect(sel(v)).toEqual([[0, 0], [8, 8]]);
    const w = mount('a {}', [cur(0), cur(4)], css(), '/w/b.css');
    await run('editor.action.commentLine');
    expect(text(w)).toBe('/* a {} */');
    expect(sel(w)).toEqual([[3, 3], [7, 7]]);
  });

  it('⇧⌥A:选中 `/* a */` 与 `b` → 前者去注释、后者加注释(此前两段都加注释)', async () => {
    const v = mount('/* a */ b', [range(0, 7), range(8, 9)]);
    await run('editor.action.blockComment');
    expect(text(v)).toBe('a /* b */');
    expect(v.state.selection.ranges).toHaveLength(2);
  });

  it('⇧⌥A 两个空光标:各自插入 `/*  */`,光标各在两个空格之间', async () => {
    const v = mount('ab\ncd', [cur(1), cur(4)]);
    await run('editor.action.blockComment');
    expect(text(v)).toBe('a/*  */b\nc/*  */d');
    expect(sel(v)).toEqual([[4, 4], [13, 13]]);
  });
});

describe('mac ⌃T(VSCode editor.action.transposeLetters)', () => {
  function ctrlT(): (v: EditorView) => boolean {
    const b = EditorState.create({ extensions: codeEditorBasicSetup })
      .facet(keymap)
      .flat()
      .find((k) => k.mac === 'Ctrl-t');
    expect(b?.run).toBeDefined();
    return b!.run!;
  }

  it('行尾:对调光标前两个字符,光标留在行尾(此前把末字符与换行对调);多光标各自对调', () => {
    const v = mount('ab\ncd\n', [cur(2), cur(5)]);
    ctrlT()(v);
    expect(text(v)).toBe('ba\ndc\n');
    expect(sel(v)).toEqual([[2, 2], [5, 5]]);
  });

  it('多光标对调范围重叠:位置靠后的光标落败 —— 不编辑、被去掉(VSCode _getLoserCursorMap;此前重叠改动合并后字符重复)', () => {
    const v = mount('abcd\n', [cur(2), cur(4)]);
    ctrlT()(v);
    expect(text(v)).toBe('acbd\n'); // 此前 acbdc
    expect(sel(v)).toEqual([[3, 3]]);
    const w = mount('ab\n', [cur(1), cur(2)], javascript(), '/w/b.js');
    ctrlT()(w);
    expect(text(w)).toBe('ba\n'); // 此前 baba
    expect(sel(w)).toEqual([[2, 2]]);
    const x = mount('abcd', [cur(1), cur(2)], javascript(), '/w/c.js');
    ctrlT()(x);
    expect(text(x)).toBe('bacd'); // 此前 bacbd
    expect(sel(x)).toEqual([[2, 2]]);
    // 主光标落败(位置靠后)→ 主光标改为前面留下的光标
    const m = mount('abcd\n', [cur(2), cur(4)], javascript(), '/w/d.js');
    m.dispatch({ selection: EditorSelection.create([cur(2), cur(4)], 1) });
    ctrlT()(m);
    expect(text(m)).toBe('acbd\n');
    expect(m.state.selection.mainIndex).toBe(0);
    // 只相接不重叠:各自对调
    const y = mount('abcd', [cur(1), cur(3)], javascript(), '/w/e.js');
    ctrlT()(y);
    expect(text(y)).toBe('badc');
    expect(sel(y)).toEqual([[2, 2], [4, 4]]);
  });

  it('行中间:对调光标两侧字符、光标右移一格;行首(非第 1 行)对调换行与首字符;有选区不动', () => {
    const v = mount('abc', [cur(1)]);
    ctrlT()(v);
    expect(text(v)).toBe('bac');
    expect(sel(v)).toEqual([[2, 2]]);
    const w = mount('ab\ncd', [cur(3)], javascript(), '/w/b.js');
    ctrlT()(w);
    expect(text(w)).toBe('abc\nd');
    expect(sel(w)).toEqual([[4, 4]]);
    const s = mount('abc', [range(0, 2)], javascript(), '/w/c.js');
    ctrlT()(s);
    expect(text(s)).toBe('abc');
  });

  it('Markdown 代码块(Crepe 的 basicSetup + markdownCodeBlockTheme):⌘/ 逐选区切换注释、⌃T 用同一个命令', () => {
    const block = new EditorView({
      state: EditorState.create({
        doc: '// a\nx\nb',
        selection: EditorSelection.create([cur(0), cur(5), cur(7)]),
        extensions: [basicSetup, markdownCodeBlockTheme, javascript()],
      }),
      parent: document.body.appendChild(document.createElement('div')),
    });
    const slash = new KeyboardEvent('keydown', { key: '/', keyCode: 191, ctrlKey: true });
    expect(runScopeHandlers(block, slash, 'editor')).toBe(true);
    expect(text(block)).toBe('a\n// x\n// b');
    const t = block.state.facet(keymap).flat().find((k) => k.mac === 'Ctrl-t');
    expect(t?.run).toBe(ctrlT());
    block.destroy();
  });

  it('文档开头、第 1 行只有一个字符的行尾:不动;文档末尾同行尾(对调前两个字符)', () => {
    const v = mount('abc', [cur(0)]);
    expect(ctrlT()(v)).toBe(true); // 吃掉按键,不落到系统的 ⌃T
    expect(text(v)).toBe('abc');
    const w = mount('a\nb', [cur(1)], javascript(), '/w/b.js');
    ctrlT()(w);
    expect(text(w)).toBe('a\nb');
    const e = mount('xy\nab', [cur(5)], javascript(), '/w/c.js');
    ctrlT()(e);
    expect(text(e)).toBe('xy\nba');
    expect(sel(e)).toEqual([[5, 5]]);
  });
});

// VSCode lineBreakInsert(mac ⌃O)= EnterOperation._enter(keepPosition = true):同回车自动缩进 / 括号间展开,光标不动;
// 第 333 轮审计 B 组:此前 CodeMirror splitLine 只插裸换行
describe('mac ⌃O(VSCode lineBreakInsert)', () => {
  function ctrlO(v: EditorView): boolean {
    const b = v.state
      .facet(keymap)
      .flat()
      .find((k) => (k.mac ?? k.key) === 'Ctrl-o');
    expect(b?.run).toBeDefined();
    return b!.run!(v);
  }

  it('行中间:新行带本行缩进,光标留在原处;`{|}` 之间展开成三行(中间一行多缩一级);一步撤销', () => {
    const v = mount('    foobar', [cur(7)], [], '/w/a.txt');
    expect(ctrlO(v)).toBe(true);
    expect(text(v)).toBe('    foo\n    bar');
    expect(sel(v)).toEqual([[7, 7]]);
    const w = mount('function f() {}', [cur(14)], javascript(), '/w/b.js');
    ctrlO(w);
    expect(text(w)).toBe('function f() {\n  \n}');
    expect(sel(w)).toEqual([[14, 14]]);
    undo(w);
    expect(text(w)).toBe('function f() {}');
  });

  it('多光标各自换行、各自留在原处;有选区时替换选区、光标在选区起点', () => {
    const v = mount('  ab\n  cd', [cur(3), cur(8)], [], '/w/a.txt');
    ctrlO(v);
    expect(text(v)).toBe('  a\n  b\n  c\n  d');
    expect(sel(v)).toEqual([[3, 3], [11, 11]]);
    const w = mount('  aXYb', [range(3, 5)], [], '/w/b.txt');
    ctrlO(w);
    expect(text(w)).toBe('  a\n  b');
    expect(sel(w)).toEqual([[3, 3]]);
  });

  it('Markdown 代码块(Crepe 的 basicSetup + markdownCodeBlockTheme)用同一个命令', () => {
    const block = new EditorView({
      state: EditorState.create({
        doc: 'if (x) {}',
        selection: EditorSelection.create([cur(8)]),
        extensions: [basicSetup, markdownCodeBlockTheme, javascript()],
      }),
      parent: document.body.appendChild(document.createElement('div')),
    });
    ctrlO(block);
    expect(text(block)).toBe('if (x) {\n  \n}');
    expect(sel(block)).toEqual([[8, 8]]);
    block.destroy();
  });
});

/** 按 mainIndex 设选区(mount 的主选区是第一个)。 */
function select(v: EditorView, ranges: readonly SelectionRange[], mainIndex: number): void {
  v.dispatch({ selection: EditorSelection.create(ranges, mainIndex) });
}

describe('上移 / 下移行(⌥↑ / ⌥↓;VSCode MoveLinesCommand):已在首 / 末行的选区原地保留,其余照常移动', () => {
  it('主光标在第 3 行、副光标在第 1 行 ⌥↑:第 3 行上移,第 1 行光标不动,主光标仍是移动的那个(此前抛错)', async () => {
    const v = mount('l1\nl2\nl3', [cur(0), cur(6)]);
    select(v, [cur(0), cur(6)], 1);
    await run('editor.action.moveLinesUpAction');
    expect(text(v)).toBe('l1\nl3\nl2');
    expect(sel(v)).toEqual([[0, 0], [3, 3]]);
    expect(v.state.selection.mainIndex).toBe(1);
  });

  it('主光标在第 1 行、副光标在第 3 行 ⌥↑:第 1 行的光标保留(此前丢失)', async () => {
    const v = mount('l1\nl2\nl3', [cur(1), cur(7)]);
    await run('editor.action.moveLinesUpAction');
    expect(text(v)).toBe('l1\nl3\nl2');
    expect(sel(v)).toEqual([[1, 1], [4, 4]]);
    expect(v.state.selection.mainIndex).toBe(0);
  });

  it('⌥↓:末行的选区原地保留,第 1 行下移;主光标在末行', async () => {
    const v = mount('l1\nl2\nl3', [cur(1), cur(7)]);
    select(v, [cur(1), cur(7)], 1);
    await run('editor.action.moveLinesDownAction');
    expect(text(v)).toBe('l2\nl1\nl3');
    expect(sel(v)).toEqual([[4, 4], [7, 7]]);
    expect(v.state.selection.mainIndex).toBe(1);
  });

  it('全部在边界:文档与选区都不变', async () => {
    const v = mount('l1\nl2', [cur(1)]);
    await run('editor.action.moveLinesUpAction');
    expect(text(v)).toBe('l1\nl2');
    expect(sel(v)).toEqual([[1, 1]]);
  });
});

describe('向上 / 向下复制行(⇧⌥↑ / ⇧⌥↓;VSCode CopyLinesCommand / AbstractCopyLinesAction)', () => {
  it('⌘L 选中整行后 ⇧⌥↑ 两次:选区始终是原来那一行,得 3 个 l2(此前选区把副本包进去、成倍增长)', async () => {
    const v = mount('l1\nl2\nl3', [range(3, 6)]); // l2 整行(止于 l3 行首)
    await run('editor.action.copyLinesUpAction');
    expect(text(v)).toBe('l1\nl2\nl2\nl3');
    expect(sel(v)).toEqual([[3, 6]]);
    await run('editor.action.copyLinesUpAction');
    expect(text(v)).toBe('l1\nl2\nl2\nl2\nl3');
    expect(sel(v)).toEqual([[3, 6]]);
  });

  it('⌘L 选中整行后 ⇧⌥↓:选区是下面那一份整行', async () => {
    const v = mount('l1\nl2\nl3', [range(3, 6)]);
    await run('editor.action.copyLinesDownAction');
    expect(text(v)).toBe('l1\nl2\nl2\nl3');
    expect(sel(v)).toEqual([[6, 9]]);
  });

  it('相邻两行各一个光标 ⇧⌥↓ / ⇧⌥↑:逐选区复制(不合成一块)', async () => {
    const v = mount('l1\nl2\nl3', [cur(1), cur(4)]);
    await run('editor.action.copyLinesDownAction');
    expect(text(v)).toBe('l1\nl1\nl2\nl2\nl3');
    expect(sel(v)).toEqual([[4, 4], [10, 10]]);
    const w = mount('l1\nl2\nl3', [cur(1), cur(4)], javascript(), '/w/b.js');
    await run('editor.action.copyLinesUpAction');
    expect(text(w)).toBe('l1\nl1\nl2\nl2\nl3');
    expect(sel(w)).toEqual([[1, 1], [7, 7]]);
  });

  it('同一行的多个光标只复制一次,光标都在下面那份', async () => {
    const v = mount('abc\nx', [cur(1), cur(2)]);
    await run('editor.action.copyLinesDownAction');
    expect(text(v)).toBe('abc\nabc\nx');
    expect(sel(v)).toEqual([[5, 5], [6, 6]]);
  });

  it('空行 ⇧⌥↓ 光标落到下面那行;跨行选区止于行首只复制前面的行', async () => {
    const v = mount('a\n\nb', [cur(2)]);
    await run('editor.action.copyLinesDownAction');
    expect(text(v)).toBe('a\n\n\nb');
    expect(sel(v)).toEqual([[3, 3]]);
    const w = mount('a\nb\nc', [range(0, 4)], javascript(), '/w/b.js');
    await run('editor.action.copyLinesDownAction');
    expect(text(w)).toBe('a\nb\na\nb\nc');
    expect(sel(w)).toEqual([[4, 8]]);
  });

  it('行尾光标 ⇧⌥↑ 留在上面那份(原来那一行)', async () => {
    const v = mount('ab\nc', [cur(2)]);
    await run('editor.action.copyLinesUpAction');
    expect(text(v)).toBe('ab\nab\nc');
    expect(sel(v)).toEqual([[2, 2]]);
  });
});

describe('⌘⌫ / ⌘⌦(mac;VSCode deleteAllLeft / deleteAllRight)', () => {
  /** basicSetup 键表里 mac 的这个键的命令(jsdom 不是 mac,不能按键触发)。 */
  function macKey(key: string): (v: EditorView) => boolean {
    const b = EditorState.create({ extensions: codeEditorBasicSetup })
      .facet(keymap)
      .flat()
      .find((k) => k.mac === key);
    expect(b?.run, key).toBeDefined();
    return b!.run!;
  }

  it('⌘⌫ 有选区:删从该行行首到选区末尾(选中 world → 空行)', () => {
    const v = mount('hello world\nx', [range(6, 11)]);
    macKey('Mod-Backspace')(v);
    expect(text(v)).toBe('\nx');
    expect(sel(v)).toEqual([[0, 0]]);
  });

  it('⌘⌫ 空光标:行中删到行首、行首删掉上一行的换行、第 1 行行首不动;多光标各自删、重叠的合并', () => {
    const v = mount('abc\ndef', [cur(2), cur(4)]);
    macKey('Mod-Backspace')(v);
    expect(text(v)).toBe('cdef');
    expect(sel(v)).toEqual([[0, 0], [1, 1]]);
    const w = mount('abc\ndef', [cur(2), cur(6)], javascript(), '/w/b.js');
    macKey('Mod-Backspace')(w);
    expect(text(w)).toBe('c\nf');
    expect(sel(w)).toEqual([[0, 0], [2, 2]]);
    const x = mount('abc', [cur(0)], javascript(), '/w/c.js');
    macKey('Mod-Backspace')(x);
    expect(text(x)).toBe('abc');
    const z = mount('abc', [cur(1), cur(2)], javascript(), '/w/e.js'); // 同一行两个光标:删除范围重叠 → 合并
    macKey('Mod-Backspace')(z);
    expect(text(z)).toBe('c');
    expect(sel(z)).toEqual([[0, 0]]);
    const y = mount('ab\ncd', [range(1, 4)], javascript(), '/w/d.js'); // 跨行选区:从首行行首删到选区末尾
    macKey('Mod-Backspace')(y);
    expect(text(y)).toBe('d');
  });

  it('⌘⌫ 自动换行的长行:按逻辑行删到行首(不只删到视觉行首)', () => {
    const long = 'word '.repeat(40);
    const v = mount(`${long}end\nx`, [cur(long.length + 3)], [javascript(), EditorView.lineWrapping]);
    macKey('Mod-Backspace')(v);
    expect(text(v)).toBe('\nx');
  });

  it('⌘⌦:空光标删到行尾、在行尾删掉换行;有选区只删选区;多光标各自删', () => {
    const v = mount('hello world\nx', [cur(5)]);
    macKey('Mod-Delete')(v);
    expect(text(v)).toBe('hello\nx');
    macKey('Mod-Delete')(v);
    expect(text(v)).toBe('hellox');
    const w = mount('hello world', [range(0, 5)], javascript(), '/w/b.js');
    macKey('Mod-Delete')(w);
    expect(text(w)).toBe(' world');
    const x = mount('abc\ndef', [cur(1), cur(5)], javascript(), '/w/c.js');
    macKey('Mod-Delete')(x);
    expect(text(x)).toBe('a\nd');
    expect(sel(x)).toEqual([[1, 1], [3, 3]]);
  });
});

describe('选中行 / 切换注释 / 缩进后滚到光标(VSCode ExpandLineSelectionAction revealAllCursors、_executeEdit 光标变化 revealAll)', () => {
  /** 之后各次改文档 / 选区的事务是否带 scrollIntoView。 */
  function scrollFlags(v: EditorView): boolean[] {
    const flags: boolean[] = [];
    const listener = EditorView.updateListener.of((u) =>
      u.transactions.forEach((tr) => (tr.docChanged || tr.selection) && flags.push(tr.scrollIntoView)),
    );
    v.dispatch({ effects: StateEffect.appendConfig.of(listener) });
    return flags;
  }

  it.each([
    ['expandLineSelection', 'a\nb\nc', 0],
    ['editor.action.commentLine', 'a\nb', 0],
    ['editor.action.blockComment', 'a\nb', 0],
    ['editor.action.indentLines', 'a\nb', 0],
    ['editor.action.outdentLines', '  a\nb', 2],
  ])('%s 的事务带 scrollIntoView(选区扩到 / 改动发生在视口外时编辑器跟过去)', async (id, doc, pos) => {
    const v = mount(doc, [cur(pos)]);
    const flags = scrollFlags(v);
    await run(id);
    expect(flags).toEqual([true]);
  });
});

describe('Markdown 代码块(Crepe 的 basicSetup + markdownCodeBlockTheme)的 ⌥↑ / ⌥↓ / ⇧⌥↑ / ⇧⌥↓ 用代码编辑器同一组行命令', () => {
  function block(doc: string, ranges: readonly SelectionRange[], mainIndex: number): EditorView {
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: EditorSelection.create(ranges, mainIndex),
        extensions: [basicSetup, markdownCodeBlockTheme, javascript()],
      }),
      parent: document.body.appendChild(document.createElement('div')),
    });
    views.push({ tabId: '', view });
    return view;
  }
  const altKey = (key: 'ArrowUp' | 'ArrowDown', shiftKey = false): KeyboardEvent =>
    new KeyboardEvent('keydown', { key, keyCode: key === 'ArrowUp' ? 38 : 40, altKey: true, shiftKey });

  it('主光标第 3 行行尾、⌥ 单击第 1 行行首加光标,⌥↑:第 3 行上移,第 1 行光标原地,主光标仍是移动的那个(此前抛 TypeError)', () => {
    const v = block('aaa\nbbb\nccc', [cur(0), cur(11)], 1);
    expect(runScopeHandlers(v, altKey('ArrowUp'), 'editor')).toBe(true);
    expect(text(v)).toBe('aaa\nccc\nbbb');
    expect(sel(v)).toEqual([[0, 0], [7, 7]]);
    expect(v.state.selection.mainIndex).toBe(1);
  });

  it('主光标第 1 行、⌥ 单击第 3 行,⌥↑:第 3 行上移,第 1 行光标保留(此前丢失);⌥↓ 同理末行原地', () => {
    const v = block('aaa\nbbb\nccc', [cur(1), cur(9)], 0);
    expect(runScopeHandlers(v, altKey('ArrowUp'), 'editor')).toBe(true);
    expect(text(v)).toBe('aaa\nccc\nbbb');
    expect(sel(v)).toEqual([[1, 1], [5, 5]]);
    expect(v.state.selection.mainIndex).toBe(0);
    const w = block('aaa\nbbb\nccc', [cur(1), cur(9)], 1);
    expect(runScopeHandlers(w, altKey('ArrowDown'), 'editor')).toBe(true);
    expect(text(w)).toBe('bbb\naaa\nccc');
    expect(sel(w)).toEqual([[5, 5], [9, 9]]);
    expect(w.state.selection.mainIndex).toBe(1);
  });

  it('全在首行 ⌥↑ / 全在末行 ⌥↓:不改文档、光标原地,但仍吞掉按键(否则落到浏览器 mac 原生按段落移动,光标移出代码块)', () => {
    const v = block('aaa\nbbb', [cur(1)], 0);
    expect(runScopeHandlers(v, altKey('ArrowUp'), 'editor')).toBe(true);
    expect(text(v)).toBe('aaa\nbbb');
    expect(sel(v)).toEqual([[1, 1]]);
    const w = block('aaa\nbbb', [cur(5)], 0);
    expect(runScopeHandlers(w, altKey('ArrowDown'), 'editor')).toBe(true);
    expect(text(w)).toBe('aaa\nbbb');
    expect(sel(w)).toEqual([[5, 5]]);
  });

  it('整行选区 ⇧⌥↑ 两次:选区始终是原来那一行(CodeMirror copyLineUp 会把副本包进选区)', () => {
    const v = block('l1\nl2\nl3', [range(3, 6)], 0);
    expect(runScopeHandlers(v, altKey('ArrowUp', true), 'editor')).toBe(true);
    expect(runScopeHandlers(v, altKey('ArrowUp', true), 'editor')).toBe(true);
    expect(text(v)).toBe('l1\nl2\nl2\nl2\nl3');
    expect(sel(v)).toEqual([[3, 6]]);
    const w = block('l1\nl2\nl3', [range(3, 6)], 0);
    expect(runScopeHandlers(w, altKey('ArrowDown', true), 'editor')).toBe(true);
    expect(sel(w)).toEqual([[6, 9]]);
  });

  it('mac ⌘⌫ / ⌘⌦ 与代码编辑器同为 deleteAllLeft / Right:选中 world ⌘⌫ 得空行(原版 deleteLineBoundaryBackward 只删选区)', () => {
    /** 键表里 mac 这个键优先级最高的命令(jsdom 不是 mac,不能按键触发)。 */
    const first = (extensions: Extension, key: string) =>
      EditorState.create({ extensions }).facet(keymap).flat().find((k) => k.mac === key)?.run;
    for (const key of ['Mod-Backspace', 'Mod-Delete']) {
      const run = first([basicSetup, markdownCodeBlockTheme], key);
      expect(run, key).toBeDefined();
      expect(run, key).toBe(first(codeEditorBasicSetup, key));
    }
    const v = block('hello world\nx', [range(6, 11)], 0);
    expect(first([basicSetup, markdownCodeBlockTheme], 'Mod-Backspace')!(v)).toBe(true);
    expect(text(v)).toBe('\nx');
    expect(sel(v)).toEqual([[0, 0]]);
  });
});
