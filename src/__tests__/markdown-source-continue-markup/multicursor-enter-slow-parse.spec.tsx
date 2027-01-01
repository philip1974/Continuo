// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 多光标回车续写不依赖「每次增量解析能否在 20ms 内做完」:文首、文末各一个列表项行尾的光标,
// 中间隔着几千行正文,回车后两处都续出 `- `。续写若在纯 state 上逐光标做,每步更新只给语法树 20ms(@codemirror/language
// LanguageState.apply 的 Work.Apply);大文档 / 慢机器上没解析到的光标处 markdown 不算激活 → 整条命令 false,退回普通回车,
// 两处都不续写。这里把 Date.now 换成每次调用前进 50ms,模拟每步解析都超时。VSCode 多光标回车与文档大小无关。(边界审计第 320 轮)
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
function pressEnter(doc: string, beforeKey: () => void): { view: EditorView; out: string } {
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
  beforeKey();
  act(() => {
    runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor');
  });
  let out = view.state.doc.toString();
  const heads = view.state.selection.ranges.map((r) => r.head).sort((a, b) => b - a);
  for (const h of heads) out = out.slice(0, h) + '|' + out.slice(h);
  return { view, out };
}


describe('多光标回车续写:增量解析超时也照常续写', () => {
  it('文首、文末两个列表项行尾回车都续出 `- `', () => {
    const middle = Array.from({ length: 3000 }, (_, i) => (i % 3 ? `para text ${i}` : '')).join('\n');
    const doc = `- top|\n${middle}\n- bottom|`;
    let clock = 1_000_000;
    const spy = vi.spyOn(Date, 'now');
    const { out } = pressEnter(doc, () => spy.mockImplementation(() => (clock += 50)));
    spy.mockRestore();
    expect(out.startsWith('- top\n- |\n')).toBe(true);
    expect(out.endsWith('\n- bottom\n- |')).toBe(true);
  });
});
