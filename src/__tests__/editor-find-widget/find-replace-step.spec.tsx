// @vitest-environment jsdom
// BDD:查找面板的「替换」一次一步、空匹配(正则 ^ / $ / x* / \b)回车逐个前进(对齐 VSCode findModel 的 replace() 与
// _moveToNextMatch / _moveToPrevMatch 的空匹配处理)。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, StateEffect } from '@codemirror/state';
import { undo } from '@codemirror/commands';
import { basicSetup } from 'codemirror';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { markdownCodeBlockTheme } from '../../panels/Editor/code-editor-theme';
import { editorFindHistory } from '../../panels/Editor/find-widget-model';
import { findNextMatch, findPreviousMatch, openFindPanel, revealMatch } from '../../panels/Editor/codemirror-find';
import { ThemeContext } from '../../theme/ThemeProvider';
import { setLocale, t } from '../../i18n';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

async function mount(value: string): Promise<EditorView> {
  const utils = render(
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <CodeEditor tabId="/replace.txt" value={value} fileName="replace.txt" />
    </ThemeContext.Provider>,
  );
  await act(async () => {});
  const el = utils.container.querySelector<HTMLElement>('.cm-editor');
  if (!el) throw new Error('no .cm-editor');
  const view = EditorView.findFromDOM(el)!;
  act(() => void openFindPanel(view));
  return view;
}

function field(view: EditorView, name: 'search' | 'replace' | 'case' | 're' | 'word' | 'inSelection'): HTMLInputElement {
  const el = view.dom.querySelector<HTMLInputElement>(`.cm-search input[name="${name}"]`);
  if (!el) throw new Error(`no field ${name}`);
  return el;
}

/** 在查找 / 替换框里输入(面板在 keyup 时提交查询)。 */
function type(view: EditorView, name: 'search' | 'replace', text: string): void {
  act(() => {
    const input = field(view, name);
    input.value = text;
    input.dispatchEvent(new KeyboardEvent('keyup', { key: text.slice(-1) || 'Backspace', bubbles: true }));
  });
}

function enter(view: EditorView, name: 'search' | 'replace', shiftKey = false): void {
  act(() => {
    field(view, name).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, shiftKey, bubbles: true, cancelable: true }));
  });
}

function clickButton(view: EditorView, name: 'replace' | 'replaceAll' | 'next' | 'prev'): void {
  const button = view.dom.querySelector<HTMLButtonElement>(`.cm-search button[name="${name}"]`);
  if (!button) throw new Error(`no button ${name}`);
  act(() => button.click());
}

function regexp(view: EditorView): void {
  act(() => field(view, 're').click());
}

const sel = (view: EditorView) => [view.state.selection.main.from, view.state.selection.main.to];
const doc = (view: EditorView) => view.state.doc.toString();
const countText = (view: EditorView) => view.dom.querySelector('.cm-search .cm-search-count')?.textContent;

