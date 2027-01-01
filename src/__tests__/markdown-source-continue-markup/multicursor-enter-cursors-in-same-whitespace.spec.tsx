// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 多光标回车:下方一处续写时 lang-markdown 会删掉光标前的行尾空白(或改上一行),
// 删除范围盖住了同一行 / 上方另一处光标的位置。各处应在依次回车(从下往上)后的位置续写:`1. a | |` → `2.` `3.` 两项;
// 不能因为拿原文位置去续写而整条退回普通回车,更不能抛 RangeError(Selection points outside of document)让回车失效。
// VSCode 多光标回车每处都生效、不会因光标彼此相邻而失败。(边界审计第 323 轮)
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

/** 源码模式打开 doc(每个 `|` 一个光标),按一次 Enter,返回结果文本(`|` = 光标)。 */
function pressEnter(doc: string): string {
  const cursors: number[] = [];
  let text = '';
  for (const ch of doc) {
    if (ch === '|') cursors.push(text.length);
    else text += ch;
  }
  const path = `/w/w${seq++}.md`;
  useEditorStore.getState().openTab(createTab(path, text));
  render(<CodeEditor tabId={path} value={text} fileName="w.md" forceLanguage="markdown" />);
  const view = useEditorStore.getState().viewRefs.get(path) as EditorView;
  forceParsing(view, view.state.doc.length, 5000);
  view.dispatch({ selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))) });
  act(() => {
    runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor');
  });
  let out = view.state.doc.toString();
  const heads = view.state.selection.ranges.map((r) => r.head).sort((a, b) => b - a);
  for (const h of heads) out = out.slice(0, h) + '|' + out.slice(h);
  return out;
}

describe('多光标回车:光标落在下方一处续写要删掉的空白里', () => {
  it.each([
    ['行尾空白里两个光标', '1. a | |', '1. a\n2. |\n3. |'],
    ['列表中间一项的行尾空白里两个光标', '1. a\n2. b | |\n3. c', '1. a\n2. b\n3. |\n4. |\n5. c'],
  ])('%s', (_name, doc, want) => {
    expect(pressEnter(doc)).toBe(want);
  });

  it('外层项行尾 + 子项标记后两个光标:不抛异常', () => {
    expect(() => pressEnter('1. a|\n   1.| |')).not.toThrow();
  });
});
