// @vitest-environment jsdom
// BDD(不变量 fuzz):同一文件拆在 2–3 个编辑器组,随机做打字(单 / 多光标)、删除、换行插行、撤销、重做、外部重载、还原、保存、
// 切到别的 tab 再切回(后台 tab 被外部修改)、关组 / 重开、切换活动组。每步断言:
//   - 文本只由完整 token 组成、每个 token 至多出现一次(某次修改被应用两次 / 撤销两次才会重复);
//   - 「新行」token 仍在行首、普通 token 不在行首(行没被拼坏;第 91 轮审计:两组在同一处各加一行,⌘Z 后 `L2foo\n\nL3`);
//   - 每次撤销 / 重做只增删「该组的某一次输入」或「某一次重载」的 token;
//   - 各组挂着的视图与 store 内容一致。
// token = 两个连续的、全局唯一的 CJK 字符:差异算法撕不开它,只有位置映射错了才会把它拆开 / 重复。见同目录 README「共享文档方案」。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, Transaction } from '@codemirror/state';
import { redo, undo } from '@codemirror/commands';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async () => ({ ok: true, data: '' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, groupActiveTabIdOf, useEditorStore } from '../../stores/editor.store';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';

const F = '/w/f.ts';
const O = '/w/other.ts';
const GROUPS = ['editor', 'editor:2', 'editor:3'];
/** 失败时打印的最近步数(每步带操作后的内容)。 */
const LOG_TAIL = 200;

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

const PAIR = /[一-鿿]{2}/g;
const content = (): string => useEditorStore.getState().tabs.find((t) => t.id === F)?.content ?? '';
const groupShowsF = (g: string): boolean => groupActiveTabIdOf(useEditorStore.getState(), g) === F;

interface Tok {
  readonly text: string;
  readonly from: number;
  readonly to: number;
}
const tokensOf = (text: string): Tok[] => [...text.matchAll(PAIR)].map((m) => ({ text: m[0], from: m.index!, to: m.index! + 2 }));
const boundariesOf = (text: string): number[] => [0, ...tokensOf(text).map((t) => t.to)];

/** 一次修改:某组的一次输入(group)或一次重载 / 还原(group = null)引入 / 去掉的 token。 */
interface Op {
  readonly group: string | null;
  readonly inserted: ReadonlySet<string>;
  readonly removed: ReadonlySet<string>;
}

function delta(before: string, after: string): { added: Set<string>; removed: Set<string> } {
  const b = new Set(tokensOf(before).map((t) => t.text));
  const a = new Set(tokensOf(after).map((t) => t.text));
  return { added: new Set([...a].filter((t) => !b.has(t))), removed: new Set([...b].filter((t) => !a.has(t))) };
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

function run(seed: number, nGroups: number, steps: number): void {
  const rnd = mulberry32(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  let n = 0;
  const lineTokens = new Set<string>();
  const fresh = (line: boolean): string => {
    const k = 0x4e00 + 2 * n++;
    const t = String.fromCharCode(k) + String.fromCharCode(k + 1);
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

  const where = (): string => `\nseed ${seed} · ${nGroups} 组\n${log.slice(-LOG_TAIL).join('\n')}\n=> ${JSON.stringify(content())}`;

  const checkText = (): void => {
    const text = content();
    expect(text.replace(PAIR, '').replace(/\n/g, ''), `只含完整 token${where()}`).toBe('');
    expect(/^(?:\n?[一-鿿]{2})*$/.test(text), `换行只在 token 之前${where()}`).toBe(true);
    const toks = tokensOf(text);
    for (const t of toks) {
      const k = t.text.charCodeAt(0);
      expect((k - 0x4e00) % 2 === 0 && t.text.charCodeAt(1) === k + 1, `token 未被拆开${where()}`).toBe(true);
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

  /** 某组的一次输入:记下它引入 / 去掉的 token。 */
  const userEdit = (g: string, label: string, apply: () => void): void => {
    const before = content();
    log.push(`${g} ${label}`);
    act(apply);
    const d = delta(before, content());
    ops.push({ group: g, inserted: d.added, removed: d.removed });
  };

  const undoRedo = (g: string, v: EditorView, isUndo: boolean): void => {
    const before = content();
    log.push(`${g} ${isUndo ? 'undo' : 'redo'}`);
    act(() => void (isUndo ? undo(v) : redo(v)));
    const d = delta(before, content());
    if (d.added.size === 0 && d.removed.size === 0) return;
    // 撤销:只去掉它插入的、只加回它删掉的;重做反之。它的 token 之后被别的组删掉 / 改动过的那部分随映射不再涉及,故只要求「子集」。
    const match = ops.find((op) => {
      if (op.group !== null && op.group !== g) return false;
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
    } else if (x < 0.93) {
      // 组切到别的 tab(F 进后台:视图卸载、状态进缓存)/ 切回
      const g = pick(useEditorStore.getState().groups.map((q) => q.id));
      const to = groupShowsF(g) ? O : F;
      log.push(`${g} switch ${to}`);
      act(() => useEditorStore.getState().switchTab(to, { groupId: g }));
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
        act(() => useEditorStore.getState().removeGroup(g, 'all'));
      }
    }
    if (log.length > 0) log[log.length - 1] += `  → ${JSON.stringify(content())}`;
    checkText();
  }
}

describe('fuzz:多组撤销 / 重做 / 重载不错位、不重复、不拼坏行', () => {
  for (const g of [2, 3]) {
    for (let seed = 1; seed <= 50; seed++) {
      it(`${g} 组 · 种子 ${seed}`, () => {
        run(seed * 104729 + g * 31, g, 120);
      });
    }
  }
});
