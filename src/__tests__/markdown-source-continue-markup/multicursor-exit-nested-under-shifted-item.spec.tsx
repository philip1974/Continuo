// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 多光标回车:前一处重排让外层项位数变了(9 → 10,子列表右移一列),后一处在更深一层的
// 空项上回车退出一层:退出后的标记只右移一次,`8. a|⏎9. b⏎   1. x⏎      1. |` → `    2. |`(标记后一个空格)。依次回车都是这个
// 结果(8af9d4cf9 时也是);不能写成 `    2.  |`(多一个空格,光标落在空格后)。(边界审计第 322 轮)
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

describe('多光标回车:退出空子项与外层移列不重复加空格', () => {
  it('`8. a|⏎9. b⏎   1. x⏎      1. |` → 退出成 `    2. |`', () => {
    expect(pressEnter('8. a|\n9. b\n   1. x\n      1. |').out).toBe('8. a\n9. |\n10. b\n    1. x\n    2. |');
  });
});
