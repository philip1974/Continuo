// @vitest-environment jsdom
// BDD:同一文件拆在多个编辑器组时,磁盘重载 / 还原只进一个组的撤销栈(显示它的组里最近使用的那个),其余组清空撤销历史 ——
// 任意组的任意撤销 / 重做序列都不把同一次修改应用两次(审计:两组各 ⌘Z 后 `alpha` → `alphalpha`、还原后 `XXalpha`)。
// 不变量用随机操作 fuzz 守护(打字 / 删除 / 撤销 / 重做 / 外部重载 / 还原 / 保存 / 切换活动组)。见同目录 README「共享文档方案」。
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { EditorView } from '@codemirror/view';
import { redo, undo, undoDepth } from '@codemirror/commands';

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

import { createTab, reloadUndoGroupOf, useEditorStore } from '../../stores/editor.store';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';

const A = '/w/a.ts';
const G1 = 'editor';
const G2 = 'editor:2';
const G3 = 'editor:3';

function reset(): void {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: G1, tabIds: [], activeTabId: null }],
    activeGroupId: G1,
    groupMru: [G1],
    mode: 'source',
    viewRefs: new Map(),
  });
}

beforeEach(() => {
  reset();
  clearEditorViewStates();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => cleanup());

/** 与 EditorPanel 同样接线:value / reloadEpoch 取自 store,输入经 updateContent 回写。 */
function GroupCode({ groupId }: { groupId: string }): ReactNode {
  const tab = useEditorStore((s) => s.tabs.find((t) => t.id === A));
  return (
    <EditorGroupIdContext.Provider value={groupId}>
      <div data-testid={`cm-${groupId}`}>
        <CodeEditor
          tabId={A}
          value={tab?.content ?? ''}
          reloadEpoch={tab?.reloadEpoch ?? 0}
          fileName={A}
          onChange={(v) => useEditorStore.getState().updateContent(A, v)}
        />
      </div>
    </EditorGroupIdContext.Provider>
  );
}

/** 打开 A 并拆到 groups 个组(都显示 A),渲染各组视图。 */
function setup(initial: string, groups: readonly string[]): Map<string, EditorView> {
  useEditorStore.getState().openTab(createTab(A, initial));
  for (let i = 1; i < groups.length; i++) useEditorStore.getState().splitGroup(groups[i - 1]!, groups[i]!, A);
  render(
    <div>
      {groups.map((g) => (
        <GroupCode key={g} groupId={g} />
      ))}
    </div>,
  );
  const views = new Map<string, EditorView>();
  for (const g of groups) {
    views.set(g, EditorView.findFromDOM(screen.getByTestId(`cm-${g}`).querySelector('.cm-editor') as HTMLElement)!);
  }
  return views;
}

const content = (): string => useEditorStore.getState().tabs.find((t) => t.id === A)!.content;
const typeAt = (v: EditorView, at: number, text: string): void =>
  act(() => v.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent: 'input.type' }));
const reloadExternal = (text: string): void => act(() => useEditorStore.getState().reloadFromDisk(A, text, A));
const revert = (text: string): void => act(() => useEditorStore.getState().reloadFromDisk(A, text, A, { discardChanges: true }));

describe('重载只记在一个组的撤销栈', () => {
  it('reloadUndoGroupOf:活动组显示该文档 → 活动组;否则按组 MRU 找显示它的组;没有组显示它 → null', () => {
    useEditorStore.getState().openTab(createTab(A, 'a'));
    useEditorStore.getState().openTab(createTab('/w/b.ts', 'b'));
    expect(reloadUndoGroupOf(useEditorStore.getState(), A)).toBeNull(); // 单组,活动 tab 是 b
    expect(reloadUndoGroupOf(useEditorStore.getState(), '/w/b.ts')).toBe(G1);
    useEditorStore.getState().splitGroup(G1, G2, A); // 新组显示 A 且成为活动组
    expect(reloadUndoGroupOf(useEditorStore.getState(), A)).toBe(G2);
    useEditorStore.getState().setActiveGroup(G1); // 活动组显示 b → A 归最近使用、显示着它的 G2
    expect(reloadUndoGroupOf(useEditorStore.getState(), A)).toBe(G2);
    expect(reloadUndoGroupOf(useEditorStore.getState(), '/w/b.ts')).toBe(G1);
  });

  it('外部重载后两组各 ⌘Z:活动组撤回重载前的内容,另一组什么也不撤(不再 alpha → alphalpha)', () => {
    const views = setup('v1', [G1, G2]);
    act(() => useEditorStore.getState().setActiveGroup(G1));
    reloadExternal('alpha');
    expect(views.get(G1)!.state.doc.toString()).toBe('alpha');
    expect(views.get(G2)!.state.doc.toString()).toBe('alpha');
    act(() => void undo(views.get(G1)!));
    expect(content()).toBe('v1');
    act(() => void undo(views.get(G2)!));
    expect(content()).toBe('v1');
    expect(views.get(G1)!.state.doc.toString()).toBe('v1');
    // 反过来:先在另一组撤也不动文本;重做在记下重载的组恢复
    act(() => void redo(views.get(G1)!));
    expect(content()).toBe('alpha');
    act(() => void undo(views.get(G2)!));
    expect(content()).toBe('alpha');
  });

  it('还原(放弃更改并重新加载)同样只在发起的活动组可撤;另一组 ⌘Z 不再插回第二遍(不再 XXalpha)', () => {
    const views = setup('alpha', [G1, G2]);
    act(() => useEditorStore.getState().setActiveGroup(G2));
    typeAt(views.get(G2)!, 0, 'XX');
    expect(content()).toBe('XXalpha');
    revert('alpha');
    expect(content()).toBe('alpha');
    act(() => void undo(views.get(G1)!));
    expect(content()).toBe('alpha');
    act(() => void undo(views.get(G2)!)); // 撤还原 → 找回 XX
    expect(content()).toBe('XXalpha');
    act(() => void undo(views.get(G1)!));
    act(() => void undo(views.get(G2)!)); // 撤本组更早的 XX
    expect(content()).toBe('alpha');
  });

  it('没记下重载的组清空撤销历史:其重载前的输入已被重载盖过,⌘Z 不把重载恢复的内容再插一遍', () => {
    const views = setup('one two', [G1, G2]);
    act(() => useEditorStore.getState().setActiveGroup(G1));
    // G2 删掉 " two" 并保存;外部进程又把 " two" 写回
    act(() => views.get(G2)!.dispatch({ changes: { from: 3, to: 7 }, userEvent: 'delete' }));
    act(() => useEditorStore.getState().markSaved(A, 'one'));
    expect(undoDepth(views.get(G2)!.state)).toBe(1);
    reloadExternal('one two');
    expect(undoDepth(views.get(G2)!.state)).toBe(0);
    act(() => void undo(views.get(G2)!));
    expect(content()).toBe('one two');
    act(() => void undo(views.get(G1)!)); // 活动组撤重载
    expect(content()).toBe('one');
  });
});

