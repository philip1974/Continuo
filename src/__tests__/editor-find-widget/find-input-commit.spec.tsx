// @vitest-environment jsdom
// BDD:查找框 / 替换框在 input 事件即提交(VSCode findInput onDidChange;菜单粘贴 / 拖入 / 输入法鼠标选词不触发按键),组字中不提交;
// 非正则查找 / 替换按字面量(VSCode TextModelSearch / ReplacePattern.fromStaticValue);输入查找词时选中起点之后的第一个匹配
//(VSCode findOnType + cursorMoveOnType);面板关着时 ⌘G / ⇧⌘G 先打开(焦点不动,查找词为空时带入光标处单词)再跳(VSCode
// MatchFindAction)。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { getSearchQuery, searchPanelOpen } from '@codemirror/search';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { editorFindHistory } from '../../panels/Editor/find-widget-model';
import {
  findNextMatch,
  findPreviousMatch,
  openFindPanel,
  openReplacePanel,
  replaceAllMatches,
  selectAllMatches,
} from '../../panels/Editor/codemirror-find';
import { ThemeContext } from '../../theme/ThemeProvider';
import { setLocale } from '../../i18n';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

async function mount(value: string): Promise<EditorView> {
  const utils = render(
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <CodeEditor tabId="/commit.ts" value={value} fileName="commit.ts" />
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

/** 只改值并派发 input 事件(菜单粘贴 / insertText / 拖入:没有 keydown / keyup)。 */
function inputOnly(view: EditorView, name: 'search' | 'replace', text: string, isComposing = false): void {
  act(() => {
    const input = field(view, name);
    input.value = text;
    input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing, inputType: 'insertFromPaste' }));
  });
}

function compose(view: EditorView, name: 'search' | 'replace', type: 'compositionstart' | 'compositionend'): void {
  act(() => void field(view, name).dispatchEvent(new CompositionEvent(type, { bubbles: true })));
}

function pressIn(view: EditorView, name: string, init: KeyboardEventInit, type = 'keydown'): void {
  act(() => {
    field(view, name).dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init }));
  });
}

const open = (view: EditorView) => act(() => void openFindPanel(view));
const select = (view: EditorView, anchor: number, head = anchor) =>
  act(() => view.dispatch({ selection: { anchor, head }, userEvent: 'select' }));
const doc = (view: EditorView) => view.state.doc.toString();
const sel = (view: EditorView) => [view.state.selection.main.from, view.state.selection.main.to];
const countText = (view: EditorView) => view.dom.querySelector('.cm-search .cm-search-count')?.textContent;
const ENTER = { key: 'Enter', keyCode: 13 } as const;
const ESC = { key: 'Escape', keyCode: 27 } as const;

