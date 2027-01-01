// @vitest-environment jsdom
// BDD: code-editor-language / Markdown 源码模式里低于「超大叶子块」上限的缩进代码块,逐键输入不应阻塞 1 秒以上(边界审计第 170 轮)
// 缩进代码块(每行 4 空格、无空行)每 MB 的每键耗时约是表格的 5 倍:2.9MB 每键约 2 秒(1.5MB 约 0.66 秒),而上限(300 万字符)按表格定。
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

it('2.9MB 的缩进代码块(5.5 万行)靠后位置逐键输入:单键同步耗时 < 400ms', async () => {
  const LINE = '    code line lorem ipsum dolor sit amet consectetur\n';
  const value = `# a\n\n${LINE.repeat(55000)}\n# b\n`;
  const utils = render(
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <CodeEditor tabId="/ind.md" value={value} fileName="ind.md" forceLanguage="markdown" />
    </ThemeContext.Provider>,
  );
  await act(async () => {});
  const view = EditorView.findFromDOM(utils.container.querySelector<HTMLElement>('.cm-editor')!)!;
  const at = value.length - 6 - 2 * LINE.length - 1;
  view.dispatch({ selection: EditorSelection.cursor(at), scrollIntoView: true });
  const parsing = (): boolean => view.state.facet(language) !== null;
  for (let i = 0; i < 400 && parsing() && !syntaxTreeAvailable(view.state, view.viewport.to); i += 1) {
    await new Promise((r) => setTimeout(r, 50));
  }
  const costs: number[] = [];
  for (let k = 0; k < 2; k++) {
    const head = view.state.selection.main.head;
    const start = performance.now();
    view.dispatch({ changes: { from: head, insert: 'x' }, selection: { anchor: head + 1 }, userEvent: 'input.type' });
    costs.push(performance.now() - start);
    for (let i = 0; i < 400 && parsing() && !syntaxTreeAvailable(view.state, view.viewport.to); i += 1) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  expect(Math.max(...costs)).toBeLessThan(400);
}, 60000);
