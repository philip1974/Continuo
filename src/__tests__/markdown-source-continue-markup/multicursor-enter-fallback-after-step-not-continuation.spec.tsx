// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 多光标回车:涉及编号、从下往上逐处续写时,下方一处续写后上方光标所在处已不是续写位置
// (两个光标在同一空项标记后的空白里:下方光标退出空项后,上方光标落在已改写的行首 / 空行上)。这一处应像依次回车那样只换行,
// 其余各处的续写(含编号重排)照常;不能把整条退回「各处在原文上独立续写」—— 那样同一空项被两处各退一次,写出同一行两个标记
// `2. 2. `(渲染成嵌套列表),或丢掉单光标回车本会做的编号重排(`1. ⏎2. b` 退出首项后 `2. b` 应重排为 `1. b`,列表起始号不变)。
// 基准同本主题其它多光标规范:单光标从下往上依次回车。VSCode 多光标回车每处各自生效、不会把一处的改动写两遍。(边界审计第 324 轮)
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
  const path = `/w/fallback${seq++}.md`;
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

describe('多光标回车:逐处续写中途某处已不是续写位置', () => {
  it('对照:单光标在首个空项上回车,后面的项重排为 1.', () => {
    expect(pressEnter('1. |\n2. b')).toContain('1. b');
  });

  it('子项空项标记后的空白里两个光标:退出成外层项只写一个标记', () => {
    const out = pressEnter('1. a\n   1. | |');
    expect(out).not.toMatch(/^\d+\. +\d+\. /m);
    expect(out.match(/^2\. /gm)).toHaveLength(1);
  });

  it('首个空项标记后的空白里两个光标:后面的项照单光标回车重排为 1.', () => {
    expect(pressEnter('1. | |\n2. b')).toContain('1. b');
  });
});
