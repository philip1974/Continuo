// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 多光标回车的编号重排按「依次回车」的结果算:`1. a|⏎2. b⏎3. c|⏎5. d` 两处回车,第一处续出
// 2. 并把 b、c 重排成 3. 4.(到 5. d 处因原文不连续停下),此时 c 与 d 已连续,第二处续出 5. 后 d 应随之重排成 6.,结果
// `1. 2. 3. 4. 5. 6.`;按「各光标在原文上的重排增量相加」合并时,第二处在原文里 c=3、d=5 不连续而不重排 d,结果出现重复序号
// `5. |⏎5. d`。本主题 ordered-multicursor-renumber 约定多光标回车的结果是连续编号、不出现重复序号,与两次单光标依次回车一致;
// VSCode 多光标各处独立、不改写其他行,不会制造重复序号。(边界审计第 321 轮)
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

describe('多光标回车:重排在原文不连续处停下后,后一处续写仍按依次回车重排', () => {
  it('`1. a|⏎2. b⏎3. c|⏎5. d` → 1. 2. 3. 4. 5. 6.,没有重复的 5.', () => {
    expect(pressEnter('1. a|\n2. b\n3. c|\n5. d').out).toBe('1. a\n2. |\n3. b\n4. c\n5. |\n6. d');
  });
});
