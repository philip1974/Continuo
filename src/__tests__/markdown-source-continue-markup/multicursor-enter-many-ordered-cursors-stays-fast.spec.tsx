// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 上百个光标在长有序列表里同时回车:涉及编号的光标超过上限时各处独立续写、不重排(不逐处重新解析),
// 仍在合理时间内完成,每处都续出编号、原文不丢不乱(编号可能重复;CommonMark 有序列表只看首项编号)。(边界审计第 322 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { runScopeHandlers, type EditorView } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';

vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';

// jsdom 没有 Range.getClientRects(长文档滚动测量用到)
(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];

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


describe('多光标回车:上百个光标在有序列表里', () => {
  it('300 项每项行尾一个光标:2 秒内完成,每项后续出一个编号项,原有各项文字不变', () => {
    const n = 300;
    const doc = Array.from({ length: n }, (_, i) => `${i + 1}. item${i}|`).join('\n');
    const t = performance.now();
    const { out, view } = pressEnter(doc);
    expect(performance.now() - t).toBeLessThan(2000);
    const lines = out.split('\n');
    expect(lines).toHaveLength(2 * n);
    for (let i = 0; i < n; i++) {
      expect(lines[2 * i]).toMatch(new RegExp(`^\\d+\\. item${i}$`));
      expect(lines[2 * i + 1]).toMatch(/^\d+\. \|$/);
    }
    expect(view.state.selection.ranges).toHaveLength(n);
  });
});
