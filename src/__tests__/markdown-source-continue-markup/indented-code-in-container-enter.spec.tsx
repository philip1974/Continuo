// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 列表项 / 引用里的缩进代码块行尾回车:新行沿用本行的缩进(与引用标记),仍在代码块里。
// 现状:lang-markdown 把它当列表项的普通续行,新行只补到列表项正文列(`- a` 下空行后的 `      code` 回车 → 新行 2 列),
// 接着输入的文字落到代码块之外变成段落;引用里的 `>     code` 回车 → `> `。VSCode 内置 Markdown 回车不续写标记,新行沿用本行缩进。
// 顶层缩进代码 `    code|` 回车已是 `    `(同 VSCode),容器里的应一致。(边界审计第 319 轮)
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
    expect(runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor')).toBe(true);
  });
  let out = view.state.doc.toString();
  const heads = view.state.selection.ranges.map((r) => r.head).sort((a, b) => b - a);
  for (const h of heads) out = out.slice(0, h) + '|' + out.slice(h);
  return { view, out };
}

describe('容器里的缩进代码块回车:新行保留代码缩进', () => {
  it.each([
    ['列表项里', '- a\n\n      code|', '- a\n\n      code\n      |'],
    ['有序列表项里', '1. a\n\n       code|', '1. a\n\n       code\n       |'],
    ['引用里', '> a\n>\n>     code|', '> a\n>\n>     code\n>     |'],
  ])('%s', (_name, doc, want) => {
    expect(pressEnter(doc).out).toBe(want);
  });
});
