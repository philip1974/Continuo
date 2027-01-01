// @vitest-environment jsdom
// ⌘D / ⇧⌘L 在大文档里不卡主线程:分片搜索(与 ⌘F 计数同一时间片);小文档(一个时间片内扫完)与 CodeMirror 原命令逐项相同。
// 扫不完的分片排到后续宏任务:用户操作(点击 / 方向键 / 输入 / 撤销 / Esc)作废扫描;非用户事务只看文档变化(末尾追加接着扫、
// 改到扫过的部分重扫),其选区 / effect 事务不作废 ⇧⌘L。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState, StateEffect, type Transaction } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { markdownCodeBlockTheme } from '../../panels/Editor/code-editor-theme';
import { cursorLineDown, history, simplifySelection, undo } from '@codemirror/commands';
import { search, SearchQuery, selectNextOccurrence, selectSelectionMatches, setSearchQuery } from '@codemirror/search';
import {
  selectHighlightsSliced,
  selectNextOccurrenceSliced,
  selectSelectionMatchesSliced,
} from '../../panels/Editor/codemirror-occurrence-commands';

// jsdom 没有 Range 的布局接口(scrollIntoView 触发的测量会用到)
beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

const views: EditorView[] = [];
function viewOf(doc: string, selection: EditorSelection): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, selection, extensions: [EditorState.allowMultipleSelections.of(true)] }),
    parent: document.body,
  });
  views.push(view);
  return view;
}
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  vi.useRealTimers();
});

/** 确定性伪随机(可复现)。 */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

function randomDoc(rand: () => number): string {
  const words = ['ab', 'abc', 'b', 'ab ab', 'x', '\n', ' ', 'bab', 'a\nb', 'é', '😀', 'AB', 'Ab', 'É', 'Σ', 'σ', 'ς', 'ſ', 's'];
  let out = '';
  const n = 5 + Math.floor(rand() * 60);
  for (let i = 0; i < n; i++) out += words[Math.floor(rand() * words.length)];
  return out;
}

function randomSelection(rand: () => number, len: number): EditorSelection {
  const n = 1 + Math.floor(rand() * 3);
  const ranges = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor(rand() * (len + 1));
    const b = rand() < 0.3 ? a : Math.min(len, a + 1 + Math.floor(rand() * 4));
    ranges.push(EditorSelection.range(a, b));
  }
  return EditorSelection.create(ranges, Math.floor(rand() * ranges.length));
}

const snapshot = (v: EditorView) => JSON.stringify(v.state.selection.toJSON());
// 不让时间片用完:整条命令同步完成(小文档的情形);块很小,强制跨块边界。
const SYNC = { chunk: 5, sliceMs: Number.POSITIVE_INFINITY };

/**
 * 原命令(CodeMirror StateCommand)直接在 `{ state, dispatch }` 上跑,不建视图;分片版本复用同一个视图(setState 换文档 / 选区)。
 * 此前每轮新建两个 EditorView(400 轮 × 3 个用例),高负载下超时(第七十四轮)。
 */
type StateCommand = (target: { state: EditorState; dispatch: (tr: Transaction) => void }) => boolean;
function runOriginal(doc: string, sel: EditorSelection, ...cmds: StateCommand[]): { result: boolean; selection: string } {
  let state = EditorState.create({ doc, selection: sel, extensions: [EditorState.allowMultipleSelections.of(true)] });
  const target = {
    get state() {
      return state;
    },
    dispatch: (tr: Transaction) => {
      state = tr.state;
    },
  };
  let result = false;
  for (const cmd of cmds) result = cmd(target);
  return { result, selection: JSON.stringify(state.selection.toJSON()) };
}
/**
 * 参照实现(不分片,整篇一次搜):语义同 CodeMirror findNextOccurrence / selectSelectionMatches,大小写 / 整词按 VSCode(从已有
 * 选区开始:查找控件选项,默认不区分大小写、不限整词;空光标取的单词:整词 + 区分大小写)。
 */
