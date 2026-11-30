// @vitest-environment jsdom
// BDD:同一文件拆在多个编辑器组时,磁盘重载 / 还原只进一个组的撤销栈(显示它的组里最近使用的那个),其余组清空撤销历史 ——
// 任意组的任意撤销 / 重做序列都不把同一次修改应用两次(审计:两组各 ⌘Z 后 `alpha` → `alphalpha`、还原后 `XXalpha`)。
// 一个组的修改以原始修改套进别的组(挂着的视图与后台缓存的状态),重载以细粒度差异套用:别组的输入在撤重载 / 撤本组输入后
// 留在原处、不被拼坏(第 91 轮审计)。文件在后台 tab 时的重载就地套进缓存状态,切回后可撤。
// 不变量的随机操作 fuzz 见 editor-groups-undo-fuzz.spec.tsx。见同目录 README「共享文档方案」。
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

import { createTab, groupActiveTabIdOf, reloadUndoGroupOf, useEditorStore } from '../../stores/editor.store';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';

const A = '/w/a.ts';
const G1 = 'editor';
const G2 = 'editor:2';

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

describe('一个组的修改以原始修改套进别的组,重载按细粒度差异套用', () => {
  it('两组在同一行尾各加一行:先加的那组 ⌘Z 只撤自己那行,不把行拼坏(不再 `L2foo\\n\\nL3`)', () => {
    const views = setup('L1\nL2\nL3\n', [G1, G2]);
    const a = views.get(G1)!;
    const b = views.get(G2)!;
    typeAt(b, 5, '\nbar'); // G2 在 L2 行尾回车、输入 bar
    expect(a.state.doc.toString()).toBe('L1\nL2\nbar\nL3\n');
    typeAt(a, 5, '\nfoo'); // G1 同样在 L2 行尾加一行 foo
    expect(content()).toBe('L1\nL2\nfoo\nbar\nL3\n');
    act(() => void undo(b));
    expect(content()).toBe('L1\nL2\nfoo\nL3\n');
    expect(a.state.doc.toString()).toBe('L1\nL2\nfoo\nL3\n');
    act(() => void undo(a));
    expect(content()).toBe('L1\nL2\nL3\n');
    act(() => void redo(b));
    expect(content()).toBe('L1\nL2\nbar\nL3\n');
  });

  it('外部改了第 1 / 5 行,另一组在第 3 行行尾打字,记下重载的组 ⌘Z:只撤回第 1 / 5 行,第 3 行的输入留在原处', () => {
    const views = setup('one\ntwo\nthree\nfour\nfive\n', [G1, G2]);
    act(() => useEditorStore.getState().setActiveGroup(G1));
    reloadExternal('ONE\ntwo\nthree\nfour\nFIVE\n');
    const b = views.get(G2)!;
    typeAt(b, b.state.doc.line(3).to, '!!');
    expect(content()).toBe('ONE\ntwo\nthree!!\nfour\nFIVE\n');
    act(() => void undo(views.get(G1)!));
    expect(content()).toBe('one\ntwo\nthree!!\nfour\nfive\n');
    act(() => void undo(b)); // 本组的输入照常可撤
    expect(content()).toBe('one\ntwo\nthree\nfour\nfive\n');
  });
});

// ── 后台 tab(组切到别的文件:视图卸载、状态在缓存里)──────────────

const O = '/w/other.ts';

