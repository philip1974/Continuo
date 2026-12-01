// @vitest-environment jsdom
// BDD:查找不做 Unicode 规范化折叠(VSCode TextModelSearch 按原文匹配):`e` 不匹配 `é`、`か` 不匹配 `が`、`A` 不匹配全角 `Ａ`,
// 预组合 `é` 与 `e` + U+0301 互不匹配。计数 / 回车 / 替换 / 全部替换 / ⌘D / ⇧⌘L 一致;修前 @codemirror/search 的 SearchCursor
// 按 NFKD 比较,全部替换 `café e` 查 `e` 得到 `cafX X`(整个 é 被替换)。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { editorFindHistory } from '../../panels/Editor/find-widget-model';
import { openReplacePanel, replaceAllMatches } from '../../panels/Editor/codemirror-find';
import {
  selectNextOccurrenceSliced,
  selectSelectionMatchesSliced,
} from '../../panels/Editor/codemirror-occurrence-commands';
import { ThemeContext } from '../../theme/ThemeProvider';
import { setLocale } from '../../i18n';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

async function mount(value: string): Promise<EditorView> {
  const utils = render(
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <CodeEditor tabId="/exact.txt" value={value} fileName="exact.txt" />
    </ThemeContext.Provider>,
  );
  await act(async () => {});
  const el = utils.container.querySelector<HTMLElement>('.cm-editor');
  if (!el) throw new Error('no .cm-editor');
  return EditorView.findFromDOM(el)!;
}

function field(view: EditorView, name: string): HTMLInputElement {
  const el = view.dom.querySelector<HTMLInputElement>(`.cm-search input[name="${name}"]`);
  if (!el) throw new Error(`no field ${name}`);
  return el;
}

function input(view: EditorView, name: 'search' | 'replace', text: string): void {
  act(() => {
    const el = field(view, name);
    el.value = text;
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
  });
}

/** 光标放到文档末尾(不挨着单词时 ⌘F 不带入),打开替换面板,输入查找 / 替换词。 */
async function withQuery(value: string, search: string, replace = 'X'): Promise<EditorView> {
  const view = await mount(value);
  act(() => view.dispatch({ selection: { anchor: view.state.doc.length }, userEvent: 'select' }));
  act(() => void openReplacePanel(view));
  input(view, 'search', search);
  input(view, 'replace', replace);
  return view;
}

const doc = (view: EditorView) => view.state.doc.toString();
const countText = (view: EditorView) => view.dom.querySelector('.cm-search .cm-search-count')?.textContent;
const ranges = (view: EditorView) => view.state.selection.ranges.map((r) => [r.from, r.to]);
const clickReplace = (view: EditorView) =>
  act(() => view.dom.querySelector<HTMLButtonElement>('.cm-search button[name="replace"]')!.click());

beforeEach(() => {
  setLocale('zh');
  editorFindHistory.clear();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => cleanup());

describe('查找按原文匹配,不做 Unicode 规范化(VSCode TextModelSearch)', () => {
  it.each([
    ['café e\n', 'e', 'café X\n'],
    ['かが\n', 'か', 'Xが\n'],
    ['año n\n', 'n', 'año X\n'],
    ['über u\n', 'u', 'über X\n'],
    ['Ａ A\n', 'A', 'Ａ X\n'],
  ])('%j 查 %j:计数只算原文相同的,全部替换不动带变音符号 / 全角的字', async (text, search, replaced) => {
    const view = await withQuery(text, search);
    expect(countText(view)).toBe('1 / 1');
    act(() => void replaceAllMatches(view));
    expect(doc(view)).toBe(replaced);
  });

  it('组合字符:查 e 匹配 e + U+0301 里的 e(VSCode 同);预组合 é 与 e + U+0301 互不匹配', async () => {
    const view = await withQuery('é é\n', 'é');
    expect(countText(view)).toBe('1 / 1');
    expect(ranges(view)).toEqual([[3, 4]]);
    input(view, 'search', 'é');
    expect(countText(view)).toBe('1 / 1');
    expect(ranges(view)).toEqual([[0, 2]]);
    input(view, 'search', 'e');
    expect(countText(view)).toBe('1 / 1');
    act(() => void replaceAllMatches(view));
    expect(doc(view)).toBe('X́ é\n');
  });

  it('不区分大小写:É 匹配 é,仍不匹配 e', async () => {
    const view = await withQuery('É e é\n', 'é');
    expect(countText(view)).toBe('1 / 2');
    expect(ranges(view)).toEqual([[0, 1]]);
    act(() => void replaceAllMatches(view));
    expect(doc(view)).toBe('X e X\n');
  });

  it('单个替换:跳过 é,只替换独立的 e', async () => {
    const view = await withQuery('café e e\n', 'e');
    expect(ranges(view)).toEqual([[5, 6]]);
    clickReplace(view);
    expect(doc(view)).toBe('café X e\n');
    expect(ranges(view)).toEqual([[7, 8]]);
    clickReplace(view);
    expect(doc(view)).toBe('café X X\n');
  });
});

describe('⌘D / ⇧⌘L 同样按原文匹配(VSCode MultiCursorSession 经 TextModel.findNextMatch)', () => {
  it('选中 e:⌘D 跳过 é 加下一个 e;⇧⌘L 只选独立的 e', async () => {
    const view = await mount('e café e\n');
    act(() => view.dispatch({ selection: { anchor: 0, head: 1 } }));
    act(() => void selectNextOccurrenceSliced(view));
    expect(ranges(view)).toEqual([
      [0, 1],
      [7, 8],
    ]);
    act(() => view.dispatch({ selection: { anchor: 0, head: 1 } }));
    act(() => void selectSelectionMatchesSliced(view));
    expect(ranges(view)).toEqual([
      [0, 1],
      [7, 8],
    ]);
  });

  it('选中 か:⇧⌘L 不选 が', async () => {
    const view = await mount('か が か\n');
    act(() => view.dispatch({ selection: { anchor: 0, head: 1 } }));
    act(() => void selectSelectionMatchesSliced(view));
    expect(ranges(view)).toEqual([
      [0, 1],
      [4, 5],
    ]);
  });
});