interface RefOptions {
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
}
const FIND_DEFAULTS: RefOptions = { caseSensitive: false, wholeWord: false };
const WORD: RefOptions = { caseSensitive: true, wholeWord: true };
function allMatches(state: EditorState, text: string, o: RefOptions, from: number, to: number): { from: number; to: number }[] {
  // VSCode TextModelSearch:非正则同样 createRegExp(escape(text), { unicode: true }),不区分大小写加 i —— 按原文匹配(不做 NFKD),
  // 大小写按 Unicode 简单折叠(Σ / σ / ς、ſ / s 互相匹配);不重叠,被整词判断拒掉的匹配之后接着找
  const re = new RegExp(text.replace(/[\\{}*+?|^$.[\]()]/g, '\\$&'), o.caseSensitive ? 'gu' : 'giu');
  // 整词按 VSCode isValidMatch(wordSeparators 意义下的普通字符,按 UTF-16 码元)
  const isWord = (p: number) => p >= 0 && isRegular(state.sliceDoc(p, p + 1));
  const out: { from: number; to: number }[] = [];
  for (const m of state.sliceDoc(from, to).matchAll(re)) {
    const f = from + m.index;
    const t = f + m[0].length;
    if (o.wholeWord && !((!isWord(f - 1) || !isWord(f)) && (!isWord(t) || !isWord(t - 1)))) continue;
    out.push({ from: f, to: t });
  }
  return out;
}
/** VSCode 默认 wordSeparators 之外、非空白 / 换行的字符(普通字符)。 */
const SEPARATORS = '`~!@#$%^&*()-=+[{]}\\|;:\'",.<>/?';
const isRegular = (ch: string): boolean => ch !== '' && !SEPARATORS.includes(ch) && !/[ \t\r\n]/.test(ch);
/** 光标处单词(VSCode getConfiguredWordAtPosition:包含 / 首尾相接光标的那段连续普通字符)。 */
function refWordAt(state: EditorState, pos: number): ReturnType<typeof EditorSelection.range> | null {
  let f = pos;
  let t = pos;
  while (f > 0 && isRegular(state.sliceDoc(f - 1, f))) f--;
  while (t < state.doc.length && isRegular(state.sliceDoc(t, t + 1))) t++;
  return f < t ? EditorSelection.range(f, t) : null;
}
/** 空光标扩成所在单词,非空选区不动(VSCode _expandEmptyToWord)。 */
const refSelectWord: StateCommand = ({ state, dispatch }) => {
  const next = EditorSelection.create(
    state.selection.ranges.map((r) => (r.empty ? (refWordAt(state, r.head) ?? r) : r)),
    state.selection.mainIndex,
  );
  if (next.eq(state.selection)) return false;
  dispatch(state.update({ selection: next }));
  return true;
};
const refNextOccurrence =
  (o: RefOptions): StateCommand =>
  ({ state, dispatch }) => {
    const { ranges } = state.selection;
    // 有空光标:只把空的扩成单词(混合时各选区文字必不相同)
    if (ranges.some((r) => r.empty)) return refSelectWord({ state, dispatch });
    const norm = (s: string) => (o.caseSensitive ? s : s.toLowerCase());
    const text = state.sliceDoc(ranges[0]!.from, ranges[0]!.to);
    if (ranges.some((r) => norm(state.sliceDoc(r.from, r.to)) !== norm(text))) return false;
    const last = ranges[ranges.length - 1]!;
    const m =
      allMatches(state, text, o, last.to, state.doc.length)[0] ??
      allMatches(state, text, o, 0, Math.max(0, last.from - 1)).find((v) => !ranges.some((r) => r.from === v.from));
    if (!m) return false;
    dispatch(state.update({ selection: state.selection.addRange(EditorSelection.range(m.from, m.to), false) }));
    return true;
  };
const refSelectAll =
  (o: RefOptions, wordOfMain = false): StateCommand =>
  ({ state, dispatch }) => {
    // 按主选区文字(VSCode selectAll:不论选区个数);wordOfMain = 主选区为空时取其所在单词(多光标 ⇧⌘L)
    const sel = state.selection;
    const target = sel.main.empty && wordOfMain ? refWordAt(state, sel.main.head) : sel.main;
    if (!target || target.empty) return false;
    const ms = allMatches(state, state.sliceDoc(target.from, target.to), o, 0, state.doc.length);
    if (ms.length > 1000 || ms.length === 0) return false;
    const main = Math.max(0, ms.findIndex((m) => m.from <= target.to && m.to >= target.from));
    dispatch(state.update({ selection: EditorSelection.create(ms.map((m) => EditorSelection.range(m.from, m.to)), main) }));
    return true;
  };

function sharedView(): (doc: string, sel: EditorSelection) => EditorView {
  const view = viewOf('', EditorSelection.single(0));
  return (doc, sel) => {
    view.setState(EditorState.create({ doc, selection: sel, extensions: [EditorState.allowMultipleSelections.of(true)] }));
    return view;
  };
}

/** 随机轮数(各用例另设 20s 上限:高负载下 jsdom 视图渲染慢):固定种子 100 轮(鉴别力见 README:跨块边界的变异在 100 轮内必被抓到),另有手写的跨块边界用例。 */
const RANDOM_ROUNDS = 100;

/** 手写:块大小 5(SYNC)时匹配跨过块边界 / 正好落在块尾 / 绕回 / 代理对。 */
const BOUNDARY_CASES: ReadonlyArray<readonly [string, EditorSelection]> = [
  ['abcdab cdabc dabcd', EditorSelection.single(0, 2)],
  ['xxxxab ab xxxab', EditorSelection.single(4, 6)],
  ['abab abab abab', EditorSelection.single(0, 4)],
  ['xxxx😀 x😀xx😀', EditorSelection.single(4, 6)],
  ['ab\nab\nab\nab', EditorSelection.single(9, 11)],
  ['aaaaaaaaaaaa', EditorSelection.single(3, 6)],
  ['b ab bab ab b', EditorSelection.create([EditorSelection.range(2, 4), EditorSelection.range(9, 11)], 1)],
];

