// @vitest-environment jsdom
// BDD: code-editor-language / Markdown 源码模式里超大的叶子块不挂解析,每键耗时与块长无关(边界审计第 168 轮)
// Markdown 源码模式里一个很大的叶子块(GFM 表格 / 不含空行的段落):@lezer/markdown 把叶子块的所有行放在一次 advance() 里
// 收完,CodeMirror 的解析时间片(每次事务 20ms)打不断 —— 光标在块里靠后的位置时每敲一个字符都把「块首 → 可视范围」同步重解析
// 两遍(8.5MB 表格每键约 1.25 秒,28MB 约 4.2 秒;随块长线性)。期望:每键耗时与块长无关(超限时不挂解析器,同超长行保护)。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { language, syntaxTreeAvailable } from '@codemirror/language';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { ThemeContext } from '../../theme/ThemeProvider';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { languageIdentity, textHasHugeMarkdownBlock } from '../../panels/Editor/codemirror-long-line';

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
const PARA_LINE = `${'lorem ipsum dolor sit amet '.repeat(11)}xyz\n`;

async function typingCostAtEnd(value: string): Promise<{ cost: number; viewport: number }> {
  const utils = render(
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <CodeEditor tabId="/big.md" value={value} fileName="big.md" forceLanguage="markdown" />
    </ThemeContext.Provider>,
  );
  await act(async () => {});
  const view = EditorView.findFromDOM(utils.container.querySelector<HTMLElement>('.cm-editor')!)!;
  view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length), scrollIntoView: true });
  // 等后台解析推进到可视范围(用户停下来几秒后的常态;解析没跟上时事务里只做 20ms,测不出来)
  // 修复后超限的文档不挂解析(language facet 为 null):无需等
  const parsing = (): boolean => view.state.facet(language) !== null;
  for (let i = 0; i < 400 && parsing() && !syntaxTreeAvailable(view.state, view.viewport.to); i += 1) {
    await new Promise((r) => setTimeout(r, 50));
  }
  expect(!parsing() || syntaxTreeAvailable(view.state, view.viewport.to)).toBe(true);
  const head = view.state.selection.main.head;
  const start = performance.now();
  view.dispatch({ changes: { from: head, insert: 'x' }, selection: { anchor: head + 1 }, userEvent: 'input.type' });
  return { cost: performance.now() - start, viewport: view.viewport.to - view.viewport.from };
}

it('3 万行(8.5MB)的 Markdown 表格末尾逐键输入:单键同步耗时不随表格长度增长', async () => {
  const { cost, viewport } = await typingCostAtEnd(`| a | b | c |\n|---|---|---|\n${ROW.repeat(30000)}`);
  // 可视范围只有几十行(不是 jsdom 把整篇当可视区)
  expect(viewport).toBeLessThan(50_000);
  expect(cost).toBeLessThan(400);
}, 60000);

it('3 万行不含空行的 Markdown 段落(9MB)末尾逐键输入:单键同步耗时不随段落长度增长', async () => {
  const { cost, viewport } = await typingCostAtEnd(PARA_LINE.repeat(30000));
  expect(viewport).toBeLessThan(50_000);
  expect(cost).toBeLessThan(400);
}, 60000);

it('判定:连续非空行总长达到 300 万字符才算;空行隔开的大文档、小文档不算', () => {
  expect(textHasHugeMarkdownBlock(ROW.repeat(30000))).toBe(true);
  expect(textHasHugeMarkdownBlock(`${PARA_LINE}\n`.repeat(30000))).toBe(false);
  expect(textHasHugeMarkdownBlock(`${PARA_LINE.repeat(5000)}\n  \t\r\n${PARA_LINE.repeat(5000)}`)).toBe(false);
  expect(textHasHugeMarkdownBlock(PARA_LINE.repeat(100))).toBe(false);
  expect(textHasHugeMarkdownBlock(`x\n\n${'a'.repeat(3_000_000)}`)).toBe(true);
});

it('普通大小的 Markdown 照常挂解析;超限的保留语言身份(仍是 Markdown)', async () => {
  const mount = async (value: string): Promise<EditorView> => {
    const utils = render(
      <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
        <CodeEditor tabId="/n.md" value={value} fileName="n.md" forceLanguage="markdown" />
      </ThemeContext.Provider>,
    );
    await act(async () => {});
    return EditorView.findFromDOM(utils.container.querySelector<HTMLElement>('.cm-editor')!)!;
  };
  const small = await mount('# 标题\n\n| a |\n|---|\n| 1 |\n');
  expect(small.state.facet(language)).not.toBeNull();
  cleanup();
  const huge = await mount(ROW.repeat(12000));
  expect(huge.state.facet(language)).toBeNull();
  expect(languageIdentity(huge.state)?.name).toBe(languageIdentity(small.state)?.name);
}, 60000);