beforeEach(() => {
  setLocale('zh');
  editorFindHistory.clear();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => cleanup());

describe('input 事件即提交查询(不依赖 keyup)', () => {
  it('查找框粘贴 / insertText 只有 input 事件:查询与计数随之更新,回车跳到新查找词的匹配', async () => {
    const view = await mount('\ntop a\nneedlezz b\ntop c\nalpha\n'); // 光标在空行:⌘F 不带入单词
    open(view);
    inputOnly(view, 'search', 'top');
    expect(getSearchQuery(view.state).search).toBe('top');
    expect(countText(view)).toBe('1 / 2');
    inputOnly(view, 'search', 'needlezz');
    expect(getSearchQuery(view.state).search).toBe('needlezz');
    pressIn(view, 'search', ENTER);
    expect(view.state.sliceDoc(...(sel(view) as [number, number]))).toBe('needlezz');
    inputOnly(view, 'search', 'alpha');
    expect(countText(view)).toBe('1 / 1');
  });

  it('替换框粘贴后替换 / 全部替换写入框里的当前值(不写旧文本)', async () => {
    const view = await mount('foo\nfoo\n');
    act(() => void openReplacePanel(view));
    inputOnly(view, 'search', 'foo');
    inputOnly(view, 'replace', 'OLD');
    inputOnly(view, 'replace', 'NEW');
    act(() => void replaceAllMatches(view));
    expect(doc(view)).toBe('NEW\nNEW\n');
  });

  it('替换前读取框里的当前值:值被改掉但没有任何事件时,替换仍用框里的值', async () => {
    const view = await mount('foo foo\n');
    act(() => void openReplacePanel(view));
    inputOnly(view, 'search', 'foo');
    inputOnly(view, 'replace', 'OLD');
    act(() => void (field(view, 'replace').value = 'NEW'));
    act(() => field(view, 'replace').closest('.cm-search')!.querySelector<HTMLButtonElement>('button[name="replaceAll"]')!.click());
    expect(doc(view)).toBe('NEW NEW\n');
  });

  it('输入法组字中不提交(input 事件与 keyup 都不提交),compositionend 后提交', async () => {
    const view = await mount('\nni hao\n你好\n');
    open(view);
    compose(view, 'search', 'compositionstart');
    inputOnly(view, 'search', 'ni', true);
    pressIn(view, 'search', { key: 'i', keyCode: 229, isComposing: true }, 'keyup');
    expect(getSearchQuery(view.state).search).toBe('');
    act(() => void (field(view, 'search').value = '你'));
    compose(view, 'search', 'compositionend');
    expect(getSearchQuery(view.state).search).toBe('你');
    expect(countText(view)).toBe('1 / 1');
  });
});

describe('非正则查找 / 替换按字面量(反斜杠不是转义)', () => {
  it('查 \\n 只匹配字面「\\n」,不匹配换行;C:\\temp 能查到', async () => {
    const view = await mount('a\\nb\nC:\\temp\nx\ny\n');
    open(view);
    inputOnly(view, 'search', '\\n');
    expect(countText(view)).toBe('1 / 1');
    inputOnly(view, 'search', 'a\\nb');
    expect(countText(view)).toBe('1 / 1');
    inputOnly(view, 'search', 'C:\\temp');
    expect(countText(view)).toBe('1 / 1');
  });

  it('⌘F 带入含反斜杠的选区:框里原样显示,不加倍', async () => {
    const view = await mount('a\\nb\n');
    select(view, 0, 4);
    open(view);
    expect(field(view, 'search').value).toBe('a\\nb');
    expect(countText(view)).toBe('1 / 1');
  });

  it('非正则替换文本原样插入 \\t;正则替换仍解析 \\t / \\n', async () => {
    const view = await mount('foo\n');
    act(() => void openReplacePanel(view));
    inputOnly(view, 'search', 'foo');
    inputOnly(view, 'replace', 'a\\tb');
    act(() => void replaceAllMatches(view));
    expect(doc(view)).toBe('a\\tb\n');
    act(() => field(view, 're').click());
    inputOnly(view, 'search', 'a\\\\tb');
    inputOnly(view, 'replace', 'x\\ty\\nz');
    act(() => void replaceAllMatches(view));
    expect(doc(view)).toBe('x\ty\nz\n');
  });
});

describe('输入查找词时选中起点之后的第一个匹配(findOnType)', () => {
  it('从打开面板时的光标起找;回车跳到别处后继续输入仍从起点找;Esc 后选区留在匹配处', async () => {
    const view = await mount('top 1\nmid\ntop 2\ntop 3\n');
    select(view, 6); // 第 2 行行首
    open(view);
    inputOnly(view, 'search', 't');
    expect(sel(view)).toEqual([10, 11]); // 第 3 行的 t
    pressIn(view, 'search', ENTER);
    expect(sel(view)).toEqual([16, 17]);
    inputOnly(view, 'search', 'to');
    expect(sel(view)).toEqual([10, 12]);
    inputOnly(view, 'search', 'top');
    expect(sel(view)).toEqual([10, 13]);
    pressIn(view, 'search', ESC);
    expect(searchPanelOpen(view.state)).toBe(false);
    expect(sel(view)).toEqual([10, 13]);
  });

  it('起点之后没有匹配 → 绕回第一个;清空查找词不移动;组字中不跳', async () => {
    const view = await mount('top 1\nmid\n');
    select(view, 6);
    open(view);
    inputOnly(view, 'search', 'top');
    expect(sel(view)).toEqual([0, 3]);
    select(view, 7);
    inputOnly(view, 'search', '');
    expect(sel(view)).toEqual([7, 7]);
    compose(view, 'search', 'compositionstart');
    inputOnly(view, 'search', 'mi', true);
    expect(sel(view)).toEqual([7, 7]);
    compose(view, 'search', 'compositionend');
    expect(sel(view)).toEqual([6, 8]);
  });

  it('替换后改查找词:从被替换处起点 + 替换文本长度起找(VSCode replace() setStartPosition),不跳过当前选中的下一个匹配', async () => {
    const view = await mount('foo foo foo\n');
    select(view, 0);
    act(() => void openReplacePanel(view));
    inputOnly(view, 'search', 'foo');
    inputOnly(view, 'replace', 'X');
    expect(sel(view)).toEqual([0, 3]);
    act(() => field(view, 'search').closest('.cm-search')!.querySelector<HTMLButtonElement>('button[name="replace"]')!.click());
    expect(doc(view)).toBe('X foo foo\n');
    expect(sel(view)).toEqual([2, 5]);
    inputOnly(view, 'search', 'fo');
    expect(sel(view)).toEqual([2, 4]);
  });

  it('全部替换不改起点(VSCode 替换期间 _ignoreModelContentChanged)', async () => {
    const view = await mount('bar foo bar foo\n');
    select(view, 0);
    act(() => void openReplacePanel(view));
    inputOnly(view, 'search', 'bar');
    inputOnly(view, 'replace', 'X');
    expect(sel(view)).toEqual([0, 3]);
    act(() => void replaceAllMatches(view));
    expect(doc(view)).toBe('X foo X foo\n');
    inputOnly(view, 'search', 'X');
    expect(sel(view)).toEqual([0, 1]);
  });

  it('大文档计数未扫完时回车 / ⌥Enter:扫完后不再被输入时的跳转覆盖', async () => {
    const filler = 'INFO 2026-11-27 worker heartbeat ok\n'.repeat(6400);
    const big = `\nfoo 1\n${filler}foo 2\nfoo 3\n`; // 光标在空行:⌘F 不带入单词
    const second = big.indexOf('foo 2');
    const view = await mount(big);
    select(view, 0);
    open(view);
    const slow = () => {
      let now = 0;
      return vi.spyOn(performance, 'now').mockImplementation(() => (now += 5));
    };
    let clock = slow();
    try {
      inputOnly(view, 'search', 'foo');
      expect(countText(view)).not.toMatch(/ 3$/); // 还没数完
      pressIn(view, 'search', ENTER);
      pressIn(view, 'search', ENTER);
    } finally {
      clock.mockRestore();
    }
    expect(sel(view)).toEqual([second, second + 3]);
    await vi.waitFor(() => expect(countText(view)).toMatch(/ 3$/));
    expect(sel(view)).toEqual([second, second + 3]);
    expect(countText(view)).toBe('2 / 3');

    clock = slow();
    try {
      inputOnly(view, 'search', 'foo ');
      act(() => void selectAllMatches(view));
    } finally {
      clock.mockRestore();
    }
    expect(view.state.selection.ranges).toHaveLength(3);
    await vi.waitFor(() => expect(countText(view)).toMatch(/3$/));
    await new Promise((r) => setTimeout(r, 20));
    expect(view.state.selection.ranges).toHaveLength(3);
  });

  it('大文档逐字键入(input + 默认面板 keyup 提交同一查找词):扫完仍选中起点之后的第一个匹配', async () => {
    const filler = 'INFO 2026-11-27 worker heartbeat ok\n'.repeat(6400);
    const big = `\n${filler}needle 1\n`;
    const view = await mount(big);
    select(view, 0);
    open(view);
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 5));
    try {
      for (const text of ['ne', 'needle']) {
        inputOnly(view, 'search', text);
        pressIn(view, 'search', { key: text.slice(-1) }, 'keyup');
      }
    } finally {
      clock.mockRestore();
    }
    const at = big.indexOf('needle');
    await vi.waitFor(() => expect(sel(view)).toEqual([at, at + 6]));
    expect(countText(view)).toBe('1 / 1');
  });

  it('替换框输入不移动选区', async () => {
    const view = await mount('foo\nfoo\n');
    select(view, 1);
    act(() => void openReplacePanel(view));
    inputOnly(view, 'replace', 'bar');
    expect(sel(view)).toEqual([1, 1]);
  });
});