describe('小文档:与不分片的参照实现逐项相同', () => {
  it('手写跨块边界:⌘D / ⇧⌘L / selectHighlights 与参照实现相同', () => {
    const fresh = sharedView();
    for (const [doc, sel] of BOUNDARY_CASES) {
      const label = `${JSON.stringify(doc)} ${JSON.stringify(sel.toJSON())}`;
      for (let k = 0; k < 4; k++) {
        // 连按:⌘D 连续多次(每次在上一次的结果上)
        const ref = runOriginal(doc, sel, ...Array<StateCommand>(k + 1).fill(refNextOccurrence(FIND_DEFAULTS)));
        const b = fresh(doc, sel);
        let rb = false;
        for (let i = 0; i <= k; i++) rb = selectNextOccurrenceSliced(b, SYNC);
        expect(rb, `⌘D×${k + 1} ${label}`).toBe(ref.result);
        expect(snapshot(b), `⌘D×${k + 1} ${label}`).toBe(ref.selection);
      }
      const all = runOriginal(doc, sel, refSelectAll(FIND_DEFAULTS));
      const b = fresh(doc, sel);
      expect(selectSelectionMatchesSliced(b, SYNC), label).toBe(all.result);
      expect(snapshot(b), label).toBe(all.selection);
    }
  }, 20_000);

  it('⌘D(selectNextOccurrence):随机文档 × 随机选区(含多选区、空光标、整词、绕回、跨块边界的匹配)', () => {
    const rand = rng(7);
    const fresh = sharedView();
    for (let i = 0; i < RANDOM_ROUNDS; i++) {
      const doc = randomDoc(rand);
      const sel = randomSelection(rand, doc.length);
      const ref = runOriginal(doc, sel, refNextOccurrence(FIND_DEFAULTS));
      const b = fresh(doc, sel);
      const rb = selectNextOccurrenceSliced(b, SYNC);
      expect(rb, `${JSON.stringify(doc)} ${JSON.stringify(sel.toJSON())}`).toBe(ref.result);
      expect(snapshot(b)).toBe(ref.selection);
    }
  }, 20_000);

  it('⇧⌘L(selectSelectionMatches):随机文档 × 随机选区', () => {
    const rand = rng(11);
    const fresh = sharedView();
    for (let i = 0; i < RANDOM_ROUNDS; i++) {
      const doc = randomDoc(rand);
      const sel = randomSelection(rand, doc.length);
      const ref = runOriginal(doc, sel, refSelectAll(FIND_DEFAULTS));
      const b = fresh(doc, sel);
      expect(selectSelectionMatchesSliced(b, SYNC), `${JSON.stringify(doc)} ${JSON.stringify(sel.toJSON())}`).toBe(ref.result);
      expect(snapshot(b)).toBe(ref.selection);
    }
  }, 20_000);

  it('⇧⌘L / ⌘F2(selectHighlights):随机文档 × 随机选区(含单个空光标)= 「选词 + 整词区分大小写选全部」/ 按查找选项选全部', () => {
    const rand = rng(23);
    const fresh = sharedView();
    for (let i = 0; i < RANDOM_ROUNDS; i++) {
      const doc = randomDoc(rand);
      const sel = rand() < 0.5 ? EditorSelection.single(Math.floor(rand() * (doc.length + 1))) : randomSelection(rand, doc.length);
      const cmds: StateCommand[] =
        sel.ranges.length === 1 && sel.main.empty
          ? [refSelectWord, refSelectAll(WORD)]
          : [refSelectAll(FIND_DEFAULTS, true)];
      const ref = runOriginal(doc, sel, ...cmds);
      const b = fresh(doc, sel);
      const label = `${JSON.stringify(doc)} ${JSON.stringify(sel.toJSON())}`;
      expect(selectHighlightsSliced(b, SYNC), label).toBe(ref.result);
      expect(snapshot(b), label).toBe(ref.selection);
    }
  }, 20_000);

  it('⇧⌘L 空光标、超过 1000 个匹配 → 只选中该词(同原命令先选词)', () => {
    const doc = 'x '.repeat(1002);
    const a = viewOf(doc, EditorSelection.single(2));
    const b = viewOf(doc, EditorSelection.single(2));
    selectNextOccurrence(a);
    expect(selectHighlightsSliced(b, SYNC)).toBe(selectSelectionMatches(a));
    expect(snapshot(b)).toBe(snapshot(a));
  });

  describe('大小写 / 整词(VSCode MultiCursorSession:空光标起整词 + 区分大小写,已有选区按查找控件选项)', () => {
    const DOC = 'Foo foo FOO foobar Foo';
    const withSearch = (sel: EditorSelection): EditorView => {
      const view = new EditorView({
        state: EditorState.create({ doc: DOC, selection: sel, extensions: [EditorState.allowMultipleSelections.of(true), search()] }),
        parent: document.body,
      });
      views.push(view);
      return view;
    };
    const ranges = (v: EditorView) => v.state.selection.ranges.map((r) => [r.from, r.to]);

    it('先选中 Foo 再 ⌘D ×3:不区分大小写、不限整词(foo / FOO / foobar 里的 foo 依次加入)', () => {
      const v = withSearch(EditorSelection.single(0, 3));
      for (let i = 0; i < 3; i++) selectNextOccurrenceSliced(v, SYNC);
      expect(ranges(v)).toEqual([
        [0, 3],
        [4, 7],
        [8, 11],
        [12, 15],
      ]);
    });

    it('先选中 Foo 再 ⇧⌘L:选中全部(不区分大小写、不限整词),主选区仍是原选区', () => {
      const v = withSearch(EditorSelection.single(0, 3));
      expect(selectHighlightsSliced(v, SYNC)).toBe(true);
      expect(ranges(v)).toEqual([
        [0, 3],
        [4, 7],
        [8, 11],
        [12, 15],
        [19, 22],
      ]);
      expect(v.state.selection.mainIndex).toBe(0);
    });

    it('查找控件开了区分大小写 + 全字匹配 → 按它(只认 Foo 整词)', () => {
      const v = withSearch(EditorSelection.single(0, 3));
      v.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'x', caseSensitive: true, wholeWord: true })) });
      selectNextOccurrenceSliced(v, SYNC);
      expect(ranges(v)).toEqual([
        [0, 3],
        [19, 22],
      ]);
    });

    it('空光标 ⌘D 选词起的那串 ⌘D:整词 + 区分大小写', () => {
      const v = withSearch(EditorSelection.single(1));
      for (let i = 0; i < 3; i++) selectNextOccurrenceSliced(v, SYNC);
      expect(ranges(v)).toEqual([
        [0, 3],
        [19, 22],
      ]);
    });

    it('空光标 ⇧⌘L:整词 + 区分大小写(foobar 里的 foo 不选)', () => {
      const v = withSearch(EditorSelection.single(5));
      selectHighlightsSliced(v, SYNC);
      expect(ranges(v)).toEqual([[4, 7]]);
    });

    it('空光标 ⇧⌘L 之后接 ⌘D:仍是同一会话(整词 + 区分大小写),不加 Foo / foobar(VSCode selectAll 开会话)', () => {
      const v = new EditorView({
        state: EditorState.create({
          doc: 'foo Foo foobar foo',
          selection: EditorSelection.single(1),
          extensions: [EditorState.allowMultipleSelections.of(true), search()],
        }),
        parent: document.body,
      });
      views.push(v);
      selectHighlightsSliced(v, SYNC);
      expect(ranges(v)).toEqual([
        [0, 3],
        [15, 18],
      ]);
      selectNextOccurrenceSliced(v, SYNC);
      expect(ranges(v)).toEqual([
        [0, 3],
        [15, 18],
      ]);
    });

    it('⌘D 选词后编辑器失焦 → 会话结束(VSCode onDidBlurEditorText),之后按查找控件选项', () => {
      const v = withSearch(EditorSelection.single(1));
      v.focus();
      selectNextOccurrenceSliced(v, SYNC);
      v.contentDOM.blur();
      selectNextOccurrenceSliced(v, SYNC);
      expect(ranges(v)).toEqual([
        [0, 3],
        [4, 7],
      ]);
    });

    it('⌘D 选词后编辑器保持焦点:会话不受影响(只认 Foo 整词)', () => {
      const v = withSearch(EditorSelection.single(1));
      v.focus();
      selectNextOccurrenceSliced(v, SYNC);
      selectNextOccurrenceSliced(v, SYNC);
      expect(ranges(v)).toEqual([
        [0, 3],
        [19, 22],
      ]);
    });

    it('⌘D 选词后用户改了选区(重新选中同一个词)→ 会话结束,按查找控件选项', () => {
      const v = withSearch(EditorSelection.single(1));
      selectNextOccurrenceSliced(v, SYNC);
      v.dispatch({ selection: EditorSelection.single(3, 0) });
      v.dispatch({ selection: EditorSelection.single(0, 3) });
      selectNextOccurrenceSliced(v, SYNC);
      expect(ranges(v)).toEqual([
        [0, 3],
        [4, 7],
      ]);
    });
  });

  describe('多选区 / 多光标(VSCode multicursor.ts selectAll / addSelectionToNextFindMatch)', () => {
    const ranges = (v: EditorView) => v.state.selection.ranges.map((r) => [r.from, r.to]);

    it('⌘D 选中两个 foo 后 ⇧⌘L / ⌘F2:按主选区文字选中全部 4 个,主选区仍是原来那个', () => {
      const v = viewOf('foo x foo y foo z foo', EditorSelection.single(1));
      selectNextOccurrenceSliced(v, SYNC);
      selectNextOccurrenceSliced(v, SYNC);
      expect(ranges(v)).toEqual([
        [0, 3],
        [6, 9],
      ]);
      expect(selectHighlightsSliced(v, SYNC)).toBe(true);
      expect(ranges(v)).toEqual([
        [0, 3],
        [6, 9],
        [12, 15],
        [18, 21],
      ]);
      expect(v.state.selection.mainIndex).toBe(0);
    });

    it('多选区文字各不相同 → 仍按主选区文字选全部(VSCode selectAll 不要求各选区文字相同)', () => {
      const sel = EditorSelection.create([EditorSelection.range(0, 3), EditorSelection.range(4, 7)], 1);
      const v = viewOf('foo bar foo bar', sel);
      expect(selectHighlightsSliced(v, SYNC)).toBe(true);
      expect(ranges(v)).toEqual([
        [4, 7],
        [12, 15],
      ]);
      expect(v.state.selection.mainIndex).toBe(0);
    });

    it('⌥⌘↓ 加出的两行空光标 ⇧⌘L:取主光标所在单词选中全部(按查找控件选项),主选区是主光标处那个', () => {
      const doc = 'foo x\nfoo y\nfoo z';
      const v = viewOf(doc, EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(7)], 1));
      expect(selectHighlightsSliced(v, SYNC)).toBe(true);
      expect(ranges(v)).toEqual([
        [0, 3],
        [6, 9],
        [12, 15],
      ]);
      expect(v.state.selection.mainIndex).toBe(1);
      // 多个光标不是「单个空光标」会话:不区分大小写、不限整词(查找控件默认)
      const w = viewOf('foo x\nfoo y\nFoo foobar', EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(7)]));
      selectHighlightsSliced(w, SYNC);
      expect(ranges(w)).toEqual([
        [0, 3],
        [6, 9],
        [12, 15],
        [16, 19],
      ]);
    });

    it('主光标不在单词上 → 不动', () => {
      const sel = EditorSelection.create([EditorSelection.cursor(4), EditorSelection.cursor(7)], 0);
      const v = viewOf('foo   foo', sel);
      expect(selectHighlightsSliced(v, SYNC)).toBe(false);
      expect(v.state.selection.eq(sel)).toBe(true);
    });

    it('⌘D 空光标与非空选区混合:只把空光标扩成单词,非空选区不变(VSCode _expandEmptyToWord)', () => {
      const sel = EditorSelection.create([EditorSelection.range(0, 7), EditorSelection.cursor(9)], 0);
      const v = viewOf('foo bar\nbaz qux', sel);
      expect(selectNextOccurrenceSliced(v, SYNC)).toBe(true);
      expect(ranges(v)).toEqual([
        [0, 7],
        [8, 11],
      ]);
      expect(v.state.selection.mainIndex).toBe(0);
    });
  });

  it('超过 1000 个匹配 → 都不做(同原命令)', () => {
    const doc = 'x '.repeat(1002);
    const a = viewOf(doc, EditorSelection.single(0, 1));
    const b = viewOf(doc, EditorSelection.single(0, 1));
    expect(selectSelectionMatchesSliced(b, SYNC)).toBe(selectSelectionMatches(a));
    expect(snapshot(b)).toBe(snapshot(a));
  });

  it('恰好 1000 个匹配全选、1001 个不做(与多光标数量上限一致;CodeMirror 原命令最多 1001 个)', () => {
    const exact = viewOf('x '.repeat(1000), EditorSelection.single(0, 1));
    selectSelectionMatchesSliced(exact, SYNC);
    expect(exact.state.selection.ranges).toHaveLength(1000);
    const over = viewOf('x '.repeat(1001), EditorSelection.single(0, 1));
    selectSelectionMatchesSliced(over, SYNC);
    expect(over.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([[0, 1]]);
  });

  it('选中 ≥ 32K 字:没有大小写之分 → 照常找到下一个 / 全部;不区分大小写且含字母(V8 正则过大)→ 不抛错、选区不变', () => {
    const digits = '1'.repeat(40000);
    const d = viewOf(`${digits} ${digits}`, EditorSelection.single(0, 40000));
    expect(selectNextOccurrenceSliced(d, { sliceMs: Number.POSITIVE_INFINITY })).toBe(true);
    expect(d.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [0, 40000],
      [40001, 80001],
    ]);
    const letters = 'a'.repeat(40000);
    for (const cmd of [selectNextOccurrenceSliced, selectSelectionMatchesSliced]) {
      const v = viewOf(`${letters} ${letters}`, EditorSelection.single(0, 40000));
      expect(() => cmd(v, { sliceMs: Number.POSITIVE_INFINITY }), cmd.name).not.toThrow();
      expect(v.state.selection.ranges.map((r) => [r.from, r.to]), cmd.name).toEqual([[0, 40000]]);
    }
  });

  it('Markdown 代码块(Crepe 的 basicSetup):⌘D / ⇧⌘L 用同一组命令,按原文匹配(选中 fe 不加 café 的 fé)', () => {
    const doc = 'xfe café yfe';
    const block = (sel: EditorSelection) => {
      const v = new EditorView({
        state: EditorState.create({ doc, selection: sel, extensions: [basicSetup, markdownCodeBlockTheme] }),
        parent: document.body,
      });
      views.push(v);
      return v;
    };
    const ranges = (v: EditorView) => v.state.selection.ranges.map((r) => [r.from, r.to]);
    const ctrl = (key: string, shiftKey = false) =>
      new KeyboardEvent('keydown', { key, keyCode: key.toUpperCase().charCodeAt(0), ctrlKey: true, shiftKey });
    const next = block(EditorSelection.single(1, 3));
    expect(runScopeHandlers(next, ctrl('d'), 'editor')).toBe(true);
    expect(ranges(next)).toEqual([
      [1, 3],
      [10, 12],
    ]);
    // 没有下一个时也不落到原命令(它会加上 fé)
    const only = block(EditorSelection.create([EditorSelection.range(1, 3), EditorSelection.range(10, 12)]));
    expect(runScopeHandlers(only, ctrl('d'), 'editor')).toBe(true);
    expect(ranges(only)).toEqual([
      [1, 3],
      [10, 12],
    ]);
    const all = block(EditorSelection.single(1, 3));
    expect(runScopeHandlers(all, ctrl('L', true), 'editor')).toBe(true);
    expect(ranges(all)).toEqual([
      [1, 3],
      [10, 12],
    ]);
  });
});