beforeEach(() => {
  setLocale('zh');
  editorFindHistory.clear();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => cleanup());

describe('替换一次一步(VSCode replace():选区是匹配就替换并移到下一个匹配,否则先选中下一个匹配)', () => {
  it('替换按钮:第一次选中匹配,之后每按一次替换一处并选中下一处', async () => {
    const view = await mount('food a food b food c\n');
    type(view, 'search', 'food');
    type(view, 'replace', 'MEAL');
    clickButton(view, 'replace'); // 光标不在匹配上:只选中第一个
    expect(doc(view)).toBe('food a food b food c\n');
    expect(sel(view)).toEqual([0, 4]);
    clickButton(view, 'replace');
    expect(doc(view)).toBe('MEAL a food b food c\n');
    expect(sel(view)).toEqual([7, 11]);
    expect(countText(view)).toBe(t('editor.find.match_count', { n: 1, total: '2' }));
    clickButton(view, 'replace');
    expect(doc(view)).toBe('MEAL a MEAL b food c\n');
    expect(sel(view)).toEqual([14, 18]);
    clickButton(view, 'replace');
    expect(doc(view)).toBe('MEAL a MEAL b MEAL c\n');
  });

  it('替换框回车同替换按钮', async () => {
    const view = await mount('food a food b\n');
    type(view, 'search', 'food');
    type(view, 'replace', 'MEAL');
    enter(view, 'replace');
    enter(view, 'replace');
    expect(doc(view)).toBe('MEAL a food b\n');
    expect(sel(view)).toEqual([7, 11]);
    enter(view, 'replace');
    expect(doc(view)).toBe('MEAL a MEAL b\n');
  });

  // 下一个匹配按替换后的文档重找(VSCode replace() → research(true):先重算匹配再 _moveToNextMatch),不沿用映射过来的旧匹配
  it('替换掉最后一个匹配:光标停在替换出的文字之后,不选中它', async () => {
    const view = await mount('x ab y');
    type(view, 'search', 'ab');
    type(view, 'replace', 'Q');
    clickButton(view, 'replace');
    clickButton(view, 'replace');
    expect(doc(view)).toBe('x Q y');
    expect(sel(view)).toEqual([3, 3]);
    const two = await mount('ab ab');
    type(two, 'search', 'ab');
    type(two, 'replace', 'Q');
    clickButton(two, 'replace');
    clickButton(two, 'replace');
    clickButton(two, 'replace');
    expect(doc(two)).toBe('Q Q');
    expect(sel(two)).toEqual([3, 3]);
  });

  it('替换后才出现的匹配(^a 替换为空)接着选中;替换后不再匹配的旧匹配((?<!b)a → b)不选', async () => {
    const view = await mount('aaa\naaa');
    regexp(view);
    type(view, 'search', '^a');
    clickButton(view, 'replace');
    clickButton(view, 'replace');
    expect(doc(view)).toBe('aa\naaa');
    expect(sel(view)).toEqual([0, 1]);
    clickButton(view, 'replace');
    clickButton(view, 'replace');
    expect(doc(view)).toBe('\naaa');
    cleanup();
    const look = await mount('aa aa');
    regexp(look);
    type(look, 'search', '(?<!b)a');
    type(look, 'replace', 'b');
    clickButton(look, 'replace');
    clickButton(look, 'replace');
    expect(doc(look)).toBe('ba aa');
    expect(sel(look)).toEqual([3, 4]);
  });

  it('替换结果仍匹配(不区分大小写 id=7312 → ID=7312):从替换结尾之后继续,不卡在同一处', async () => {
    const view = await mount('id=7312\nx id=7312\ny id=7312\n');
    type(view, 'search', 'id=7312');
    type(view, 'replace', 'ID=7312');
    for (let i = 0; i < 4; i++) clickButton(view, 'replace');
    expect(doc(view)).toBe('ID=7312\nx ID=7312\ny ID=7312\n');
  });

  it('撤销一步只撤回一次替换', async () => {
    const view = await mount('food a food b\n');
    type(view, 'search', 'food');
    type(view, 'replace', 'MEAL');
    clickButton(view, 'replace');
    clickButton(view, 'replace');
    clickButton(view, 'replace');
    expect(doc(view)).toBe('MEAL a MEAL b\n');
    act(() => void undo(view));
    expect(doc(view)).toBe('MEAL a food b\n');
    act(() => void undo(view));
    expect(doc(view)).toBe('food a food b\n');
  });

  it('正则捕获组 $1 / $2 照常替换', async () => {
    const view = await mount('a=1\nb=2\n');
    regexp(view);
    type(view, 'search', '(\\w)=(\\d)');
    type(view, 'replace', '$2:$1');
    for (let i = 0; i < 3; i++) clickButton(view, 'replace');
    expect(doc(view)).toBe('1:a\n2:b\n');
  });

  // 跨行正则(含 \n / \r / \W,同 VSCode isMultilineRegexSource;这里把 \s 写成 [\s\n]、[^…] 写成 (?:[^…]|\n),语义不变)走 CodeMirror 跨行游标,它从传入的起点截文本:从匹配起点重跑时后顾断言看不到前面的字符、取不到捕获组,
  // 此前把未展开的 `$1` 原样写进文档(全部替换正确)。VSCode findModel.replace 在整篇文档上取捕获组
  it('后顾断言 + 跨行正则:单步替换同样展开 $1 / $&(与全部替换一致)', async () => {
    const view = await mount('a=1, b=2');
    regexp(view);
    type(view, 'search', '(?<==)((?:[^,]|\\n)+)');
    type(view, 'replace', '<$1>');
    for (let i = 0; i < 3; i++) clickButton(view, 'replace');
    expect(doc(view)).toBe('a=<1>, b=<2>');
    const v2 = await mount('x\nfoo.bar baz');
    regexp(v2);
    type(v2, 'search', '(?<=\\.)\\w+[\\s\\n]');
    type(v2, 'replace', '<$&>');
    for (let i = 0; i < 2; i++) clickButton(v2, 'replace');
    expect(doc(v2)).toBe('x\nfoo.<bar >baz');
  });

  // 计数封顶(1000+)时从光标往后搜:匹配可以从一串的中间开始([4,6) 而不是 [3,6)),从行首 / 文档开头重扫得不到同一范围,
  // 仍须从匹配起点取捕获组(此前该处跳过不替换)
  it('计数封顶时光标在一串中间:单步替换照常展开 $1', async () => {
    const view = await mount('xx aaa yy\n' + 'a '.repeat(1001));
    regexp(view);
    type(view, 'search', '(a+)');
    type(view, 'replace', '<$1>');
    act(() => view.dispatch({ selection: { anchor: 4 } }));
    clickButton(view, 'replace');
    expect(sel(view)).toEqual([4, 6]);
    clickButton(view, 'replace');
    expect(doc(view).split('\n')[0]).toBe('xx a<aa> yy');
  });

  // 计数封顶时从光标往后搜:跨行正则(含 \s)的游标从起点截文本,`\b` 在 a、b 之间误判成单词边界 → 此前选中 [2,4) 并替换成
  // `#a<b>cd`(拆开单词)。VSCode 在完整文本上从光标往后找,第一个匹配是 cd
  it('计数封顶时跨行正则从光标往后找:不选中截断处才成立的匹配', async () => {
    const view = await mount('#ab cd\n' + 'w '.repeat(1001));
    regexp(view);
    type(view, 'search', '\\b(\\w+)[\\s\\n]');
    type(view, 'replace', '<$1>');
    act(() => view.dispatch({ selection: { anchor: 2 } }));
    clickButton(view, 'replace');
    expect(sel(view)).toEqual([4, 7]);
    clickButton(view, 'replace');
    expect(doc(view).startsWith('#ab <cd>w w ')).toBe(true);
  });

  // 起点在 pos 的匹配不能因从行首切分而丢掉(VSCode 从光标设 lastIndex 执行):\w+\s 光标在 1 → `aa `,不是 `bbb `
  it('计数封顶时跨行正则:起点落在前一段匹配内部的匹配照常找到并替换', async () => {
    const view = await mount('aaa bbb \n' + 'w '.repeat(1001));
    regexp(view);
    type(view, 'search', '(\\w+)[\\s\\n]');
    type(view, 'replace', '<$1>');
    act(() => view.dispatch({ selection: { anchor: 1 } }));
    clickButton(view, 'replace');
    expect(sel(view)).toEqual([1, 4]);
    clickButton(view, 'replace');
    expect(doc(view).startsWith('a<aa>bbb ')).toBe(true);
  });

  it('计数封顶时跨行正则 + 全字匹配:截断处不当作单词边界', async () => {
    const view = await mount('xab cd\n' + 'w '.repeat(1001));
    regexp(view);
    act(() => field(view, 'word').click());
    type(view, 'search', '\\w+[\\s\\n]');
    act(() => view.dispatch({ selection: { anchor: 1 } }));
    enter(view, 'search');
    expect(sel(view)).toEqual([4, 7]);
  });

  // 核对只看候选前后一段原文:超长单行(压缩 JS)上回车不随光标前的匹配数变慢(从行首扫一遍几百 ms)
  // 计时用例:全量并行跑时负载高偶尔超时,重试(真的变慢每次都超)
  it('计数封顶时跨行正则在 5 MB 单行末尾回车:很快', { retry: 2 }, async () => {
    const view = await mount('a=b+c;if(x){y(z)} '.repeat(280_000));
    regexp(view);
    type(view, 'search', '(?:[^x]|\\n)');
    const end = view.state.doc.length - 100;
    act(() => view.dispatch({ selection: { anchor: end } }));
    const t = performance.now();
    enter(view, 'search');
    expect(performance.now() - t).toBeLessThan(100);
    expect(sel(view)).toEqual([end, end + 1]);
  });

  // 后顾断言 / \B 要看光标之前的文本(VSCode 在带前文的文本上从光标设 lastIndex 执行):此前从截断处找候选,漏掉起点在光标处的
  // 匹配、改选后面的;跨行后顾断言的匹配再也选不到
  it('计数封顶时跨行正则:后顾断言看得到光标前(含上一行)的文本', async () => {
    const view = await mount('x aa bb cc \n' + 'w '.repeat(1001));
    regexp(view);
    type(view, 'search', '(?<=[\\s\\n])\\w+[\\s\\n]');
    act(() => view.dispatch({ selection: { anchor: 5 } }));
    enter(view, 'search');
    expect(sel(view)).toEqual([5, 8]);

    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'if {\n  foo();\n}\n' + '{w '.repeat(1001) } }));
    type(view, 'search', '(?<=\\{[\\s\\n]*)\\w+');
    act(() => view.dispatch({ selection: { anchor: 0 } }));
    enter(view, 'search');
    expect(sel(view)).toEqual([7, 10]);
  });

  // 行首锚定的跨行正则在超长单行中间回车:此前候选在截断处误判成立、核对失败后逐位前移,几百 ms
  // 计时用例:全量并行跑时负载高偶尔超时,重试(真的变慢每次都超)
  it('计数封顶时 ^ 开头的跨行正则在 5 MB 单行中间回车:很快', { retry: 2 }, async () => {
    const view = await mount('a;\n'.repeat(1001) + 'a=b+c;if(x){y(z)} '.repeat(280_000));
    regexp(view);
    type(view, 'search', '^(?:[^;]|\\n)*;');
    act(() => view.dispatch({ selection: { anchor: 3003 + 2_500_000 } }));
    const t = performance.now();
    enter(view, 'search');
    expect(performance.now() - t).toBeLessThan(150);
    expect(sel(view)).toEqual([0, 2]);
  });

  // 自己执行正则时漏了查找范围(q.test):下一个跳到选区外
  it('计数封顶时跨行正则 + 在选区中查找:下一个不越出范围', async () => {
    const view = await mount('w '.repeat(1500) + '\nOUT w w \n');
    regexp(view);
    type(view, 'search', '\\w[\\s\\n]');
    act(() => view.dispatch({ selection: { anchor: 0, head: 3000 } }));
    act(() => field(view, 'inSelection').click());
    act(() => view.dispatch({ selection: { anchor: 2999 } }));
    enter(view, 'search');
    expect(sel(view)[1]).toBeLessThanOrEqual(3000);
  });

  // 范围判定不成立的匹配从它的终点继续(同游标):此前逐位重试,选中计数 / 全部替换都没有的 `aa `,长行上回车几秒
  it('计数封顶时跨行正则 + 在选区中查找:越界的匹配整体跳过,不从中间再找', async () => {
    const view = await mount('aaaaa b ' + 'w '.repeat(1200));
    regexp(view);
    type(view, 'search', '[aw]+[\\s\\n]');
    act(() => view.dispatch({ selection: { anchor: 3, head: view.state.doc.length } }));
    act(() => field(view, 'inSelection').click());
    act(() => view.dispatch({ selection: { anchor: 0 } }));
    enter(view, 'search');
    expect(sel(view)).toEqual([8, 10]);
  });

  // 被拒(非全字)的匹配不算「上一个匹配」:其终点处的空匹配同打过补丁的游标(scripts/vite-codemirror-search.ts)照样是匹配,
  // 计数 / 全部替换也有它(见 multiline-empty-at-start.spec.ts)
  it('计数封顶时跨行正则 + 全字匹配:被拒匹配终点处的空匹配与游标同口径', async () => {
    // 空匹配本身两侧须都不是单词字符(VSCode isValidMatch):被拒的 `b-` 终点 4 在 `-` 与 `.` 之间
    const view = await mount('xab-.c\n' + 'w\n'.repeat(1500));
    regexp(view);
    act(() => field(view, 'word').click());
    type(view, 'search', 'b-|[\\s\\n]*');
    act(() => view.dispatch({ selection: { anchor: 1 } }));
    enter(view, 'search');
    // 同打过补丁的 q.getCursor(state, 1) 的第一个结果:b- 被拒,其终点处的空匹配
    expect(sel(view)).toEqual([4, 4]);
  });

  // u 标志下从代理对中间设 lastIndex 会退回到它的开头:此前空匹配正则在 emoji 前回车停在原地
  it('计数封顶时空匹配跨行正则在 emoji 前回车照常前进', async () => {
    const view = await mount('a\u{1F600}b\n' + 'c\n'.repeat(1500));
    regexp(view);
    type(view, 'search', '[\\s\\n]*');
    act(() => view.dispatch({ selection: { anchor: 1 } }));
    enter(view, 'search');
    expect(sel(view)[0]).toBeGreaterThan(1);
  });

  it('大文档计数分片期间(计数未完成)替换同样一次一步', async () => {
    const filler = 'INFO 2026-11-27 worker heartbeat ok\n'.repeat(6400);
    const view = await mount(`food\n${filler}food\n`);
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 5));
    try {
      type(view, 'search', 'food');
      type(view, 'replace', 'MEAL');
      clickButton(view, 'replace');
      expect(sel(view)).toEqual([0, 4]);
      clickButton(view, 'replace');
      expect(doc(view).startsWith('MEAL\n')).toBe(true);
      expect(sel(view)[0]).toBe(doc(view).lastIndexOf('food'));
      clickButton(view, 'replace');
      expect(doc(view).endsWith('MEAL\n')).toBe(true);
      expect(doc(view)).not.toContain('food');
    } finally {
      clock.mockRestore();
    }
  });

  it('替换 ^ 为「> 」一次一行;全部替换 ^ 每行一次', async () => {
    const view = await mount('a\nb\nc');
    regexp(view);
    type(view, 'search', '^');
    type(view, 'replace', '> ');
    clickButton(view, 'replace'); // 光标在第 1 行行首空匹配上:直接替换
    expect(doc(view)).toBe('> a\nb\nc');
    clickButton(view, 'replace');
    expect(doc(view)).toBe('> a\n> b\nc');
    clickButton(view, 'replace');
    expect(doc(view)).toBe('> a\n> b\n> c');
    cleanup();

    const all = await mount('a\nb\nc');
    regexp(all);
    type(all, 'search', '^');
    type(all, 'replace', '> ');
    clickButton(all, 'replaceAll');
    expect(doc(all)).toBe('> a\n> b\n> c');
  });
});