// ── fuzz ─────────────────────────────────────────────────────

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

// token = 单个互不相同的字符(CJK 统一表意文字按序取):跨组同步 / 重载都按字符取最小差异,单字符 token 不会被差异撕开。
const tokenText = (n: number): string => String.fromCharCode(0x4e00 + n);
const tokensOf = (text: string): { text: string; from: number; to: number }[] =>
  [...text].map((ch, i) => ({ text: ch, from: i, to: i + 1 }));
const boundariesOf = (text: string): number[] => [0, ...tokensOf(text).map((t) => t.to)];

/**
 * 不变量:文本始终由互不相同的 token 组成 —— 每次输入 / 重载引入的 token 都是新的,只有「某次修改被应用两次 / 撤销两次」
 * 才会让同一 token 出现两次;各组视图与 store 内容一致。
 */
function assertInvariant(views: Map<string, EditorView>, log: string[]): void {
  const text = content();
  const where = `\n${log.join('\n')}\n=> ${text}`;
  const seen = tokensOf(text).map((t) => t.text);
  expect(new Set(seen).size, `token 不重复${where}`).toBe(seen.length);
  for (const [g, v] of views) expect(v.state.doc.toString(), `${g} 与 store 一致${where}`).toBe(text);
}

function runFuzz(seed: number, groups: readonly string[], steps: number): void {
  const rnd = mulberry32(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  let next = 3;
  const fresh = (): string => tokenText(next++);
  const initial = tokenText(0) + tokenText(1) + tokenText(2);
  const views = setup(initial, groups);
  let disk = initial;
  const log: string[] = [];
  const mutateDisk = (): string => {
    let d = disk;
    const toks = tokensOf(d);
    if (toks.length > 0 && rnd() < 0.7) {
      const t = pick(toks);
      d = d.slice(0, t.from) + d.slice(t.to);
    }
    const at = pick(boundariesOf(d));
    return d.slice(0, at) + fresh() + d.slice(at);
  };
  for (let i = 0; i < steps; i++) {
    const g = pick(groups);
    const v = views.get(g)!;
    const r = rnd();
    if (r < 0.25) {
      const at = pick(boundariesOf(v.state.doc.toString()));
      const tok = fresh();
      log.push(`${g} type ${tok}@${at}`);
      typeAt(v, at, tok);
    } else if (r < 0.37) {
      const toks = tokensOf(v.state.doc.toString());
      if (toks.length === 0) continue;
      const t = pick(toks);
      log.push(`${g} delete ${t.text}`);
      act(() => v.dispatch({ changes: { from: t.from, to: t.to }, userEvent: 'delete' }));
    } else if (r < 0.6) {
      log.push(`${g} undo`);
      act(() => void undo(v));
    } else if (r < 0.72) {
      log.push(`${g} redo`);
      act(() => void redo(v));
    } else if (r < 0.8) {
      disk = mutateDisk();
      log.push(`external ${disk}`);
      reloadExternal(disk); // 有未保存修改 → 不重载(store 跳过)
    } else if (r < 0.86) {
      log.push(`revert ${disk}`);
      revert(disk);
    } else if (r < 0.92) {
      disk = content();
      log.push(`save ${disk}`);
      act(() => useEditorStore.getState().markSaved(A, disk));
    } else {
      log.push(`focus ${g}`);
      act(() => useEditorStore.getState().setActiveGroup(g));
    }
    assertInvariant(views, log);
  }
}

describe('fuzz:任意组的任意撤销 / 重做序列不把同一次修改应用两次', () => {
  for (const n of [2, 3]) {
    for (let seed = 1; seed <= 12; seed++) {
      it(`${n} 组 · 种子 ${seed}`, () => {
        runFuzz(seed * 7919 + n, [G1, G2, G3].slice(0, n), 80);
      });
    }
  }
});
