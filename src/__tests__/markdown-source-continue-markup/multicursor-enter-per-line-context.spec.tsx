// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 多光标回车时,每个光标的续写按它自己所在的行判断,不因前一个光标插入的新行改变本行的
// 归属:列表项续行 `   text` 行尾的光标照常沿用 3 列缩进;引用懒续行 `   text` 行尾的光标照常续出 `> `,另一光标也照常续写。
// 单光标分别回车就是这个结果;VSCode 多光标回车各处独立处理。(边界审计第 320 轮)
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


describe('多光标回车:各光标按自己的行续写', () => {
  it.each([
    ['有序列表项与它的续行', '9. i|\n   text|', '9. i\n10. |\n   text\n   |'],
    ['引用段落与它的懒续行', '> q|\n   text|', '> q\n> |\n   text\n> |'],
  ])('%s', (_name, doc, want) => {
    expect(pressEnter(doc).out).toBe(want);
  });
});