describe('视口外的匹配滚到中央,视口内不滚(VSCode revealRangeInCenterIfOutsideViewport,按匹配范围本身)', () => {
  type Rect = { top: number; bottom: number; left: number; right: number };
  const rect = (top: number): Rect => ({ top, bottom: top + 15, left: 0, right: 10 });
  /** 编辑区可见范围 0–100px;coords:各位置的坐标(null = 未渲染)。 */
  function stubLayout(view: EditorView, coords: (pos: number) => Rect | null) {
    vi.spyOn(view.scrollDOM, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 100));
    vi.spyOn(view, 'coordsAtPos').mockImplementation((pos: number) => coords(pos));
  }
  const yOf = (effect: { value: unknown }) => (effect.value as { y?: string }).y;
  afterEach(() => vi.restoreAllMocks());

  it('自动换行的长段落:所在行块超出视口,但匹配本身在视口内 → 不滚;匹配在视口外 / 未渲染 → 居中', async () => {
    const view = await mount(`${'word '.repeat(400)}needle\n`);
    // 整个段落行块远超视口(修前按行块判断,一律居中)
    vi.spyOn(view, 'lineBlockAt').mockReturnValue({ top: -2000, bottom: 3000 } as ReturnType<EditorView['lineBlockAt']>);
    const at = view.state.doc.toString().indexOf('needle');
    const range = EditorSelection.range(at, at + 6);
    stubLayout(view, () => rect(40));
    expect(yOf(revealMatch(view, range))).toBe('nearest');
    stubLayout(view, () => rect(400));
    expect(yOf(revealMatch(view, range))).toBe('center');
    stubLayout(view, () => null);
    expect(yOf(revealMatch(view, range))).toBe('center');
  });

  it('替换后选中的下一个匹配在视口外 → 居中(同查找跳转)', async () => {
    const view = await mount('food a\nfood b\n');
    type(view, 'search', 'food');
    type(view, 'replace', 'MEAL');
    clickButton(view, 'replace'); // 先选中第一个
    expect(sel(view)).toEqual([0, 4]);
    const ys: (string | undefined)[] = [];
    act(() =>
      view.dispatch({
        effects: StateEffect.appendConfig.of(
          EditorView.updateListener.of((u) => {
            for (const tr of u.transactions)
              if (tr.isUserEvent('input.replace'))
                for (const e of tr.effects) if (e.value && typeof e.value === 'object' && 'yMargin' in e.value) ys.push(yOf(e));
          }),
        ),
      }),
    );
    stubLayout(view, (pos) => (pos >= 7 ? rect(400) : rect(10)));
    clickButton(view, 'replace');
    expect(doc(view)).toBe('MEAL a\nfood b\n');
    expect(sel(view)).toEqual([7, 11]);
    expect(ys).toEqual(['center']);
  });
});

