// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 多光标回车:涉及编号、从下往上逐处续写时,下方一处续写把上方光标所在行变成了列表项的懒续行
// (`- x⏎1.| |a`:下方光标续写后 `1. a` 变成 `1.⏎2. a`,只剩 `1.` 的那一行不再能打断段落,成了 `- x` 的懒续行)。这一处应像依次回车那样
// 按续行处理(普通换行、保留 `1.`),不能交给 lang-markdown 当成空列表项把行首到光标的 `1.` 整段删掉(本模块 lazyContinuationPrefix
// 注释所记的上游缺陷,单光标回车已绕开,逐处续写的中间步骤没有)。基准同本主题其它多光标规范:单光标从下往上依次回车;VSCode 多光标
// 回车每处各自生效,不会删掉用户写的文字。(边界审计第 325 轮)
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

/** 源码模式打开 doc(每个 `|` 一个光标),按一次 Enter,返回结果文本(不含光标标记)。 */
function pressEnter(doc: string): string {
  const cursors: number[] = [];
  let text = '';
  for (const ch of doc) {
    if (ch === '|') cursors.push(text.length);
    else text += ch;
  }
  const path = `/w/lazy-step${seq++}.md`;
  useEditorStore.getState().openTab(createTab(path, text));
  render(<CodeEditor tabId={path} value={text} fileName="w.md" forceLanguage="markdown" />);
  const view = useEditorStore.getState().viewRefs.get(path) as EditorView;
  forceParsing(view, view.state.doc.length, 5000);
  view.dispatch({ selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))) });
  act(() => {
    runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor');
  });
  return view.state.doc.toString();
}

describe('多光标回车:下方续写后上方光标落在懒续行上', () => {
  it('对照:依次回车的两步', () => {
    expect(pressEnter('- x\n1. |a')).toBe('- x\n1.\n2. a');
    expect(pressEnter('- x\n1.|\n2. a')).toBe('- x\n1.\n\n2. a');
  });

  it('同一行两个光标:结果同依次回车,`1.` 不被删掉', () => {
    expect(pressEnter('- x\n1.| |a')).toBe('- x\n1.\n\n2. a');
  });
});
