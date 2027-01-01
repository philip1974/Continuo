// @vitest-environment jsdom
// BDD: editor-indent-guides / 当前块高亮:光标行的下一行深了不止一级(续行对齐缩进)时不算「块首」,高亮光标行自己那一级。
//   VSCode guidesTextModelPart.getActiveIndentGuide 在 distance === 1 时只认 `initialIndent + 1 === downLineIndentLevel`
//   (块首)与 `upLineIndentLevel - 1 === initialIndent`(块尾),都不满足就以光标行级数向上下延伸(级数 >= 该级的行)。
//   4 空格文件里 `    const x = foo(` 后接 12 列的续行:VSCode 高亮第 1 条参考线、覆盖第 2..5 行;
//   沿用 @replit/codemirror-indentation-markers 的「下一行更深就取下一行」会改成高亮续行的第 3 条、只覆盖第 3..4 行。(边界审计第 344 轮)
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { EditorSelection } from '@codemirror/state';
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

const lineStyle = (view: EditorView, n: number) =>
  view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')[n - 1]!.getAttribute('style') ?? '';

/** 第 n 行高亮的是第几条参考线(1 起;没有高亮 → 0)。高亮层的起点 = (条序 − 1) × 级宽 + 0.5ch。 */
function activeGuideIndex(view: EditorView, n: number, unit: number): number {
  const m = /var\(--indent-marker-active-bg-color\) 0 1px, transparent 1px \d+ch\) (\d+)\.5ch/.exec(lineStyle(view, n));
  return m ? Number(m[1]) / unit + 1 : 0;
}

it('续行比光标行深两级:高亮光标行所在块的第 1 条(第 2..5 行),不跳到续行的第 3 条', () => {
  const doc = 'function f() {\n    const x = foo(\n            a,\n            b);\n    return x;\n}\n';
  const view = open('/w/a.ts', doc);
  expect(view.state.tabSize).toBe(4);
  act(() => view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(2).from + 6) }));
  expect([1, 2, 3, 4, 5, 6].map((n) => activeGuideIndex(view, n, 4))).toEqual([0, 1, 1, 1, 1, 0]);
});
