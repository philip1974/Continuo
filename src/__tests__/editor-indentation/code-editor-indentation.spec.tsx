// @vitest-environment jsdom
// 代码编辑器按文档缩进:回车自动缩进 / Tab / ⌘] 插入的缩进与文件一致;设置 / 选择器改动即时生效。行为见同目录 README。
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { runScopeHandlers, type EditorView } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';

vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor, languageDescriptionFor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { installIndentationSync, setTabIndentation, useIndentationStore } from '../../panels/Editor/editor-indentation';
// ⌘] / ⌘[(editor.action.indentLines / outdentLines)的实现(codemirror-text-commands RUNNERS;Tab / ⇧Tab 同)
import { indentLines, outdentLines } from '../../panels/Editor/codemirror-shift-command';

function open(path: string, content: string) {
  useEditorStore.getState().openTab(createTab(path, content));
  const onChange = (v: string) => useEditorStore.getState().updateContent(path, v);
  render(<CodeEditor tabId={path} value={content} fileName={path.slice(path.lastIndexOf('/') + 1)} onChange={onChange} />);
  const view = useEditorStore.getState().viewRefs.get(path) as EditorView;
  expect(view).toBeTruthy();
  return view;
}

const key = (view: EditorView, k: string, opts: KeyboardEventInit = {}) =>
  act(() => {
    expect(runScopeHandlers(view, new KeyboardEvent('keydown', { key: k, ...opts }), 'editor')).toBe(true);
  });

/** 光标放到第 n 行行尾。 */
function cursorAtEndOfLine(view: EditorView, n: number) {
  view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(n).to) });
}

const lineText = (view: EditorView, n: number) => view.state.doc.line(n).text;

beforeAll(async () => {
  // Python 语言包(language-data 懒加载)先加载好,创建时即有语法缩进
  await languageDescriptionFor('a.py')!.load();
});

let offSync: (() => void) | null = null;
beforeEach(() => {
  useEditorStore.setState({ tabs: [], activeTabId: null });
  useSettingsValuesStore.setState({ values: {} });
  useIndentationStore.setState({ byTab: new Map() });
});
/** 卸载编辑器(先清 tab:卸载时不存视图快照 —— jsdom 无布局,量滚动会抛错)。 */
function unmountAll() {
  useEditorStore.setState({ tabs: [] });
  cleanup();
}

afterEach(() => {
  unmountAll();
  offSync?.();
  offSync = null;
});

describe('回车自动缩进按文档缩进', () => {
  it('4 空格 Python:冒号行尾回车 → 新行缩进 8 格(上一级 4 + 4)', () => {
    const view = open('/w/a.py', 'def f():\n    if x:\n        return 1\n');
    cursorAtEndOfLine(view, 2);
    key(view, 'Enter');
    expect(lineText(view, 3)).toBe('        ');
    // 函数体首行:回车 → 4 格
    cursorAtEndOfLine(view, 1);
    key(view, 'Enter');
    expect(lineText(view, 2)).toBe('    ');
  });

  it('tab 缩进 Python:回车插 tab,不混空格', () => {
    const view = open('/w/b.py', 'def f():\n\tif x:\n\t\treturn 1\n');
    cursorAtEndOfLine(view, 2);
    key(view, 'Enter');
    expect(lineText(view, 3)).toBe('\t\t');
  });

  it('4 空格 TS:块内回车缩进 4 格', () => {
    const view = open('/w/c.ts', 'function f() {\n    const a = 1;\n    if (a) {\n    }\n}\n');
    cursorAtEndOfLine(view, 3);
    key(view, 'Enter');
    expect(lineText(view, 4)).toBe('        ');
  });
});

describe('Tab / ⌘] 按文档缩进', () => {
  it('Makefile 规则下 Tab → 插 tab', () => {
    const view = open('/w/Makefile', 'all:\n\techo hi\nclean:\n');
    cursorAtEndOfLine(view, 3);
    key(view, 'Enter');
    key(view, 'Tab');
    expect(lineText(view, 4)).toMatch(/^\t+$/);
    expect(lineText(view, 4)).not.toContain(' ');
  });

  it('空 Makefile(无内容可推断)→ 语言默认 tab', () => {
    const view = open('/w/x.mk', '');
    key(view, 'Tab');
    expect(view.state.doc.toString()).toBe('\t');
  });

  it('4 空格文件 ⌘] 缩进一级 = 4 格,⇧Tab 反缩进', () => {
    const view = open('/w/d.ts', 'a\n    b\nc');
    cursorAtEndOfLine(view, 3);
    act(() => {
      indentLines(view);
    });
    expect(lineText(view, 3)).toBe('    c');
    key(view, 'Tab', { shiftKey: true });
    expect(lineText(view, 3)).toBe('c');
  });
});

