// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 列表项标记行本身的正文是缩进代码(`-     code`、`1.     code`,标记后 5 个空格)时,行尾回车
// 与其他标记行一样续写下一项标记(`- `、`2. `),不会掉到第 0 列跳出列表。「容器里缩进代码块沿用本行前缀」只针对代码块的续行
//(`- a⏎⏎      code|`);标记行的「本行前缀」是空串,沿用它新行既不在列表里也不在代码块里。(边界审计第 320 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { runScopeHandlers, type EditorView } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';

vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';

let seq = 0;
afterEach(() => {
  useEditorStore.setState({ tabs: [] });
  cleanup();
});

/** 源码模式打开 doc(每个 `|` 一个光标),按一次 Enter,返回视图与结果文本(`|` = 光标)。 */
function pressEnter(doc: string): { view: EditorView; out: string } {
  const cursors: number[] = [];
  let text = '';
  for (const ch of doc) {
    if (ch === '|') cursors.push(text.length);
    else text += ch;
  }
  const path = `/w/k${seq++}.md`;
  useEditorStore.getState().openTab(createTab(path, text));
  render(<CodeEditor tabId={path} value={text} fileName="k.md" forceLanguage="markdown" />);
  const view = useEditorStore.getState().viewRefs.get(path) as EditorView;
  forceParsing(view, view.state.doc.length, 5000);
  view.dispatch({ selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))) });
  act(() => {
    runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor');
  });
  forceParsing(view, view.state.doc.length, 5000);
  let out = view.state.doc.toString();
  const heads = view.state.selection.ranges.map((r) => r.head).sort((a, b) => b - a);
  for (const h of heads) out = out.slice(0, h) + '|' + out.slice(h);
  return { view, out };
}


describe('标记行正文是缩进代码:回车照常续写列表标记', () => {
  it.each([
    ['无序', '-     code|', '-     code\n- |'],
    ['有序', '1.     code|', '1.     code\n2. |'],
  ])('%s', (_name, doc, want) => {
    expect(pressEnter(doc).out).toBe(want);
  });
});
