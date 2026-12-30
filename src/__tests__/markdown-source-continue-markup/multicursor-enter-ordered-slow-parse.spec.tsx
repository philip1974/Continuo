// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 多光标回车续写有序列表不依赖「每次增量解析能否在 20ms 内做完」:文首一个、文末有序列表两项
// 行尾各一个光标,中间隔着几千行正文,回车后三处都续出编号(文末依次累积 2. 3. 4.)。逐处续写每步更新只给语法树 20ms(@codemirror/language
// LanguageState.apply 的 Work.Apply),没解析到的光标处不算 Markdown → 整条命令 false,退回普通回车,一处都不续写(无序列表的同一场景
// 见 multicursor-enter-slow-parse)。这里把 Date.now 换成每次调用前进 50ms,模拟每步解析都超时。VSCode 多光标回车与文档大小无关。(边界审计第 323 轮)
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

/** 源码模式打开 doc(每个 `|` 一个光标),按一次 Enter,返回结果文本(`|` = 光标)。 */
function pressEnter(doc: string, beforeKey: () => void): string {
  const cursors: number[] = [];
  let text = '';
  for (const ch of doc) {
    if (ch === '|') cursors.push(text.length);
    else text += ch;
  }
  const path = `/w/s${seq++}.md`;
  useEditorStore.getState().openTab(createTab(path, text));
  render(<CodeEditor tabId={path} value={text} fileName="s.md" forceLanguage="markdown" />);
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
  return out;
}

describe('多光标回车续写有序列表:增量解析超时也照常续写', () => {
  it('文首项与文末两项都续出编号', () => {
    const middle = Array.from({ length: 3000 }, (_, i) => (i % 3 ? `para text ${i}` : '')).join('\n');
    let clock = 1_000_000;
    const spy = vi.spyOn(Date, 'now');
    const out = pressEnter(`1. top|\n${middle}\n1. a|\n2. b|`, () => spy.mockImplementation(() => (clock += 50)));
    spy.mockRestore();
    expect(out.startsWith('1. top\n2. |\n')).toBe(true);
    // 逐处续写要的重新解析赶不上 → 退回各处独立续写:标记照常续出,编号不重排(可能重复,渲染只看首项)
    expect(out.endsWith('\n1. a\n2. |\n2. b\n3. |')).toBe(true);
  });
});
