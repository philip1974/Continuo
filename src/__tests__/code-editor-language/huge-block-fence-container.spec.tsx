// @vitest-environment jsdom
// BDD: code-editor-language / 超大块判定:列表项标记行上开的围栏(`- ```sh`)在缩进行上收尾、HTML 块 / 注释里的围栏行
// 不是顶层围栏的开头(边界审计第 172 轮)。现在把收尾行 `  ``` ` / HTML 块里的 ``` 当成开围栏 → 其后的 8.5MB 表格被当成围栏内容漏拦。
import React from 'react';
import { writeFileSync } from 'node:fs';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { language, syntaxTreeAvailable } from '@codemirror/language';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { ThemeContext } from '../../theme/ThemeProvider';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { textHasHugeMarkdownBlock } from '../../panels/Editor/codemirror-long-line';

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
const TABLE = `| a | b | c |\n|---|---|---|\n${`| ${CELL}| ${CELL}| xyz |\n`.repeat(30000)}`;
const OUT = process.env.R172A_OUT;

it.each([
  ['列表项标记行上开围栏、缩进行收尾', '- ```sh\n  npm i\n  ```\n\n'],
  ['有序列表项标记行上开围栏', '1. ```sh\n   npm i\n   ```\n\n'],
  ['列表项里未闭合的围栏(随列表结束而关闭)', '- item\n\n  ```\n  code\n\n'],
  ['HTML 注释里的围栏行', '<!--\n```\nold\n-->\n\n'],
  ['HTML 块里的围栏行', '<div>\n```\n</div>\n\n'],
])('%s 之后的 8.5MB 表格仍判为超大块', (_name, prefix) => {
  expect(textHasHugeMarkdownBlock(prefix + TABLE)).toBe(true);
});

it('`- ```sh` 列表之后的 8.5MB 表格末尾逐键输入不随表格长度变慢', async () => {
  const utils = render(
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <CodeEditor tabId="/big.md" value={'- ```sh\n  npm i\n  ```\n\n' + TABLE} fileName="big.md" forceLanguage="markdown" />
    </ThemeContext.Provider>,
  );
  await act(async () => {});
  const view = EditorView.findFromDOM(utils.container.querySelector<HTMLElement>('.cm-editor')!)!;
  view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length), scrollIntoView: true });
  const parsing = (): boolean => view.state.facet(language) !== null;
  for (let i = 0; i < 400 && parsing() && !syntaxTreeAvailable(view.state, view.viewport.to); i += 1) {
    await new Promise((r) => setTimeout(r, 50));
  }
  const costs: number[] = [];
  for (let k = 0; k < 3; k++) {
    const head = view.state.selection.main.head;
    const start = performance.now();
    view.dispatch({ changes: { from: head, insert: 'x' }, selection: { anchor: head + 1 }, userEvent: 'input.type' });
    costs.push(performance.now() - start);
  }
  if (OUT) writeFileSync(OUT, JSON.stringify({ parsing: parsing(), costs }));
  expect(Math.max(...costs)).toBeLessThan(400);
}, 90000);
