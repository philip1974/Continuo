// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 多光标在同一有序列表的几项行尾回车:每处续写的序号与其后各项的重排要合在一起算,
// 结果是连续编号(1. 2. 3. 4. 5.),不出现重复序号或 `44.` 这样被两处重排叠写的序号。单光标时 lang-markdown 续写 + 重排是对的
// (`1. a|\n2. b` → `1. a\n2. |\n3. b`);多光标时每个光标各按原文重排,改动重叠。VSCode 多光标回车各处独立、从不改写其他行的文字。(边界审计第 319 轮)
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

describe('多光标在同一有序列表里回车续写:序号连续', () => {
  it.each([
    ['相邻两项行尾', '1. a|\n2. b|\n3. c', '1. a\n2. |\n3. b\n4. |\n5. c'],
    ['首项与末项行尾', '1. a|\n2. b\n3. c|', '1. a\n2. |\n3. b\n4. c\n5. |'],
  ])('%s', (_name, doc, want) => {
    expect(pressEnter(doc).out).toBe(want);
  });
});
