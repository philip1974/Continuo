// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 续写重排有序列表、编号位数变多(99 → 100)时,那一项下面用制表符缩进或在引用里的子列表
// 仍属于这一项(与空格缩进的子列表一样跟着移列)。`99. b⏎\t- x` 里 `- x` 是 99 项的子列表;重排成 `100. b` 后正文列变 5,
// 制表符只到第 4 列,`- x` 变成 100 项段落的懒续行;引用里 `> 99. b⏎>     - x` 同理。空格缩进的子列表已随位数移列,这两种没有。(边界审计第 320 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { runScopeHandlers, type EditorView } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { forceParsing, syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';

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


/** 文档里以 `- x` 开头的那一行是否在以 `100.` 开头的有序列表项里的无序列表中。 */
function bulletInsideItem100(view: EditorView): boolean {
  const doc = view.state.doc.toString();
  const pos = doc.indexOf('- x');
  for (let n: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos + 2, 1); n; n = n.parent) {
    if (n.name === 'BulletList') {
      for (let p = n.parent; p; p = p.parent) if (p.name === 'ListItem') return doc.slice(p.from, p.from + 4) === '100.';
      return false;
    }
  }
  return false;
}

describe('重排编号位数变多:制表符 / 引用里的子列表仍属于原项', () => {
  it.each([
    ['制表符缩进的子列表', '98. a|\n99. b\n\t- x'],
    ['引用里的子列表', '> 98. a|\n> 99. b\n>     - x'],
    ['空格缩进的子列表(对照)', '98. a|\n99. b\n    - x'],
  ])('%s', (_name, doc) => {
    const { view, out } = pressEnter(doc);
    expect(out).toContain('100. b');
    expect(bulletInsideItem100(view)).toBe(true);
  });
});