describe('面板关着时查找下一个 / 上一个(VSCode MatchFindAction)', () => {
  it('查过 top 再 Esc:⌘G 重新显示面板并选中下一个,焦点留在编辑区', async () => {
    const view = await mount('\ntop 1\ntop 2\ntop 3\n');
    open(view);
    inputOnly(view, 'search', 'top');
    expect(sel(view)).toEqual([1, 4]);
    pressIn(view, 'search', ESC);
    expect(searchPanelOpen(view.state)).toBe(false);
    act(() => view.focus());
    act(() => void findNextMatch(view));
    expect(searchPanelOpen(view.state)).toBe(true);
    expect(sel(view)).toEqual([7, 10]);
    expect(view.hasFocus).toBe(true);
    expect(countText(view)).toBe('2 / 3');
    act(() => void findPreviousMatch(view));
    expect(sel(view)).toEqual([1, 4]);
  });

  it('从未查过,光标在 wo|rd:⌘G 带入 word、选中下一个 word,焦点留在编辑区', async () => {
    const view = await mount('word x\nfoo word\n');
    act(() => view.focus());
    select(view, 2);
    act(() => void findNextMatch(view));
    expect(searchPanelOpen(view.state)).toBe(true);
    expect(field(view, 'search').value).toBe('word');
    expect(sel(view)).toEqual([11, 15]);
    expect(view.hasFocus).toBe(true);
    expect(countText(view)).toBe('2 / 2');
  });

  it('光标不挨着单词且从未查过:面板打开、查找框空、焦点不进查找框、选区不动', async () => {
    const view = await mount('a  b\n');
    act(() => view.focus());
    select(view, 2);
    act(() => void findNextMatch(view));
    expect(searchPanelOpen(view.state)).toBe(true);
    expect(field(view, 'search').value).toBe('');
    expect(view.hasFocus).toBe(true);
    expect(sel(view)).toEqual([2, 2]);
  });
});
