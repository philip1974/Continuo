// @vitest-environment jsdom
// S5b 切换区分大小写 / 全词 / 正则后,匹配计数与高亮按新选项重建(真实 xterm Terminal + SearchAddon)。
// 上游 @xterm/addon-search 0.16.0 findNext / findPrevious 先写 lastSearchOptions 再判 shouldUpdateHighlighting,
// didOptionsChange 新比新恒为 false:搜索词不变只改选项时不重建高亮、resultCount 停在旧值。Continuo 包装层
// applyTerminalSearchEffect 在 setOptions 时先 clearDecorations(清缓存词)规避。
import { Terminal } from '@xterm/xterm';
import { SearchAddon } from '@xterm/addon-search';
import { afterEach, describe, expect, it } from 'vitest';
import {
  INITIAL_TERMINAL_SEARCH_STATE,
  TERMINAL_SEARCH_HIGHLIGHT_LIMIT,
  applyTerminalSearchEffect,
  terminalSearchReducer,
  type TerminalSearchAction,
  type TerminalSearchState,
} from '@/panels/Terminal/terminal-search-state';

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()?.();
});

async function setup() {
  const term = new Terminal({ cols: 80, rows: 10, scrollback: 1000, allowProposedApi: true });
  const addon = new SearchAddon({ highlightLimit: TERMINAL_SEARCH_HIGHLIGHT_LIMIT });
  term.loadAddon(addon);
  // 选中匹配(term.select)与高亮装饰需要已挂载的终端
  const host = document.createElement('div');
  document.body.appendChild(host);
  term.open(host);
  disposers.push(() => {
    term.dispose();
    host.remove();
  });
  let text = '';
  for (let i = 1; i <= 60; i++) text += `row-${i} Foo foo FOO\r\n`;
  await new Promise<void>((resolve) => term.write(text, resolve));
  const results: Array<{ resultIndex: number; resultCount: number }> = [];
  addon.onDidChangeResults((r) => results.push(r));
  let state: TerminalSearchState = INITIAL_TERMINAL_SEARCH_STATE;
  const dispatch = (action: TerminalSearchAction) => {
    applyTerminalSearchEffect(addon, state, action, term);
    state = terminalSearchReducer(state, action);
  };
  const lastCount = () => results.at(-1)?.resultCount;
  return { term, addon, dispatch, lastCount };
}

const base = { regex: false, caseSensitive: false, wholeWord: false };

describe('S5b 切换选项后计数与高亮按新选项重建', () => {
  it('区分大小写开 → 60,关 → 180', async () => {
    const { dispatch, lastCount } = await setup();
    dispatch({ type: 'setTerm', term: 'foo' });
    expect(lastCount()).toBe(180);
    dispatch({ type: 'setOptions', options: { ...base, caseSensitive: true } });
    expect(lastCount()).toBe(60);
    dispatch({ type: 'setOptions', options: base });
    expect(lastCount()).toBe(180);
  });

  it('全词:`fo` 开全词 → 0,关 → 180;正则:`F.o` 区分大小写下切正则', async () => {
    const { dispatch, lastCount } = await setup();
    dispatch({ type: 'setTerm', term: 'fo' });
    expect(lastCount()).toBe(180);
    dispatch({ type: 'setOptions', options: { ...base, wholeWord: true } });
    expect(lastCount()).toBe(0);
    dispatch({ type: 'setOptions', options: base });
    expect(lastCount()).toBe(180);
    dispatch({ type: 'setTerm', term: 'F.o' });
    dispatch({ type: 'setOptions', options: { ...base, caseSensitive: true } });
    expect(lastCount()).toBe(0);
    dispatch({ type: 'setOptions', options: { ...base, caseSensitive: true, regex: true } });
    expect(lastCount()).toBe(60);
  });

  it('切换后当前匹配仍符合新选项时原地保留(增量),不跳到上一个', async () => {
    const { term, dispatch } = await setup();
    dispatch({ type: 'setTerm', term: 'foo' });
    const before = term.getSelectionPosition();
    // 最后一行 `row-60 Foo foo FOO` 的 FOO 是从底部向上第一个匹配
    expect(before?.start.x).toBe(15);
    dispatch({ type: 'setOptions', options: { ...base, wholeWord: true } });
    expect(term.getSelectionPosition()).toEqual(before);
  });

  it('切换选项后有新输出,addon 自动重搜沿用新选项', async () => {
    const { term, dispatch, lastCount } = await setup();
    dispatch({ type: 'setTerm', term: 'foo' });
    dispatch({ type: 'setOptions', options: { ...base, caseSensitive: true } });
    expect(lastCount()).toBe(60);
    await new Promise<void>((resolve) => term.write('extra foo FOO\r\n', resolve));
    // SearchAddon 输出后 200ms 防抖重搜
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(lastCount()).toBe(61);
  });
});