describe('⌘] / ⌘[ / 有选区 Tab 按 VSCode ShiftCommand(对齐 tab stop、多行选区跳过空行)', () => {
  const run = (view: EditorView, cmd: (v: EditorView) => boolean) => act(() => void cmd(view));
  // 不按内容推断:用默认 4 空格(Go 默认 tab)
  beforeEach(() => useSettingsValuesStore.setState({ values: { 'editor.detectIndentation': false } }));

  it('对齐到 tab stop:3 空格 ⌘] → 4,6 空格 ⌘[ → 4,tab + 2 空格 ⌘[ → 4 空格', () => {
    const view = open('/w/s.ts', 'a\n    b\n   x\n      y\n\t  z');
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(3).to) });
    run(view, indentLines);
    expect(lineText(view, 3)).toBe('    x');
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(4).to) });
    run(view, outdentLines);
    expect(lineText(view, 4)).toBe('    y');
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(5).to) });
    run(view, outdentLines);
    expect(lineText(view, 5)).toBe('    z');
  });

  it('tab 缩进文档:⌘[ 去掉一个 tab,⌘] 加到下一个 tab stop', () => {
    const view = open('/w/t.go', 'a\n\t\tb\n\t c');
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(2).to) });
    run(view, outdentLines);
    expect(lineText(view, 2)).toBe('\tb');
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(3).to) });
    run(view, indentLines);
    expect(lineText(view, 3)).toBe('\t\tc');
  });

  it('多行选区:空行不加缩进(⌘A ⌘]、有选区 Tab 同);全选的起点不动(仍选中整篇)', () => {
    const view = open('/w/u.ts', 'a\n\nb');
    view.dispatch({ selection: EditorSelection.single(0, view.state.doc.length) });
    run(view, indentLines);
    expect(view.state.doc.toString()).toBe('    a\n\n    b');
    expect(view.state.selection.main.from).toBe(0);
    expect(view.state.selection.main.to).toBe(view.state.doc.length);
    key(view, 'Tab');
    expect(view.state.doc.toString()).toBe('        a\n\n        b');
    key(view, 'Tab', { shiftKey: true });
    expect(view.state.doc.toString()).toBe('    a\n\n    b');
  });

  it('单个空行 / 只含空白的行:照样缩进,光标落到新缩进末尾', () => {
    const view = open('/w/v.ts', 'a\n\n  \nb');
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(2).from) });
    run(view, indentLines);
    expect(lineText(view, 2)).toBe('    ');
    expect(view.state.selection.main.head).toBe(view.state.doc.line(2).to);
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(3).from) });
    run(view, indentLines);
    expect(lineText(view, 3)).toBe('    ');
    expect(view.state.selection.main.head).toBe(view.state.doc.line(3).to);
  });

  it('块注释续行(` * `)多出的一个空格当内容:整块缩进后星号仍对齐', () => {
    const view = open('/w/w.ts', '/**\n * doc\n */\nfoo();');
    view.dispatch({ selection: EditorSelection.single(0, view.state.doc.line(3).to) });
    run(view, indentLines);
    expect(view.state.doc.toString()).toBe('    /**\n     * doc\n     */\nfoo();');
    run(view, outdentLines);
    expect(view.state.doc.toString()).toBe('/**\n * doc\n */\nfoo();');
    // 单独一行续行(上一行仍在块注释里)同样把那一个空格当内容
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(2).to) });
    run(view, indentLines);
    expect(lineText(view, 2)).toBe('     * doc');
  });

  it('旧式语法模式(StreamLanguage:Kotlin / C# / Swift / Scala / Dart / Groovy)同样认块注释续行;乘法续行不算', async () => {
    for (const file of ['a.kt', 'a.cs', 'a.swift', 'a.scala', 'a.dart', 'a.groovy']) {
      await languageDescriptionFor(file)!.load();
      const view = open(`/w/${file}`, '/**\n * doc\n */\nfoo();\nx = a\n   * b');
      forceParsing(view, view.state.doc.length, 5000);
      view.dispatch({ selection: EditorSelection.single(0, view.state.doc.line(3).to) });
      run(view, indentLines);
      expect(view.state.doc.toString(), file).toBe('    /**\n     * doc\n     */\nfoo();\nx = a\n   * b');
      view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(6).to) });
      run(view, indentLines);
      expect(lineText(view, 6), file).toBe('    * b');
      unmountAll();
    }
  });

  it('SAS 行首 `*` 注释语句(legacy sas 整行标 comment,非块注释续行)不算续行:对齐到 tab stop;SAS 的 /* */ 块注释续行照认', async () => {
    await languageDescriptionFor('a.sas')!.load();
    const view = open('/w/a.sas', 'data a;\n  x = 1;\nrun;\n   * a star comment;\n/*\n * doc\n */\n * after;');
    forceParsing(view, view.state.doc.length, 5000);
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(4).to) });
    run(view, indentLines);
    expect(lineText(view, 4)).toBe('    * a star comment;');
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(6).to) });
    run(view, indentLines);
    expect(lineText(view, 6)).toBe('     * doc');
    // 上一行的块注释已在行尾闭合(` */`)→ 下一行的 ` *` 不是续行
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(8).to) });
    run(view, indentLines);
    expect(lineText(view, 8)).toBe('    * after;');
  });

  it('不在块注释里的 ` *` 行(乘法续行、解引用)不算续行:对齐到 tab stop(VSCode 上一行无回车规则 → 无多出的空格)', () => {
    const view = open('/w/m.ts', 'const t = a\n   * b;\nlet q;\n   *p;');
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(2).to) });
    run(view, indentLines);
    expect(lineText(view, 2)).toBe('    * b;');
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(4).to) });
    run(view, indentLines);
    expect(lineText(view, 4)).toBe('    *p;');
  });

  it('行首的全角空格 / NBSP / U+FEFF 是内容不是缩进(VSCode firstNonWhitespaceIndex 只认空格与 tab):⌘] / Tab 不删,⌘[ / ⇧Tab 不动', () => {
    const doc = 'a\n　中文\n x\n﻿y';
    const view = open('/w/f.ts', doc);
    for (const n of [2, 3, 4]) {
      view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(n).to) });
      run(view, outdentLines);
    }
    expect(view.state.doc.toString()).toBe(doc);
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(2).to) });
    run(view, indentLines);
    expect(lineText(view, 2)).toBe('    　中文');
    view.dispatch({ selection: EditorSelection.single(view.state.doc.line(3).from, view.state.doc.length) });
    key(view, 'Tab');
    expect(lineText(view, 3)).toBe('     x');
    expect(lineText(view, 4)).toBe('    ﻿y');
    key(view, 'Tab', { shiftKey: true });
    expect(lineText(view, 3)).toBe(' x');
    expect(lineText(view, 4)).toBe('﻿y');
  });
});

