// @vitest-environment jsdom
// BDD:查找面板 ⌘F 带入光标处单词(VSCode editor.find.seedSearchStringFromSelection 默认 always)、在选区中查找(⌥⌘L / Alt+L)、
// 保留大小写(⌥⌘P / Alt+P)、选中所有匹配(⌥Enter;查找框里 ⇧⌘L)与全部替换(⌘⌥Enter)。
// jsdom 平台非 mac:CodeMirror 的 Mod = Ctrl,快捷键取 Windows / Linux 变体;mac 变体由 e2e 覆盖。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { getSearchQuery } from '@codemirror/search';
import { undo } from '@codemirror/commands';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { editorFindHistory } from '../../panels/Editor/find-widget-model';
import {
  codeEditorFind,
  findInSelectionActive,
  findNextMatch,
  openFindPanel,
  openReplacePanel,
  preserveCaseActive,
} from '../../panels/Editor/codemirror-find';
import { selectHighlights } from '../../panels/Editor/codemirror-occurrence-commands';
import { ThemeContext } from '../../theme/ThemeProvider';
import { setLocale, t } from '../../i18n';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

async function mount(value: string): Promise<EditorView> {
  const utils = render(
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <CodeEditor tabId="/seed.ts" value={value} fileName="seed.ts" />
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

function type(view: EditorView, name: 'search' | 'replace', text: string): void {
  act(() => {
    const input = field(view, name);
    input.value = text;
    input.dispatchEvent(new KeyboardEvent('keyup', { key: text.slice(-1) || 'Backspace', bubbles: true }));
  });
}

/** 面板里按键(冒泡到默认面板的 keydown → runScopeHandlers 'search-panel')。 */
function pressIn(view: EditorView, name: string, init: KeyboardEventInit): void {
  act(() => {
    field(view, name).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  });
}

/** 编辑区按键(scope 'editor')。 */
function pressInEditor(view: EditorView, init: KeyboardEventInit): boolean {
  let handled = false;
  act(() => {
    handled = runScopeHandlers(view, new KeyboardEvent('keydown', init), 'editor');
  });
  return handled;
}

const open = (view: EditorView) => act(() => void openFindPanel(view));
const select = (view: EditorView, anchor: number, head = anchor) => act(() => view.dispatch({ selection: { anchor, head } }));
const doc = (view: EditorView) => view.state.doc.toString();
const ranges = (view: EditorView) => view.state.selection.ranges.map((r) => [r.from, r.to]);
const countText = (view: EditorView) => view.dom.querySelector('.cm-search .cm-search-count')?.textContent;

const ALT_L = { key: 'l', code: 'KeyL', keyCode: 76, altKey: true } as const;
const ALT_P = { key: 'p', code: 'KeyP', keyCode: 80, altKey: true } as const;
const ALT_ENTER = { key: 'Enter', keyCode: 13, altKey: true } as const;
const CTRL_ALT_ENTER = { key: 'Enter', keyCode: 13, altKey: true, ctrlKey: true } as const;
const CTRL_SHIFT_L = { key: 'L', code: 'KeyL', keyCode: 76, ctrlKey: true, shiftKey: true } as const;

beforeEach(() => {
  setLocale('zh');
  editorFindHistory.clear();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => cleanup());

describe('⌘F 带入查找词(VSCode seedSearchStringFromSelection 默认 always)', () => {
  it('空选区:带入光标处单词(光标在词尾也算);不挨着单词保留原查找词', async () => {
    const view = await mount('const fooBar = 1;\nfooBar();\n');
    select(view, 9); // fo|oBar
    open(view);
    expect(field(view, 'search').value).toBe('fooBar');
    expect(countText(view)).toBe(t('editor.find.match_total_other', { count: 2 }));
    act(() => view.focus());
    select(view, 5); // const| —— 词尾
    open(view);
    expect(field(view, 'search').value).toBe('const');
    act(() => view.focus());
    select(view, 14); // 「= 」之间,不挨着单词
    open(view);
    expect(field(view, 'search').value).toBe('const');
  });

  it('单行选区带入选中文本;跨行选区不带入(保留原查找词);正则模式转义元字符', async () => {
    const view = await mount('a.b(c) x\nline two\n');
    select(view, 0, 6);
    open(view);
    expect(field(view, 'search').value).toBe('a.b(c)');
    act(() => view.focus());
    select(view, 2, 12);
    open(view);
    expect(field(view, 'search').value).toBe('a.b(c)');
    act(() => view.focus());
    act(() => field(view, 're').click());
    act(() => view.focus());
    select(view, 0, 6);
    open(view);
    expect(getSearchQuery(view.state).search).toBe('a\\.b\\(c\\)');
  });

  it('焦点已在查找框时再按 ⌘F 不改查找词(只全选);「替换」只带入非空选区', async () => {
    const view = await mount('alpha beta\n');
    select(view, 2);
    open(view);
    expect(field(view, 'search').value).toBe('alpha');
    type(view, 'search', 'be');
    open(view);
    expect(field(view, 'search').value).toBe('be');
    act(() => view.focus());
    select(view, 7);
    act(() => void openReplacePanel(view));
    expect(field(view, 'search').value).toBe('be');
  });
});

describe('「替换」的焦点(VSCode StartFindReplaceAction:查找框已获焦或带入了非空单行选区 → 替换框,否则查找框)', () => {
  const selected = (input: HTMLInputElement) => [input.selectionStart, input.selectionEnd];

  it('空选区 / 跨行选区:聚焦并全选查找框;非空单行选区:聚焦替换框;查找框获焦时再按:替换框', async () => {
    const view = await mount('alpha beta\ngamma\n');
    select(view, 2);
    act(() => void openReplacePanel(view));
    expect(document.activeElement).toBe(field(view, 'search'));
    type(view, 'search', 'beta');
    act(() => view.focus());
    select(view, 0, 13); // 跨行
    act(() => void openReplacePanel(view));
    expect(document.activeElement).toBe(field(view, 'search'));
    expect(selected(field(view, 'search'))).toEqual([0, 4]);
    // 查找框已获焦:替换框
    act(() => void openReplacePanel(view));
    expect(document.activeElement).toBe(field(view, 'replace'));
    // 替换框获焦、空选区:回到查找框
    select(view, 1);
    act(() => void openReplacePanel(view));
    expect(document.activeElement).toBe(field(view, 'search'));
    // 非空单行选区:带入并聚焦替换框
    act(() => view.focus());
    select(view, 0, 5);
    act(() => void openReplacePanel(view));
    expect(field(view, 'search').value).toBe('alpha');
    expect(document.activeElement).toBe(field(view, 'replace'));
  });
});

describe('在选区中查找(VSCode toggleFindInSelection)', () => {
  const TEXT = 'foo 1\nfoo 2\nfoo 3\nfoo 4\n';

  it('Alt+L:范围取选区(跨行扩成整行),计数 / 下一个 / 全部替换只在范围内;再按关闭', async () => {
    const view = await mount(TEXT);
    open(view);
    type(view, 'search', 'foo');
    expect(countText(view)).toBe(t('editor.find.match_total_other', { count: 4 }));
    select(view, 8, 14); // 第 2 行中间 → 第 3 行中间:范围 = 第 2、3 行整行
    pressIn(view, 'search', ALT_L);
    expect(findInSelectionActive(view.state)).toBe(true);
    expect(field(view, 'inSelection').checked).toBe(true);
    expect(countText(view)).toBe(t('editor.find.match_total_other', { count: 2 }));
    expect(view.dom.querySelectorAll('.cm-line.cm-findScope')).toHaveLength(2);
    // 下一个只在范围内循环
    // 下一个只在范围内循环(选区终点之后范围内没有 → 绕回范围内第一个)
    act(() => void findNextMatch(view));
    expect(ranges(view)).toEqual([[6, 9]]);
    act(() => void findNextMatch(view));
    expect(ranges(view)).toEqual([[12, 15]]);
    // 输入改查找词(默认面板重建查询)后仍限定在范围内
    type(view, 'search', 'fo');
    expect(countText(view)).toBe(t('editor.find.match_total_other', { count: 2 }));
    type(view, 'replace', 'bar');
    act(() => view.dom.querySelector<HTMLButtonElement>('.cm-search button[name="replaceAll"]')!.click());
    expect(doc(view)).toBe('foo 1\nbaro 2\nbaro 3\nfoo 4\n');
    pressIn(view, 'search', ALT_L);
    expect(findInSelectionActive(view.state)).toBe(false);
    expect(field(view, 'inSelection').checked).toBe(false);
    expect(countText(view)).toBe(t('editor.find.match_total_other', { count: 2 }));
  });

  it('选区止于下一行行首时不含该行;单行选区只限定选中部分;空选区开不了', async () => {
    const view = await mount('foo foo\nfoo foo\nfoo\n');
    open(view);
    type(view, 'search', 'foo');
    select(view, 0, 8); // 第 1 行整行 + 换行(止于第 2 行行首)
    pressIn(view, 'search', ALT_L);
    expect(countText(view)).toBe(t('editor.find.match_total_other', { count: 2 }));
    pressIn(view, 'search', ALT_L);
    select(view, 9, 15); // 第 2 行「oo foo」
    pressIn(view, 'search', ALT_L);
    expect(countText(view)).toBe(t('editor.find.match_total_one', { count: 1 }));
    pressIn(view, 'search', ALT_L);
    select(view, 3);
    pressIn(view, 'search', ALT_L);
    expect(findInSelectionActive(view.state)).toBe(false);
    expect(field(view, 'inSelection').checked).toBe(false);
  });

  it('点击 toggle 同 Alt+L;关闭面板清掉范围(重新打开查全文);tooltip 带快捷键', async () => {
    const view = await mount(TEXT);
    open(view);
    type(view, 'search', 'foo');
    const label = field(view, 'inSelection').closest('label')!;
    expect(label.getAttribute('title')).toBe(`${t('editor.find.in_selection')} (Alt+L)`);
    select(view, 0, 5);
    act(() => field(view, 'inSelection').click());
    expect(countText(view)).toBe(t('editor.find.match_total_one', { count: 1 }));
    pressIn(view, 'search', { key: 'Escape', keyCode: 27 });
    expect(findInSelectionActive(view.state)).toBe(false);
    // 查询的 test 只剩按原文匹配(见 find-exact-match),不再带范围
    expect((getSearchQuery(view.state).test as { scopeTest?: unknown } | undefined)?.scopeTest).toBeUndefined();
    select(view, view.state.doc.length); // 末尾空行:重新打开不带入新词
    open(view);
    expect(countText(view)).toBe(t('editor.find.match_total_other', { count: 4 }));
  });

  it('编辑区 ⇧⌘L(selectHighlights)只在范围内选匹配(VSCode MultiCursorSession.selectAll(searchScope));关掉范围后选全篇', async () => {
    const view = await mount(TEXT);
    open(view);
    type(view, 'search', 'foo');
    select(view, 8, 14); // 范围 = 第 2、3 行整行
    pressIn(view, 'search', ALT_L);
    act(() => view.focus());
    select(view, 7); // 空光标在第 2 行的 foo 里
    act(() => void selectHighlights(view));
    expect(ranges(view)).toEqual([[6, 9], [12, 15]]);
    select(view, 12, 15); // 已有选区同理
    act(() => void selectHighlights(view));
    expect(ranges(view)).toEqual([[6, 9], [12, 15]]);
    pressIn(view, 'search', ALT_L); // 关掉范围
    select(view, 12, 15);
    act(() => void selectHighlights(view));
    expect(ranges(view)).toEqual([[0, 3], [6, 9], [12, 15], [18, 21]]);
  });
});

describe('保留大小写(VSCode togglePreserveCase / buildReplaceStringWithCasePreserved)', () => {
  it('Alt+P 切换;替换 / 全部替换按被替换文本的大小写改写', async () => {
    const view = await mount('foo Foo FOO fooBar FooBar\n');
    act(() => void openReplacePanel(view));
    type(view, 'search', 'foo');
    type(view, 'replace', 'qux');
    pressIn(view, 'replace', ALT_P);
    expect(preserveCaseActive(view)).toBe(true);
    expect(field(view, 'preserveCase').checked).toBe(true);
    pressIn(view, 'replace', CTRL_ALT_ENTER);
    expect(doc(view)).toBe('qux Qux QUX quxBar QuxBar\n');
    act(() => void undo(view));
    // 一次一步的替换同样保留
    select(view, 4, 7);
    pressIn(view, 'replace', { key: 'Enter', keyCode: 13 });
    expect(doc(view)).toBe('foo Qux FOO fooBar FooBar\n');
    // 点击 toggle 关闭:全部替换回到原样文本
    act(() => field(view, 'preserveCase').click());
    expect(preserveCaseActive(view)).toBe(false);
    pressIn(view, 'replace', CTRL_ALT_ENTER);
    expect(doc(view)).toBe('qux Qux qux quxBar quxBar\n');
  });

  // VSCode parseReplaceString:`$$` 是字面 `$`,`$$1abc` 不引用捕获组,仍是静态值、照样保留大小写
  it('正则模式:$$ 后跟数字不算引用捕获组 → 仍保留大小写', async () => {
    const view = await mount('FOO\n');
    act(() => void openReplacePanel(view));
    act(() => field(view, 're').click());
    type(view, 'search', 'foo');
    type(view, 'replace', '$$1abc');
    pressIn(view, 'replace', ALT_P);
    pressIn(view, 'replace', CTRL_ALT_ENTER);
    expect(doc(view)).toBe('$1ABC\n');
  });

  it('只读文档没有保留大小写 toggle', async () => {
    const parent = document.body.appendChild(document.createElement('div'));
    const view = new EditorView({
      state: EditorState.create({ doc: 'foo\n', extensions: [codeEditorFind, EditorState.readOnly.of(true)] }),
      parent,
    });
    open(view);
    expect(view.dom.querySelector('.cm-search input[name="preserveCase"]')).toBeNull();
    expect(view.dom.querySelector('.cm-search input[name="inSelection"]')).not.toBeNull();
    view.destroy();
    parent.remove();
  });

  // 第二百六十轮 B 组:只读视图(冲突比较左侧、搜索编辑器结果)⌥⌘F 仍打开查找面板。VSCode StartFindReplaceAction 只读时直接返回 false
  it('只读文档:「替换」不执行(不打开查找面板);可写文档照常打开并聚焦替换框', () => {
    const parent = document.body.appendChild(document.createElement('div'));
    const ro = new EditorView({
      state: EditorState.create({ doc: 'foo\n', extensions: [codeEditorFind, EditorState.readOnly.of(true)] }),
      parent,
    });
    const rw = new EditorView({
      state: EditorState.create({ doc: 'foo\n', selection: { anchor: 0, head: 3 }, extensions: [codeEditorFind] }),
      parent,
    });
    let ran = true;
    act(() => {
      ran = openReplacePanel(ro);
    });
    expect(ran).toBe(false);
    expect(ro.dom.querySelector('.cm-search')).toBeNull();
    act(() => {
      ran = openReplacePanel(rw);
    });
    expect(ran).toBe(true);
    expect(rw.dom.querySelector('.cm-search')).not.toBeNull();
    expect(document.activeElement).toBe(rw.dom.querySelector('.cm-search input[name="replace"]'));
    ro.destroy();
    rw.destroy();
    parent.remove();
  });
});

describe('选中所有匹配 / 全部替换的快捷键(VSCode selectAllMatches ⌥Enter、replaceAll ⌘⌥Enter、查找控件里的 ⇧⌘L)', () => {
  it('Alt+Enter:正则匹配全部选中为多个选区,焦点回到编辑区;面板保持打开', async () => {
    const view = await mount('a1 b22 c333\n');
    open(view);
    act(() => field(view, 're').click());
    type(view, 'search', '\\d+');
    pressIn(view, 'search', ALT_ENTER);
    expect(ranges(view)).toEqual([
      [1, 2],
      [4, 6],
      [8, 11],
    ]);
    expect(view.hasFocus).toBe(true);
    expect(view.dom.querySelector('.cm-search')).not.toBeNull();
  });

  it('编辑区里 Alt+Enter 同样生效(面板开着时);面板关着不处理', async () => {
    const view = await mount('x y x\n');
    expect(pressInEditor(view, ALT_ENTER)).toBe(false);
    open(view);
    type(view, 'search', 'x');
    act(() => view.focus());
    expect(pressInEditor(view, ALT_ENTER)).toBe(true);
    expect(ranges(view)).toEqual([
      [0, 1],
      [4, 5],
    ]);
  });

  it('查找框里 Ctrl+Shift+L:按查找条件(含全字匹配 / 范围)选中所有匹配,焦点留在查找框', async () => {
    const view = await mount('foo food foo\nfoo\n');
    open(view);
    act(() => field(view, 'word').click());
    type(view, 'search', 'foo');
    act(() => field(view, 'search').focus());
    pressIn(view, 'search', CTRL_SHIFT_L);
    expect(ranges(view)).toEqual([
      [0, 3],
      [9, 12],
      [13, 16],
    ]);
    expect(view.root.activeElement).toBe(field(view, 'search'));
  });

  it('超过 1000 个匹配不选(同编辑区 ⇧⌘L / CodeMirror selectMatches 上限;几千个光标时多光标输入 O(n²) 会冻结界面):选区不动,键仍算已处理', async () => {
    const view = await mount('x '.repeat(1002));
    open(view);
    type(view, 'search', 'x');
    act(() => view.focus());
    select(view, 1);
    expect(pressInEditor(view, ALT_ENTER)).toBe(true);
    expect(ranges(view)).toEqual([[1, 1]]);
    act(() => field(view, 'search').focus());
    pressIn(view, 'search', CTRL_SHIFT_L);
    expect(ranges(view)).toEqual([[1, 1]]);
    act(() => (view.dom.querySelector('.cm-search button[name="select"]') as HTMLButtonElement).click());
    expect(ranges(view)).toEqual([[1, 1]]);
  });

  it('恰好 1000 个匹配仍全部选中、1001 个不选(上限与编辑区 ⇧⌘L、多光标数量上限相同)', async () => {
    const view = await mount('x '.repeat(1000));
    open(view);
    type(view, 'search', 'x');
    pressIn(view, 'search', ALT_ENTER);
    expect(view.state.selection.ranges).toHaveLength(1000);
    const over = await mount('x '.repeat(1001));
    open(over);
    type(over, 'search', 'x');
    act(() => over.focus());
    select(over, 1);
    pressIn(over, 'search', ALT_ENTER);
    expect(ranges(over)).toEqual([[1, 1]]);
  }, 30_000); // 1000 个选区:全量并行负载下超过默认 5s

  it('Ctrl+Alt+Enter 全部替换(查找框 / 编辑区都行)', async () => {
    const view = await mount('ab ab ab\n');
    open(view);
    type(view, 'search', 'ab');
    type(view, 'replace', 'X');
    pressIn(view, 'search', CTRL_ALT_ENTER);
    expect(doc(view)).toBe('X X X\n');
  });

  it('按钮 tooltip 带快捷键:全部 (Alt+Enter)、全部替换 (Ctrl+Alt+Enter)', async () => {
    const view = await mount('a\n');
    open(view);
    const title = (name: string) => view.dom.querySelector(`.cm-search button[name="${name}"]`)?.getAttribute('title');
    expect(title('select')).toBe(`${t('editor.cm.all')} (Alt+Enter)`);
    expect(title('replaceAll')).toBe(`${t('editor.cm.replace_all')} (Ctrl+Alt+Enter)`);
  });
});
