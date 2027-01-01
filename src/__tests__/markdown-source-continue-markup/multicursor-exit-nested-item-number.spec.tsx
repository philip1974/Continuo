// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 多光标回车:一个光标在子列表里续写(把其后的子项各 +1),另一个光标在子列表末尾的空项上
// 回车退出到外层列表 —— 退出处续出的外层编号 = 外层所在项编号 + 1(`3. a` 之后是 4.),不该加上子项被另一光标重排的增量。
// `3. a⏎   1. x|⏎   2. y⏎   3. |⏎4. b` 期望 `…⏎   3. y⏎4. |⏎5. b`(同两次单光标依次回车);现状把子项 `3. `(编号恰好等于外层
// 3)当成新编号的来源项,加上它的 +1 续出 `5. |⏎5. b`,重复序号。VSCode 多光标各处独立,不会制造重复序号。(边界审计第 321 轮)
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

describe('多光标回车:退出子列表续出的外层编号不受子项重排影响', () => {
  it('`3. a⏎   1. x|⏎   2. y⏎   3. |⏎4. b` → 退出处续出 4.,b 重排成 5.', () => {
    expect(pressEnter('3. a\n   1. x|\n   2. y\n   3. |\n4. b').out).toBe('3. a\n   1. x\n   2. |\n   3. y\n4. |\n5. b');
  });
});