describe('设置与按文档更改即时生效', () => {
  it('关闭检测 → 用默认值(4 空格);insertSpaces 关 → tab', () => {
    useSettingsValuesStore.setState({ values: { 'editor.detectIndentation': false } });
    let view = open('/w/e.py', 'def f():\n  return 1\n');
    cursorAtEndOfLine(view, 1);
    key(view, 'Enter');
    expect(lineText(view, 2)).toBe('    ');
    unmountAll();
    useSettingsValuesStore.setState({ values: { 'editor.detectIndentation': false, 'editor.insertSpaces': false } });
    view = open('/w/f.py', 'def f():\n    return 1\n');
    cursorAtEndOfLine(view, 1);
    key(view, 'Enter');
    expect(lineText(view, 2)).toBe('\t');
  });

  it('打开后改设置 → 已打开的编辑器即时按新设置', () => {
    offSync = installIndentationSync();
    const view = open('/w/g.ts', 'a\n');
    key(view, 'Tab');
    expect(lineText(view, 1)).toBe('    a');
    act(() => useSettingsValuesStore.setState({ values: { 'editor.tabSize': 2, 'editor.detectIndentation': false } }));
    key(view, 'Tab');
    expect(lineText(view, 1)).toBe('      a');
  });

  it('选择器对当前文档设定缩进 → 即时生效(tab 宽度同步)', () => {
    const view = open('/w/h.ts', 'a\n');
    act(() => setTabIndentation('/w/h.ts', { tabSize: 8, insertSpaces: false }));
    key(view, 'Tab');
    expect(lineText(view, 1)).toBe('\ta');
    expect(view.state.tabSize).toBe(8);
  });

  it('Markdown 源码模式同样按文档缩进', () => {
    const path = '/w/n.md';
    useEditorStore.getState().openTab(createTab(path, '- a\n    - b\n'));
    render(<CodeEditor tabId={path} value={'- a\n    - b\n'} fileName="n.md" forceLanguage="markdown" />);
    const view = useEditorStore.getState().viewRefs.get(path) as EditorView;
    view.dispatch({ selection: EditorSelection.cursor(0) });
    key(view, 'Tab');
    expect(lineText(view, 1)).toBe('    - a');
  });
});