describe('空匹配回车逐个前进(VSCode _moveToNextMatch:下一个匹配为空且就在选区处 → 从下一位置再找)', () => {
  it('^:回车逐行,到尾绕回;⇧回车逐行往回', async () => {
    const view = await mount('a\nb\nc');
    regexp(view);
    type(view, 'search', '^');
    const starts: number[] = [];
    for (let i = 0; i < 4; i++) {
      enter(view, 'search');
      starts.push(sel(view)[0]!);
    }
    expect(starts).toEqual([2, 4, 0, 2]);
    expect(countText(view)).toBe(t('editor.find.match_count', { n: 2, total: '3' }));
    const back: number[] = [];
    for (let i = 0; i < 3; i++) {
      enter(view, 'search', true);
      back.push(sel(view)[0]!);
    }
    expect(back).toEqual([0, 4, 2]);
  });

  it('$ / x* / \\b 与 ⌘G(findNextMatch)、面板按钮同样前进', async () => {
    const view = await mount('ab\ncd\n');
    regexp(view);
    type(view, 'search', '$');
    const ends: number[] = [];
    for (let i = 0; i < 3; i++) {
      act(() => void findNextMatch(view));
      ends.push(sel(view)[0]!);
    }
    expect(ends).toEqual([2, 5, 6]);
    act(() => void findPreviousMatch(view));
    expect(sel(view)).toEqual([5, 5]);

    type(view, 'search', '\\b');
    act(() => view.dispatch({ selection: { anchor: 0 } }));
    const bounds: number[] = [];
    for (let i = 0; i < 3; i++) {
      clickButton(view, 'next');
      bounds.push(sel(view)[0]!);
    }
    expect(bounds).toEqual([2, 3, 5]);
    clickButton(view, 'prev');
    expect(sel(view)).toEqual([3, 3]);

    type(view, 'search', 'x*');
    act(() => view.dispatch({ selection: { anchor: 0 } }));
    enter(view, 'search');
    expect(sel(view)).toEqual([1, 1]);
  });

  it('计数封顶 1000+ 时(退回逐次搜索)^ 回车同样逐行', async () => {
    const view = await mount('x\n'.repeat(1500));
    regexp(view);
    type(view, 'search', '^');
    expect(countText(view)).toBe(t('editor.find.match_count', { n: 1, total: '1000+' }));
    act(() => view.dispatch({ selection: { anchor: 1200 * 2 } }));
    enter(view, 'search');
    expect(sel(view)).toEqual([1201 * 2, 1201 * 2]);
    enter(view, 'search', true);
    expect(sel(view)).toEqual([1200 * 2, 1200 * 2]);
    act(() => void findNextMatch(view));
    expect(sel(view)).toEqual([1201 * 2, 1201 * 2]);
  });

  it('Markdown 代码块(Crepe 的 CodeMirror)查找框回车同样逐行', () => {
    const parent = document.body.appendChild(document.createElement('div'));
    const view = new EditorView({ parent, state: EditorState.create({ doc: 'a\nb\nc', extensions: [basicSetup, markdownCodeBlockTheme] }) });
    act(() => void openFindPanel(view));
    regexp(view);
    type(view, 'search', '^');
    enter(view, 'search');
    enter(view, 'search');
    expect(sel(view)).toEqual([4, 4]);
    view.destroy();
    parent.remove();
  });
});

