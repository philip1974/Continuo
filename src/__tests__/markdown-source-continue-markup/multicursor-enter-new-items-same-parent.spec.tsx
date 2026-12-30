// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 多光标回车:两处都从同一项续出新编号时,编号依次累积、不重复:同一行两个光标
// `8. a⏎9. w|b|` → 10. 11.;外层项行尾一处 + 其最后一个空子项一处(退出到外层)`1. a|⏎   1. |` → 2. 3.。依次回车(从下到上、
// 从上到下)都是这个结果;VSCode 多光标不会产生重复序号。(边界审计第 322 轮)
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

describe('多光标回车:同一项续出的多个新项编号依次累积', () => {
  it.each([
    ['同一行两个光标', '8. a\n9. w|b|', '8. a\n9. w\n10. |b\n11. |'],
    ['外层项行尾 + 其空子项退出', '1. a|\n   1. |', '1. a\n2. |\n3. |'],
  ])('%s', (_name, doc, want) => {
    expect(pressEnter(doc).out).toBe(want);
  });
});
