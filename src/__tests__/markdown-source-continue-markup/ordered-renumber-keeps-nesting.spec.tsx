// @vitest-environment jsdom
// BDD: markdown-source-continue-markup / 有序列表回车续写时重排其后的序号,序号位数变多(9 → 10)不能改变其后各项的结构:
// `8. a|\n9. b\n   - x` 回车后 `9.` 被改成 `10.`,该项正文列从 3 变 4,原本嵌在它里面、缩进 3 列的子列表 `   - x` 不再够到正文列,
// 变成有序列表之后的顶层无序列表(CommonMark 列表项续行须缩进到正文列)。期望:回车后 `- x` 仍是那一项(编号 10 的 b)的子列表。
// VSCode 回车不续写也不重排,其他行的文字与结构不变。(边界审计第 319 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { runScopeHandlers, type EditorView } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { forceParsing, syntaxTree } from '@codemirror/language';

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

/** pos 处自内向外的语法节点名(只取列表相关)。 */
function listAncestors(view: EditorView, pos: number): string[] {
  const names: string[] = [];
  for (let n: { name: string; parent: unknown } | null = syntaxTree(view.state).resolveInner(pos, 1); n; n = n.parent as typeof n) {
    if (/List/.test(n.name)) names.push(n.name);
  }
  return names;
}

describe('有序列表续写重排序号:位数变化不改变后续项的嵌套结构', () => {
  it('8 → 9 续写把下一项 9 重排成 10:它的子列表仍嵌在它里面', () => {
    const doc = '8. a|\n9. b\n   - x';
    const { view, out } = pressEnter(doc);
    expect(out.startsWith('8. a\n9. |\n10. b\n')).toBe(true);
    forceParsing(view, view.state.doc.length, 5000);
    const text = view.state.doc.toString();
    const x = text.lastIndexOf('x');
    // 子项 x:BulletList 的 ListItem,在 OrderedList 的 ListItem 里(重排前的结构)
    expect(listAncestors(view, x)).toEqual(['ListItem', 'BulletList', 'ListItem', 'OrderedList']);
  });
});