describe('正则替换文本(VSCode replacePattern.ts parseReplaceString)', () => {
  it('$0 与 $& 都是整个匹配;$0 后的数字是普通字符($01 = 整个匹配 + 1)', async () => {
    const view = await mount('abc\n');
    regexp(view);
    type(view, 'search', 'b');
    type(view, 'replace', '<$0|$&>');
    clickButton(view, 'replaceAll');
    expect(doc(view)).toBe('a<b|b>c\n');
    type(view, 'search', '(b)');
    type(view, 'replace', '[$01$1]');
    clickButton(view, 'replace'); // 第一次选中
    clickButton(view, 'replace');
    expect(doc(view)).toBe('a<[b1b]|b>c\n');
  });

  // VSCode parseReplaceString:\u \l 把下一个引用的首字符改大 / 小写,\U \L 改整个引用;可叠加(\u\u\u$1 改前三个字符);
  // 只作用于下一个 $n / $&,后面没有引用时这两个字符也不输出
  it('\\u \\l \\U \\L 改写下一个捕获组的大小写', async () => {
    const view = await mount('abc abc');
    regexp(view);
    type(view, 'search', '(a)bc');
    type(view, 'replace', '\\u$1x\\U$1');
    clickButton(view, 'replaceAll');
    expect(doc(view)).toBe('AxA AxA');
    cleanup();
    const more = await mount('hello WORLD');
    regexp(more);
    type(more, 'search', '(\\w+) (\\w+)');
    type(more, 'replace', '\\u\\u$1-\\L$2-\\l$2-\\U$&\\u');
    clickButton(more, 'replaceAll');
    expect(doc(more)).toBe('HEllo-world-wORLD-HELLO WORLD');
    cleanup();
    // 引用不存在的捕获组(原样留下 $2)也用掉攒着的操作,不漏给下一个引用
    const none = await mount('a b');
    regexp(none);
    type(none, 'search', '(a)');
    type(none, 'replace', '\\U$2$1');
    clickButton(none, 'replaceAll');
    expect(doc(none)).toBe('$2a b');
  });

  it('\\r 不是转义(VSCode 只认 \\n / \\t / \\\\):原样插入反斜杠 + r', async () => {
    const view = await mount('abc\n');
    regexp(view);
    type(view, 'search', 'b');
    type(view, 'replace', 'x\\ry\\nz');
    clickButton(view, 'replaceAll');
    expect(doc(view)).toBe('ax\\ry\nzc\n');
  });

  // 此前先去转义再展开 `$`:`\$1` 成了反斜杠 + 捕获组;VSCode 反斜杠后的其它字符两个都原样
  it('\\$1 是字面 \\$1(反斜杠后的 $ 不引用捕获组);\\\\$1 仍是反斜杠 + 捕获组', async () => {
    const view = await mount('ab ab\n');
    regexp(view);
    type(view, 'search', '(a)');
    type(view, 'replace', '\\$1');
    clickButton(view, 'replace'); // 第一次选中
    clickButton(view, 'replace');
    expect(doc(view)).toBe('\\$1b ab\n');
    type(view, 'replace', '\\\\$1');
    clickButton(view, 'replace');
    expect(doc(view)).toBe('\\$1b \\ab\n');
  });

  // VSCode parseReplaceString 遇到 `$` 后跟其它字符时越过它:`$\n` 是字面 `$\n`(此前 `\n` 仍转成换行)
  it('$ 后跟其它字符两个都原样:$\\n 不转义', async () => {
    const view = await mount('abc\n');
    regexp(view);
    type(view, 'search', 'b');
    type(view, 'replace', '$\\n$x');
    clickButton(view, 'replaceAll');
    expect(doc(view)).toBe('a$\\n$xc\n');
  });

  it('Markdown 代码块(Crepe 的 CodeMirror)的 $0 同样是整个匹配', () => {
    const parent = document.body.appendChild(document.createElement('div'));
    const view = new EditorView({ parent, state: EditorState.create({ doc: 'abc', extensions: [basicSetup, markdownCodeBlockTheme] }) });
    act(() => void openFindPanel(view));
    regexp(view);
    type(view, 'search', 'b');
    type(view, 'replace', '<$0>');
    clickButton(view, 'replaceAll');
    expect(doc(view)).toBe('a<b>c');
    view.destroy();
    parent.remove();
  });
});