// 绕回段的上界此前是「最后一个选区起点 − 1」(照搬 @codemirror/search findNextOccurrence):终点正好在选区起点的匹配永远加不上。
// VSCode MultiCursorSession._getNextMatch 从最后一个选区末尾 findNextMatch,到尾绕回能找到它
describe('⌘D 绕回:紧挨在最后一个选区前面的匹配照样加上', () => {
  it.each([
    ['x--', [2, 3], [1, 2]],
    ['100', [2, 3], [1, 2]],
    ['foofoo', [3, 6], [0, 3]],
    ['====', [2, 4], [0, 2]],
  ])('%j 选中 %j → 加上 %j', (doc, [from, to], [wf, wt]) => {
    const v = viewOf(doc, EditorSelection.single(from!, to!));
    expect(selectNextOccurrenceSliced(v, SYNC)).toBe(true);
    expect(v.state.selection.ranges.map((r) => [r.from, r.to])).toContainEqual([wf, wt]);
    expect(v.state.selection.ranges).toHaveLength(2);
  });
});

describe('大文档:分片、让出主线程', () => {
  // 每次读时钟前进 100ms:每个时间片只扫一块就让出
  let clock = 0;
  let reads = 0;
  const slow = {
    chunk: 1024,
    sliceMs: 8,
    now: () => {
      reads++;
      return (clock += 100);
    },
  };
  const doc = `${'lorem ipsum dolor '.repeat(2000)}needle${'lorem ipsum dolor '.repeat(2000)}`;
  const at = doc.indexOf('needle');
  // ⇧⌘L 空光标用:needle 两侧是空格,光标处单词就是 needle
  const wdoc = `${'lorem ipsum dolor '.repeat(2000)}needle ${'lorem ipsum dolor '.repeat(2000)}`;
  const wat = wdoc.indexOf('needle');

  beforeEach(() => {
    clock = 0;
    reads = 0;
    vi.useFakeTimers();
  });

  it('⌘D 对不再出现的词:按键当下不阻塞到扫完,分片在后续宏任务里扫完;没有匹配 → 选区不变', () => {
    const v = viewOf(doc, EditorSelection.single(at, at + 'needle'.length));
    const before = snapshot(v);
    expect(selectNextOccurrenceSliced(v, slow)).toBe(true);
    // 按键当下只扫了一个时间片(一块)
    const readsInKeystroke = reads;
    expect(readsInKeystroke).toBeLessThanOrEqual(2);
    vi.runAllTimers();
    // 其余的块在之后的宏任务里扫完(文档约 72K 码元 / 1024 一块)
    expect(reads).toBeGreaterThan(readsInKeystroke + 50);
    expect(snapshot(v)).toBe(before);
  });

  it('⌘D 找到后面的匹配:扫完后加选区(结果同原命令)', () => {
    const d = `${doc}needle`;
    const v = viewOf(d, EditorSelection.single(at, at + 6));
    const ref = viewOf(d, EditorSelection.single(at, at + 6));
    selectNextOccurrence(ref);
    selectNextOccurrenceSliced(v, slow);
    expect(v.state.selection.ranges).toHaveLength(1);
    vi.runAllTimers();
    expect(snapshot(v)).toBe(snapshot(ref));
  });

  it('⇧⌘L:分片扫完后选中全部出现处', () => {
    const v = viewOf(doc, EditorSelection.single(0, 5));
    const ref = viewOf(doc, EditorSelection.single(0, 5));
    selectSelectionMatches(ref);
    selectSelectionMatchesSliced(v, slow);
    expect(v.state.selection.ranges).toHaveLength(1);
    vi.runAllTimers();
    expect(snapshot(v)).toBe(snapshot(ref));
  });

  /** 每个宏任务之间跑一次 between,直到 v 的选区变成多个(结果已套用);上限内没套用就失败。 */
  function drain(v: EditorView, between: () => void): void {
    for (let i = 0; i < 2_000 && v.state.selection.ranges.length < 2; i++) {
      between();
      vi.advanceTimersToNextTimer();
    }
    expect(v.state.selection.ranges.length).toBeGreaterThan(1);
  }
  const fresh = (d: string, sel: EditorSelection, cmd: (v: EditorView) => unknown) => {
    const ref = viewOf(d, sel);
    cmd(ref);
    return snapshot(ref);
  };
  const highlightsRef = (v: EditorView) => {
    selectNextOccurrence(v);
    selectSelectionMatches(v);
  };

  it('⇧⌘L 光标在词内:不先派发选词事务,扫描转入后台时选区不变;扫完选中全部出现处', () => {
    const d = `${wdoc} needle`;
    const v = viewOf(d, EditorSelection.single(wat + 2));
    let transactions = 0;
    v.dispatch({ effects: StateEffect.appendConfig.of(EditorView.updateListener.of((u) => void (transactions += u.transactions.length))) });
    transactions = 0;
    expect(selectHighlightsSliced(v, slow)).toBe(true);
    expect(v.state.selection.ranges).toHaveLength(1);
    expect(v.state.selection.main.empty).toBe(true);
    // 转入后台只挂一次跟踪扩展(appendConfig),不改选区
    expect(transactions).toBeLessThanOrEqual(1);
    vi.runAllTimers();
    expect(v.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [wat, wat + 6],
      [d.length - 6, d.length],
    ]);
    expect(v.state.selection.mainIndex).toBe(0);
  });

  it('⇧⌘L 扫描期间的选区变化 / 只带 effect 的事务(后台解析、光标跟随)不作废', () => {
    const d = `${wdoc} needle`;
    const v = viewOf(d, EditorSelection.single(wat + 2));
    const noop = StateEffect.define<null>();
    selectHighlightsSliced(v, slow);
    let n = 0;
    drain(v, () => {
      n++;
      v.dispatch(n % 2 ? { effects: noop.of(null) } : { selection: EditorSelection.cursor(n % d.length) });
    });
    expect(n).toBeGreaterThan(10);
    expect(snapshot(v)).toBe(fresh(d, EditorSelection.single(wat + 2), highlightsRef));
  });

  it('⇧⌘L 扫描期间日志在末尾持续追加:接着扫、不重来,最终结果含追加部分的匹配(= 对最终文档执行原命令)', () => {
    const v = viewOf(wdoc, EditorSelection.single(wat + 2));
    selectHighlightsSliced(v, slow);
    let n = 0;
    const ticksBefore = reads;
    drain(v, () => {
      n++;
      // 每个宏任务之间追加一行;每 5 行带一个 needle,有的被切成两半分两次追加(跨改动边界的匹配)
      const line = n % 5 === 0 ? 'x nee' : n % 5 === 1 && n > 1 ? 'dle y\n' : 'lorem\n';
      v.dispatch({ changes: { from: v.state.doc.length, insert: line } });
    });
    const final = v.state.doc.toString();
    expect(final.split('needle').length - 1).toBeGreaterThan(3);
    expect(snapshot(v)).toBe(fresh(final, EditorSelection.single(wat + 2), highlightsRef));
    // 没有因追加从头重扫(文档约 72K / 1024 一块:重扫的话读时钟次数会成倍)
    expect(reads - ticksBefore).toBeLessThan(200);
  });

  it('⇧⌘L 扫描期间改了已扫过的部分 → 对新文档重扫(结果 = 对最终文档执行原命令),不丢弃', () => {
    const v = viewOf(doc, EditorSelection.single(at, at + 6));
    selectSelectionMatchesSliced(v, slow);
    for (let i = 0; i < 5; i++) vi.advanceTimersToNextTimer();
    v.dispatch({ changes: { from: 3, insert: 'needle' } });
    vi.runAllTimers();
    const final = v.state.doc.toString();
    expect(v.state.selection.ranges).toHaveLength(2);
    expect(snapshot(v)).toBe(fresh(final, EditorSelection.single(at + 6, at + 12), selectSelectionMatches));
  });

  it('⌘D 扫描期间末尾追加:新内容里的匹配(排在绕回之前)照样找到;只带 effect 的事务不作废', () => {
    const v = viewOf(doc, EditorSelection.single(at, at + 6));
    const noop = StateEffect.define<null>();
    selectNextOccurrenceSliced(v, slow);
    let n = 0;
    drain(v, () => {
      n++;
      if (n === 30) v.dispatch({ changes: { from: v.state.doc.length, insert: ' needle' } });
      else v.dispatch({ effects: noop.of(null) });
    });
    const final = v.state.doc.toString();
    expect(snapshot(v)).toBe(fresh(final, EditorSelection.single(at, at + 6), selectNextOccurrence));
    expect(v.state.selection.ranges).toHaveLength(2);
  });

  it('⌘D 扫描期间在选区之前改了文档 → 作废', () => {
    const d = `${doc}needle`;
    const v = viewOf(d, EditorSelection.single(at, at + 6));
    selectNextOccurrenceSliced(v, slow);
    v.dispatch({ changes: { from: 0, insert: 'z' } });
    vi.runAllTimers();
    expect(v.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([[at + 1, at + 7]]);
  });

  it('扫描期间文档 / 选区变了 → 结果作废,不套用', () => {
    const d = `${doc}needle`;
    const v = viewOf(d, EditorSelection.single(at, at + 6));
    selectNextOccurrenceSliced(v, slow);
    v.dispatch({ selection: EditorSelection.cursor(0) });
    vi.runAllTimers();
    expect(v.state.selection.ranges).toHaveLength(1);
    expect(v.state.selection.main.head).toBe(0);
  });

  // 第七十一轮:扫描期间的用户操作作废扫描 —— 结果不再迟到改写选区(接着打字就会改掉屏幕外多处)
  const userActions: Array<[string, (v: EditorView) => void]> = [
    ['点击(select.pointer)', (v) => v.dispatch({ selection: EditorSelection.cursor(3), userEvent: 'select.pointer' })],
    ['点击原处(选区不变的 select.pointer)', (v) => v.dispatch({ selection: v.state.selection, userEvent: 'select.pointer' })],
    ['↓(cursorLineDown)', (v) => void cursorLineDown(v)],
    ['输入(input.type)', (v) => v.dispatch({ changes: { from: 3, insert: 'q' }, userEvent: 'input.type' })],
    ['末尾输入(input.type,改动在已扫过的部分之后)', (v) => v.dispatch({ changes: { from: v.state.doc.length, insert: 'q' }, userEvent: 'input.type' })],
    ['删除(delete.backward)', (v) => v.dispatch({ changes: { from: 3, to: 4 }, userEvent: 'delete.backward' })],
    ['撤销', (v) => {
      v.dispatch({ changes: { from: 0, insert: 'z' }, userEvent: 'input.type' });
      undo(v);
    }],
    ['Esc(单个光标:不派发事务)', (v) => {
      v.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    }],
  ];
  const editable = (d: string, sel: EditorSelection) => {
    const v = viewOf(d, sel);
    v.dispatch({ effects: StateEffect.appendConfig.of([history(), keymap.of([{ key: 'Escape', run: simplifySelection }])]) });
    return v;
  };
  for (const [name, act] of userActions) {
    it(`⇧⌘L 扫描期间用户${name} → 作废,扫完也不改写选区`, () => {
      const d = `${wdoc} needle`;
      const v = editable(d, EditorSelection.single(wat + 2));
      expect(selectHighlightsSliced(v, slow)).toBe(true);
      for (let i = 0; i < 3; i++) vi.advanceTimersToNextTimer();
      act(v);
      const after = snapshot(v);
      vi.runAllTimers();
      expect(snapshot(v)).toBe(after);
      expect(v.state.selection.ranges).toHaveLength(1);
    });
    it(`⌘D 扫描期间用户${name} → 作废`, () => {
      const d = `${doc}needle`;
      const v = editable(d, EditorSelection.single(at, at + 6));
      expect(selectNextOccurrenceSliced(v, slow)).toBe(true);
      for (let i = 0; i < 3; i++) vi.advanceTimersToNextTimer();
      act(v);
      const after = snapshot(v);
      vi.runAllTimers();
      expect(snapshot(v)).toBe(after);
    });
  }

  it('⇧⌘L 扫描期间非用户事务(外部重载的 revert、无 userEvent 的追加 / 选区)照常放行', () => {
    const d = `${wdoc} needle`;
    const v = editable(d, EditorSelection.single(wat + 2));
    selectHighlightsSliced(v, slow);
    let n = 0;
    drain(v, () => {
      n++;
      if (n % 3 === 0) v.dispatch({ changes: { from: v.state.doc.length, insert: ' needle' }, userEvent: 'revert' });
      else if (n % 3 === 1) v.dispatch({ changes: { from: v.state.doc.length, insert: '\nlorem' } });
      else v.dispatch({ selection: EditorSelection.cursor(wat + 2) });
    });
    expect(snapshot(v)).toBe(fresh(v.state.doc.toString(), EditorSelection.single(wat + 2), highlightsRef));
  });
});

