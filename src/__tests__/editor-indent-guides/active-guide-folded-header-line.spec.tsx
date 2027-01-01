// @vitest-environment jsdom
// BDD: editor-indent-guides / 当前块高亮:光标在已折叠的块首行上时,按未折叠的文档判断「块首」—— 下一行(被折叠隐藏)恰好深一级,
//   当前块是被折叠的那一块,可见行上不高亮任何参考线;不拿折叠前面那个块的块尾当当前块。VSCode
//   ViewModelLinesFromProjectedModel.getActiveIndentGuide 把视图行转成模型行,在模型上调 guidesTextModelPart.getActiveIndentGuide
//  (distance === 1 先判 `initialIndent + 1 === downLineIndentLevel`,隐藏行也算),结果的隐藏行再转回折叠首行;首行只有 0 条参考线,
//   不画高亮。Continuo 的当前块只看可见行:下一行被折叠就跳过「块首」,转而命中上一行 `    pass`(深一级,「块尾」)→ 把 f 的
//   第 1 条参考线高亮(折叠部分 ≥ 20 字符时 CodeMirror visibleRanges 把它排除在外,当前块计算就看不到隐藏行)。(边界审计第 345 轮)
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { EditorSelection } from '@codemirror/state';
import { foldEffect, foldable } from '@codemirror/language';
import type { EditorView } from '@codemirror/view';

vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { useIndentationStore } from '../../panels/Editor/editor-indentation';

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
  useSettingsValuesStore.setState({ values: {} });
  useIndentationStore.setState({ byTab: new Map() });
});
afterEach(() => {
  useEditorStore.setState({ tabs: [] });
  cleanup();
});

function open(p: string, content: string): EditorView {
  useEditorStore.getState().openTab(createTab(p, content));
  render(<CodeEditor tabId={p} value={content} fileName={p.slice(p.lastIndexOf('/') + 1)} />);
  return useEditorStore.getState().viewRefs.get(p) as EditorView;
}

/** 第 i 个可见行高亮的是第几条参考线(1 起;没有高亮 → 0)。高亮层的起点 = (条序 − 1) × 级宽 + 0.5ch。 */
function activeGuideIndex(view: EditorView, i: number, unit: number): number {
  const style = view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')[i]!.getAttribute('style') ?? '';
  const m = /var\(--indent-marker-active-bg-color\) 0 1px, transparent 1px \d+ch\) (\d+)\.5ch/.exec(style);
  return m ? Number(m[1]) / unit + 1 : 0;
}

it('折叠 `def g():` 后光标在它上面:不高亮 f 的块(VSCode 当前块是被折叠的 g 的块体)', () => {
  const doc = 'def f():\n    pass\ndef g():\n    total = compute(1, 2, 3)\n    return total\n';
  const view = open('/w/a.py', doc);
  const header = view.state.doc.line(3);
  const range = foldable(view.state, header.from, header.to);
  expect(range).not.toBeNull();
  act(() => view.dispatch({ effects: foldEffect.of(range!), selection: EditorSelection.cursor(header.from) }));
  // 可见行:def f() / pass / def g()(已折叠)/ 末尾空行
  expect(view.contentDOM.querySelectorAll('.cm-line')).toHaveLength(4);
  expect([0, 1, 2, 3].map((i) => activeGuideIndex(view, i, 4))).toEqual([0, 0, 0, 0]);
});