describe('替换框 ⌘Enter(VSCode mac:替换框获焦时 = 全部替换)', () => {
  function press(view: EditorView, init: KeyboardEventInit): void {
    act(() => {
      field(view, 'replace').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true, ...init }));
    });
  }

  it('mac:⌘Enter 全部替换(正则 $1 / \\n 一次替换全部)', async () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      const view = await mount('f1 f1 f1\n');
      regexp(view);
      type(view, 'search', '(f)1');
      type(view, 'replace', '1\\n$1');
      press(view, { metaKey: true });
      expect(doc(view)).toBe('1\nf 1\nf 1\nf\n');
    } finally {
      platform.mockRestore();
    }
  });

  it('非 mac 的 Ctrl+Enter、mac 的 Ctrl+Enter 不替换(VSCode 在多行替换框里插入换行;不再落到 CodeMirror 自己的 replaceNext)', async () => {
    const view = await mount('foo foo\n');
    type(view, 'search', 'foo');
    type(view, 'replace', 'X');
    press(view, { ctrlKey: true });
    press(view, { ctrlKey: true });
    expect(doc(view)).toBe('foo foo\n');
    // 带修饰键的面板键照常:Ctrl+Alt+Enter 全部替换
    press(view, { ctrlKey: true, altKey: true });
    expect(doc(view)).toBe('X X\n');
  });
});