describe('⌘D 加上的匹配:视口外居中、视口内不滚(VSCode revealRangeInCenterIfOutsideViewport)', () => {
  /** 视口 0–100px;inside:新匹配是否在视口内。返回 ⌘D 事务的 scrollIntoView 目标的 y。 */
  function revealY(inside: boolean | null): string | undefined {
    const v = viewOf('needle\nx\nneedle', EditorSelection.single(0, 6));
    vi.spyOn(v.scrollDOM, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 100));
    vi.spyOn(v, 'coordsAtPos').mockImplementation((pos: number) => {
      if (pos < 6 || inside === true) return { left: 0, right: 0, top: 10, bottom: 20 };
      return inside === null ? null : { left: 0, right: 0, top: 400, bottom: 410 };
    });
    const ys: (string | undefined)[] = [];
    v.dispatch({
      effects: StateEffect.appendConfig.of(
        EditorView.updateListener.of((u) => {
          for (const tr of u.transactions)
            for (const e of tr.effects) if (e.value && typeof e.value === 'object' && 'y' in e.value) ys.push((e.value as { y: string }).y);
        }),
      ),
    });
    expect(selectNextOccurrenceSliced(v)).toBe(true);
    expect(v.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [0, 6],
      [9, 15],
    ]);
    vi.restoreAllMocks();
    return ys.at(-1);
  }

  it('匹配在视口外(含未渲染)→ 居中', () => {
    expect(revealY(false)).toBe('center');
    expect(revealY(null)).toBe('center');
  });

  it('匹配在视口内 → 就近(不滚)', () => {
    expect(revealY(true)).toBe('nearest');
  });
});
