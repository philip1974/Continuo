// 多组撤销不变量 fuzz 的公共部分(src/__tests__/editor-groups/editor-groups-undo-fuzz*.spec.tsx 各取一种 token 写法):同一文件拆在
// 2–3 个编辑器组,随机做打字(单 / 多光标)、删除、换行插行、撤销、重做、外部重载、还原、保存、切到别的 tab 再切回(后台 tab 被外部
// 修改)、关组 / 重开、把 tab 移到别的组、切换活动组。每步断言:
//   - 文本只由完整的、发出过的 token 组成、每个 token 至多出现一次(某次修改被应用两次 / 撤销两次才会重复);
//   - 「新行」token 仍在行首、普通 token 不在行首(行没被拼坏;第 91 轮审计:两组在同一处各加一行,⌘Z 后 `L2foo\n\nL3`);
//   - 每次撤销 / 重做只增删「该组的某一次输入」或「某一次重载」的 token;
//   - 各组挂着的视图与 store 内容一致。
// 调用方(spec)负责 vi.mock(settings / theme / co-api),本模块在 mock 之后导入。见 editor-groups/README「共享文档方案」。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, Transaction } from '@codemirror/state';
import { redo, undo } from '@codemirror/commands';
import { createTab, groupActiveTabIdOf, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';

const F = '/w/f.ts';
const O = '/w/other.ts';
const GROUPS = ['editor', 'editor:2', 'editor:3'];
/** 失败时打印的最近步数(每步带操作后的内容)。 */
const LOG_TAIL = 200;

/** token 的写法:第 n 个 token 的文本、匹配全部 token 的正则(源码,不含 g)。token 全局唯一。 */
export interface TokenStyle {
  readonly name: string;
  readonly make: (n: number) => string;
  readonly source: string;
}

const base36 = (n: number): string => n.toString(36).padStart(3, '0');

/** 两个连续的 CJK 字符:差异算法撕不开它,只有位置映射错了才会把它拆开 / 重复。 */
export const CJK_PAIR: TokenStyle = {
  name: 'CJK 字符对',
  make: (n) => String.fromCharCode(0x4e00 + 2 * n, 0x4e01 + 2 * n),
  source: '[一-鿿]{2}',
};
/**
 * 共用分隔符的 ASCII `[0a3]` / 共用长前缀的「重复单词」`item0a3;`:重载差异的落点有歧义(`[a][b]` → `[a][c][b]` 插的是 `[c]` 还是
 * `c][`),差异可能从 token 中间切开(第 92 轮审计:别组删掉重载新增的内容后撤销重载,删掉用户原有文字)。
 */
export const SHARED_DELIMITER: TokenStyle = { name: '共用分隔符 [xyz]', make: (n) => `[${base36(n)}]`, source: '\\[[0-9a-z]{3}\\]' };
export const REPEATED_WORD: TokenStyle = { name: '重复单词 itemxyz;', make: (n) => `item${base36(n)};`, source: 'item[0-9a-z]{3};' };

/** 同 EditorPanel:组的活动 tab 才挂 CodeEditor(key = tab id;切走即卸载,视图状态进缓存)。 */
function Group({ groupId }: { groupId: string }): ReactNode {
  const active = useEditorStore((s) => groupActiveTabIdOf(s, groupId));
  const tab = useEditorStore((s) => s.tabs.find((t) => t.id === active));
  if (!tab) return null;
  return (
    <EditorGroupIdContext.Provider value={groupId}>
      <div data-group={groupId} data-tab={tab.id}>
        <CodeEditor
          key={tab.id}
          tabId={tab.id}
          value={tab.content}
          reloadEpoch={tab.reloadEpoch ?? 0}
          fileName={tab.id}
          onChange={(v) => useEditorStore.getState().updateContent(tab.id, v)}
        />
      </div>
    </EditorGroupIdContext.Provider>
  );
}

function App(): ReactNode {
  const ids = useEditorStore((s) => s.groups.map((g) => g.id).join(','));
  return (
    <div>
      {ids.split(',').map((g) => (
        <Group key={g} groupId={g} />
      ))}
    </div>
  );
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const content = (): string => useEditorStore.getState().tabs.find((t) => t.id === F)?.content ?? '';
const groupShowsF = (g: string): boolean => groupActiveTabIdOf(useEditorStore.getState(), g) === F;

interface Tok {
  readonly text: string;
  readonly from: number;
  readonly to: number;
}

/** 一次修改:某组的一次输入(group)或一次重载 / 还原(group = null)引入 / 去掉的 token。 */
interface Op {
  readonly group: string | null;
  readonly inserted: ReadonlySet<string>;
  readonly removed: ReadonlySet<string>;
}

const subset = (xs: ReadonlySet<string>, ys: ReadonlySet<string>): boolean => [...xs].every((x) => ys.has(x));

function liveViews(): [string, EditorView][] {
  const out: [string, EditorView][] = [];
  for (const g of useEditorStore.getState().groups.map((x) => x.id)) {
    if (!groupShowsF(g)) continue;
    const el = document.querySelector(`[data-group="${g}"][data-tab="${F}"] .cm-editor`);
    const v = el ? EditorView.findFromDOM(el as HTMLElement) : null;
    if (v) out.push([g, v]);
  }
  return out;
}

function run(style: TokenStyle, seed: number, nGroups: number, steps: number): void {
  const tokenPattern = (): RegExp => new RegExp(style.source, 'g');
  const tokensOf = (text: string): Tok[] =>
    [...text.matchAll(tokenPattern())].map((m) => ({ text: m[0], from: m.index!, to: m.index! + m[0].length }));
  const boundariesOf = (text: string): number[] => [0, ...tokensOf(text).map((t) => t.to)];
  const delta = (before: string, after: string): { added: Set<string>; removed: Set<string> } => {
    const b = new Set(tokensOf(before).map((t) => t.text));
    const a = new Set(tokensOf(after).map((t) => t.text));
    return { added: new Set([...a].filter((t) => !b.has(t))), removed: new Set([...b].filter((t) => !a.has(t))) };
  };

  const rnd = mulberry32(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  let n = 0;
  const lineTokens = new Set<string>();
  const issued = new Set<string>();
  const fresh = (line: boolean): string => {
    const t = style.make(n++);
    issued.add(t);
    if (line) lineTokens.add(t);
    return t;
  };
  /** 插入的 token(新行 token 带前导换行,即在行尾回车再输入)。 */
  const piece = (line: boolean): string => {
    const t = fresh(line);
    return line ? `\n${t}` : t;
  };
  /** 删除 token 的范围(新行 token 连同其前导换行,即删掉整行)。 */
  const rangeOf = (text: string, t: Tok): [number, number] =>
    lineTokens.has(t.text) && text[t.from - 1] === '\n' ? [t.from - 1, t.to] : [t.from, t.to];

  const initial = piece(false) + piece(false) + piece(true) + piece(true);
  useEditorStore.getState().openTab(createTab(F, initial));
  useEditorStore.getState().openTab(createTab(O, 'other'), { activate: false });
  for (let i = 1; i < nGroups; i++) useEditorStore.getState().splitGroup(GROUPS[i - 1]!, GROUPS[i]!, F);
  render(<App />);
  let disk = initial;
  let clock = 1_000_000;
  const ops: Op[] = [];
  const log: string[] = [];

  const where = (): string =>
    `\n${style.name} · seed ${seed} · ${nGroups} 组\n${log.slice(-LOG_TAIL).join('\n')}\n=> ${JSON.stringify(content())}`;

  const checkText = (): void => {
    const text = content();
    expect(text.replace(tokenPattern(), '').replace(/\n/g, ''), `只含完整 token${where()}`).toBe('');
    expect(new RegExp(`^(?:\\n?${style.source})*$`).test(text), `换行只在 token 之前${where()}`).toBe(true);
    const toks = tokensOf(text);
    for (const t of toks) {
      // 拆开的 token 拼回去恰好也是合法写法时,它不是发出过的那些之一
      expect(issued.has(t.text), `token 未被拆开(${t.text} 不是发出过的 token)${where()}`).toBe(true);
      expect(text[t.from - 1] === '\n', `${t.text} ${lineTokens.has(t.text) ? '应在行首' : '不应在行首'}${where()}`).toBe(
        lineTokens.has(t.text),
      );
    }
    expect(new Set(toks.map((t) => t.text)).size, `token 不重复${where()}`).toBe(toks.length);
    for (const [g, v] of liveViews()) expect(v.state.doc.toString(), `${g} 与 store 一致${where()}`).toBe(text);
  };

  /**
   * 重载 / 撤销重载之后按当前文本重定「哪些 token 在行首」。重载按内容差异套用,差异里共用的换行归哪一行有歧义:别的组之后整行删掉了
   * 重载改过的那一行,再撤这次重载时,恢复的旧行可能少了它的换行(只是换行位置,token 不丢不重)。其余步骤(各组的输入及其撤销 /
   * 重做,原样传给别的组)必须保持行结构。
   */
  const rebaselineLines = (): void => {
    const text = content();
    for (const t of tokensOf(text)) {
      if (text[t.from - 1] === '\n') lineTokens.add(t.text);
      else lineTokens.delete(t.text);
    }
  };

  // 各组当前的撤销栈编号:输入记在栈上;F 移到另一组(含关组时移过去)→ 栈随之过去,原组以后是新栈
  const stacks = new Map<string, string>();
  let stackSeq = 0;
  const stackOf = (g: string): string => stacks.get(g) ?? `${g}#0`;
  const groupsWithF = (): string[] => {
    const s = useEditorStore.getState();
    return s.groups.map((q) => q.id).filter((g) => groupTabsOf(s, g).some((t) => t.id === F));
  };
  /** F 从 from 移到了 to(to 原先没有它):撤销栈随之过去。 */
  const handOver = (from: string, to: string): void => {
    stacks.set(to, stackOf(from));
    stacks.set(from, `${from}#${++stackSeq}`);
  };

  /** 某组的一次输入:记下它引入 / 去掉的 token。 */
  const userEdit = (g: string, label: string, apply: () => void): void => {
    const before = content();
    log.push(`${g} ${label}`);
    act(apply);
    const d = delta(before, content());
    ops.push({ group: stackOf(g), inserted: d.added, removed: d.removed });
  };

  const undoRedo = (g: string, v: EditorView, isUndo: boolean): void => {
    const before = content();
    log.push(`${g} ${isUndo ? 'undo' : 'redo'}`);
    act(() => void (isUndo ? undo(v) : redo(v)));
    const d = delta(before, content());
    if (d.added.size === 0 && d.removed.size === 0) return;
    // 撤销:只去掉它插入的、只加回它删掉的;重做反之。它的 token 之后被别的组删掉 / 改动过的那部分随映射不再涉及,故只要求「子集」。
    const match = ops.find((op) => {
      if (op.group !== null && op.group !== stackOf(g)) return false;
      const ins = isUndo ? op.removed : op.inserted;
      const del = isUndo ? op.inserted : op.removed;
      return subset(d.added, ins) && subset(d.removed, del);
    });
    expect(
      match,
      `${g} ${isUndo ? '撤销' : '重做'} 只动某一次修改的 token:+${[...d.added].join('')} -${[...d.removed].join('')}${where()}`,
    ).toBeDefined();
    if (match?.group === null) rebaselineLines();
  };

  const reload = (label: string, text: string, discard: boolean): void => {
    const before = content();
    log.push(`${label} ${JSON.stringify(text)}`);
    act(() => useEditorStore.getState().reloadFromDisk(F, text, F, discard ? { discardChanges: true } : undefined));
    const d = delta(before, content());
    if (d.added.size > 0 || d.removed.size > 0) ops.push({ group: null, inserted: d.added, removed: d.removed });
    rebaselineLines();
  };

  for (let i = 0; i < steps; i++) {
    const live = liveViews();
    const x = rnd();
    clock += 10_000; // 每次输入自成一步撤销(不按 newGroupDelay 合并)
    const time = Transaction.time.of(clock);
    if (live.length === 0 && x < 0.6) {
      const g = pick(useEditorStore.getState().groups.map((q) => q.id));
      log.push(`${g} show F`);
      act(() => useEditorStore.getState().switchTab(F, { groupId: g }));
    } else if (x < 0.14 && live.length > 0) {
      const [g, v] = pick(live);
      const at = pick(boundariesOf(v.state.doc.toString()));
      const line = rnd() < 0.4;
      const ins = piece(line);
      userEdit(g, `${line ? 'newline' : 'type'} ${JSON.stringify(ins)}@${at}`, () =>
        v.dispatch({ changes: { from: at, insert: ins }, selection: { anchor: at + ins.length }, userEvent: 'input.type', annotations: time }),
      );
    } else if (x < 0.2 && live.length > 0) {
      const [g, v] = pick(live);
      const b = boundariesOf(v.state.doc.toString());
      const p = pick(b);
      const q = pick(b);
      if (p === q) continue;
      const [lo, hi] = [Math.min(p, q), Math.max(p, q)];
      const ta = piece(false);
      const tb = piece(false);
      userEdit(g, `multi ${ta}@${lo} ${tb}@${hi}`, () => {
        v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(lo), EditorSelection.cursor(hi)]) });
        v.dispatch({
          changes: [
            { from: lo, insert: ta },
            { from: hi, insert: tb },
          ],
          userEvent: 'input.type',
          annotations: time,
        });
      });
    } else if (x < 0.28 && live.length > 0) {
      const [g, v] = pick(live);
      const text = v.state.doc.toString();
      const toks = tokensOf(text);
      if (toks.length === 0) continue;
      const [from, to] = rangeOf(text, pick(toks));
      userEdit(g, `delete ${from}-${to}`, () => v.dispatch({ changes: { from, to }, userEvent: 'delete', annotations: time }));
    } else if (x < 0.46 && live.length > 0) {
      const [g, v] = pick(live);
      undoRedo(g, v, true);
    } else if (x < 0.54 && live.length > 0) {
      const [g, v] = pick(live);
      undoRedo(g, v, false);
    } else if (x < 0.62) {
      // 外部修改(有未保存修改时 store 不重载;文件在后台 tab 时同样发生)
      let d = disk;
      const toks = tokensOf(d);
      if (toks.length > 0 && rnd() < 0.6) {
        const [from, to] = rangeOf(d, pick(toks));
        d = d.slice(0, from) + d.slice(to);
      }
      const at = pick(boundariesOf(d));
      d = d.slice(0, at) + piece(rnd() < 0.4) + d.slice(at);
      disk = d;
      reload('external', d, false);
    } else if (x < 0.66) {
      reload('revert', disk, true);
    } else if (x < 0.74) {
      disk = content();
      log.push('save');
      act(() => useEditorStore.getState().markSaved(F, disk));
    } else if (x < 0.82) {
      const g = pick(useEditorStore.getState().groups.map((q) => q.id));
      log.push(`focus ${g}`);
      act(() => useEditorStore.getState().setActiveGroup(g));
    } else if (x < 0.91) {
      // 组切到别的 tab(F 进后台:视图卸载、状态进缓存)/ 切回
      const g = pick(useEditorStore.getState().groups.map((q) => q.id));
      const to = groupShowsF(g) ? O : F;
      log.push(`${g} switch ${to}`);
      act(() => useEditorStore.getState().switchTab(to, { groupId: g }));
    } else if (x < 0.94) {
      // 把 F 从一个组移到还没有它的组(撤销历史随之过去;VSCode moveEditor)
      const has = groupsWithF();
      const lacks = useEditorStore
        .getState()
        .groups.map((q) => q.id)
        .filter((g) => !has.includes(g));
      if (has.length === 0 || lacks.length === 0) continue;
      const from = pick(has);
      const to = pick(lacks);
      log.push(`move F ${from}->${to}`);
      act(() => void useEditorStore.getState().moveTab(F, from, to));
      handOver(from, to);
    } else {
      const groups = useEditorStore.getState().groups.map((q) => q.id);
      const missing = GROUPS.slice(0, nGroups).filter((g) => !groups.includes(g));
      if (missing.length > 0 && rnd() < 0.6) {
        const g = missing[0]!;
        const src = pick(groups);
        log.push(`reopen ${g} from ${src}`);
        act(() => void useEditorStore.getState().splitGroup(src, g, F));
      } else if (groups.length > 1) {
        const g = pick(groups);
        log.push(`close group ${g}`);
        const before = groupsWithF();
        act(() => useEditorStore.getState().removeGroup(g, 'all'));
        // 只开在这个组的 F 随之移到别的组
        const gained = groupsWithF().filter((h) => !before.includes(h));
        if (before.includes(g) && gained.length === 1) handOver(g, gained[0]!);
        stacks.set(g, `${g}#${++stackSeq}`);
      }
    }
    if (log.length > 0) log[log.length - 1] += `  → ${JSON.stringify(content())}`;
    checkText();
  }
}

/** 一种 token 写法:2 / 3 组 × 50 种子 × 120 步。 */
export function describeUndoFuzz(style: TokenStyle, salt: number): void {
  beforeEach(() => {
    useEditorStore.setState({
      tabs: [],
      activeTabId: null,
      groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
      activeGroupId: 'editor',
      groupMru: ['editor'],
      mode: 'source',
      viewRefs: new Map(),
    });
    clearEditorViewStates();
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  });
  afterEach(() => cleanup());

  describe(`fuzz(${style.name}):多组撤销 / 重做 / 重载不错位、不重复、不拼坏行`, () => {
    for (const g of [2, 3]) {
      for (let seed = 1; seed <= 50; seed++) {
        it(`${g} 组 · 种子 ${seed}`, () => {
          run(style, seed * 104729 + g * 31 + salt, g, 120);
        });
      }
    }
  });
}