describe('查找框带 ⌘ / ⌃ 的回车(VSCode 查找框只绑定无修饰 Enter / ⇧Enter)', () => {
  function press(view: EditorView, init: KeyboardEventInit): void {
    act(() => {
      field(view, 'search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true, ...init }));
    });
  }

  it('⌘Enter / Ctrl+Enter / ⇧⌘Enter 不跳转(不再落到 CodeMirror 自己的 findNext / findPrevious);⌥Enter 仍全选匹配;Enter / ⇧Enter 照常', async () => {
    const view = await mount('foo 1\nfoo 2\nfoo 3\nfoo 4\n');
    type(view, 'search', 'foo');
    const before = sel(view);
    press(view, { metaKey: true });
    press(view, { ctrlKey: true });
    press(view, { metaKey: true, shiftKey: true });
    press(view, { ctrlKey: true, shiftKey: true });
    expect(sel(view)).toEqual(before);
    expect(view.state.selection.ranges).toHaveLength(1);
    enter(view, 'search');
    enter(view, 'search');
    expect(sel(view)).toEqual([6, 9]);
    enter(view, 'search', true);
    expect(sel(view)).toEqual([0, 3]);
    press(view, { altKey: true });
    expect(view.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([[0, 3], [6, 9], [12, 15], [18, 21]]);
  });
});

describe('查找词为空 / 正则无效时替换 / 全部替换什么也不做(VSCode 无匹配时不动、焦点留原处)', () => {
  it('焦点留在替换框,文档不变', async () => {
    const view = await mount('a(b\n');
    type(view, 'search', ''); // 打开时带入了光标处单词 a
    type(view, 'replace', 'X');
    act(() => field(view, 'replace').focus());
    clickButton(view, 'replace');
    expect(document.activeElement).toBe(field(view, 'replace'));
    clickButton(view, 'replaceAll');
    expect(document.activeElement).toBe(field(view, 'replace'));
    regexp(view);
    type(view, 'search', 'a(');
    act(() => field(view, 'replace').focus());
    clickButton(view, 'replace');
    clickButton(view, 'replaceAll');
    enter(view, 'replace');
    expect(document.activeElement).toBe(field(view, 'replace'));
    expect(doc(view)).toBe('a(b\n');
  });
});