/** 同 EditorPanel:组的活动 tab 才挂 CodeEditor(key = tab id;切走即卸载,视图状态进缓存)。 */
function ActiveTabGroup({ groupId }: { groupId: string }): ReactNode {
  const active = useEditorStore((s) => groupActiveTabIdOf(s, groupId));
  const tab = useEditorStore((s) => s.tabs.find((t) => t.id === active));
  if (!tab) return null;
  return (
    <EditorGroupIdContext.Provider value={groupId}>
      <div data-testid={`tab-${groupId}`}>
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

/** store 里的每个组各一个面板(组增删随之挂载 / 卸载)。 */
function ActiveTabGroups(): ReactNode {
  const ids = useEditorStore((s) => s.groups.map((g) => g.id).join(','));
  return (
    <div>
      {ids.split(',').map((g) => (
        <ActiveTabGroup key={g} groupId={g} />
      ))}
    </div>
  );
}

/** 打开 A(与后台的 O)并拆到 groups 个组,各组按活动 tab 渲染。 */
function setupTabs(initial: string, groups: readonly string[]): void {
  useEditorStore.getState().openTab(createTab(A, initial));
  useEditorStore.getState().openTab(createTab(O, 'other'), { activate: false });
  for (let i = 1; i < groups.length; i++) useEditorStore.getState().splitGroup(groups[i - 1]!, groups[i]!, A);
  render(<ActiveTabGroups />);
}

const viewIn = (g: string): EditorView =>
  EditorView.findFromDOM(screen.getByTestId(`tab-${g}`).querySelector('.cm-editor') as HTMLElement)!;
const show = (tabId: string, g: string): void => act(() => useEditorStore.getState().switchTab(tabId, { groupId: g }));

describe('文件在后台 tab / 新进入另一个组时', () => {
  it('被外部修改:切回后 ⌘Z 撤回重载,再 ⌘Z 撤切走前的输入(撤销历史不丢,VSCode 同)', () => {
    setupTabs('abc', [G1]);
    typeAt(viewIn(G1), 3, 'XYZ');
    act(() => useEditorStore.getState().markSaved(A, 'abcXYZ'));
    show(O, G1);
    reloadExternal('abcXYZ-ext');
    show(A, G1);
    expect(viewIn(G1).state.doc.toString()).toBe('abcXYZ-ext');
    act(() => void undo(viewIn(G1)));
    expect(content()).toBe('abcXYZ');
    act(() => void undo(viewIn(G1)));
    expect(content()).toBe('abc');
  });

  it('两组都在后台时被外部修改:只有最近使用的组记下重载,另一组切回后 ⌘Z 不再撤一遍', () => {
    setupTabs('one two', [G1, G2]);
    show(O, G1);
    show(O, G2); // G2 最近使用
    reloadExternal('one');
    show(A, G1);
    expect(viewIn(G1).state.doc.toString()).toBe('one');
    act(() => void undo(viewIn(G1)));
    expect(content()).toBe('one');
    show(A, G2);
    act(() => void undo(viewIn(G2)));
    expect(content()).toBe('one two');
    act(() => void undo(viewIn(G1)));
    expect(content()).toBe('one two'); // 不再 `one two two`
  });

  it('另一组在同一处加了一行:切回后 ⌘Z 只撤本组那行(别组的修改按原始修改套进缓存状态)', () => {
    setupTabs('L1\nL2\nL3\n', [G1, G2]);
    typeAt(viewIn(G1), 5, '\nbar');
    show(O, G1);
    typeAt(viewIn(G2), 5, '\nfoo');
    expect(content()).toBe('L1\nL2\nfoo\nbar\nL3\n');
    show(A, G1);
    act(() => void undo(viewIn(G1)));
    expect(content()).toBe('L1\nL2\nfoo\nL3\n');
  });

  it('只开在一个组时,重载插回了本组删掉的内容:撤销历史保留;文档开到第二个组后清空,别组删了又撤回那段后本组 ⌘Z 不再插第二遍', () => {
    setupTabs('one two', [G1]);
    act(() => viewIn(G1).dispatch({ changes: { from: 3, to: 7 }, userEvent: 'delete' }));
    act(() => useEditorStore.getState().markSaved(A, 'one'));
    reloadExternal('one two'); // 外部进程把 " two" 写回
    expect(undoDepth(viewIn(G1).state)).toBe(2); // 单组:重载之下的历史保留(VSCode 同)
    act(() => void useEditorStore.getState().splitGroup(G1, G2, A));
    expect(undoDepth(viewIn(G1).state)).toBe(0);
    act(() => viewIn(G2).dispatch({ changes: { from: 3, to: 7 }, userEvent: 'delete' }));
    act(() => void undo(viewIn(G2)));
    expect(content()).toBe('one two');
    act(() => void undo(viewIn(G1)));
    act(() => void undo(viewIn(G1)));
    expect(content()).toBe('one two'); // 不再 `one two two`
  });

  it('文件新挂进另一组时不带走这一组的撤销历史:两组各 ⌘Z 不把同一次删除撤回两遍', () => {
    setupTabs('one two', [G1]);
    act(() => viewIn(G1).dispatch({ changes: { from: 3, to: 7 }, userEvent: 'delete' }));
    show(O, G1); // G1 的状态(含撤销历史)进缓存
    act(() => void useEditorStore.getState().splitGroup(G1, G2, A));
    expect(viewIn(G2).state.doc.toString()).toBe('one');
    expect(undoDepth(viewIn(G2).state)).toBe(0);
    show(A, G1);
    act(() => void undo(viewIn(G1)));
    expect(content()).toBe('one two');
    act(() => void undo(viewIn(G2)));
    expect(content()).toBe('one two');
  });
});
