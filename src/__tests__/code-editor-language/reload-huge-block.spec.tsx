// @vitest-environment jsdom
// BDD: code-editor-language / 外部重载(reloadEpoch)换进来的内容要重判「超大 Markdown 叶子块」(边界审计第 170 轮)
// 现在只在挂载与换语言时判:磁盘上的文件从小变成 8.5MB 表格后仍挂着解析(每键 1 秒以上);从超大变小后一直不着色直到重开。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { language, syntaxTreeAvailable } from '@codemirror/language';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { ThemeContext } from '../../theme/ThemeProvider';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
  useSettingsValuesStore: { subscribe: () => () => {} },
}));

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  cleanup();
  clearEditorViewStates();
});

const CELL = 'lorem ipsum dolor sit amet '.repeat(5);
const ROW = `| ${CELL}| ${CELL}| xyz |\n`;
const SMALL = '# 标题\n\n| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n';
const HUGE = `| a | b | c |\n|---|---|---|\n${ROW.repeat(30000)}`;
const editor = (value: string, reloadEpoch: number): React.ReactElement => (
  <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
    <CodeEditor tabId="/r.md" value={value} fileName="r.md" forceLanguage="markdown" reloadEpoch={reloadEpoch} />
  </ThemeContext.Provider>
);

it('小文档外部重载成 8.5MB 的表格:不再挂解析,末尾逐键输入不随表格长度变慢', async () => {
  const utils = render(editor(SMALL, 0));
  await act(async () => {});
  const view = EditorView.findFromDOM(utils.container.querySelector<HTMLElement>('.cm-editor')!)!;
  expect(view.state.facet(language)).not.toBeNull();
  utils.rerender(editor(HUGE, 1));
  await act(async () => {});
  expect(view.state.doc.length).toBe(HUGE.length);
  view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length), scrollIntoView: true });
  const parsing = (): boolean => view.state.facet(language) !== null;
  for (let i = 0; i < 400 && parsing() && !syntaxTreeAvailable(view.state, view.viewport.to); i += 1) {
    await new Promise((r) => setTimeout(r, 50));
  }
  const head = view.state.selection.main.head;
  const start = performance.now();
  view.dispatch({ changes: { from: head, insert: 'x' }, selection: { anchor: head + 1 }, userEvent: 'input.type' });
  const cost = performance.now() - start;
  expect(cost).toBeLessThan(400);
  expect(view.state.facet(language)).toBeNull();
}, 60000);

it('超大表格外部重载成小文档:恢复挂解析(着色 / 标题折叠 / 链接点击可用)', async () => {
  const utils = render(editor(HUGE, 0));
  await act(async () => {});
  const view = EditorView.findFromDOM(utils.container.querySelector<HTMLElement>('.cm-editor')!)!;
  expect(view.state.facet(language)).toBeNull();
  utils.rerender(editor(SMALL, 1));
  await act(async () => {});
  expect(view.state.doc.toString()).toBe(SMALL);
  expect(view.state.facet(language)).not.toBeNull();
}, 60000);
