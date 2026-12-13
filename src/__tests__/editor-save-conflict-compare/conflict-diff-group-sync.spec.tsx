// @vitest-environment jsdom
// BDD:冲突比较「你的版本」一侧与编辑器组之间同步同一文档,走编辑器组之间的同一机制(原始修改、不进对方撤销栈) ——
// 各自只撤自己的输入,任意撤销 / 重做序列都不把同一修改应用两次(第 262 轮 B 组:组 1 输入 `Y` 撤掉后,差异右侧 ⌘Z 把 `Y`
// 加回来,组 1 再 ⌘⇧Z → `YY`;差异右侧 ⌘Z 撤掉组 1 的输入)。多处编辑按原始修改套用,对侧光标按区段映射、不被整体替换挤走。
// 见同目录 README 契约 3、editor-groups README「共享文档方案」。
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { EditorView } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { redo, undo, undoDepth } from '@codemirror/commands';

const DISK = 'disk\n';
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('@/lib/announce', () => ({ announce: vi.fn() }));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async () => ({ ok: true, data: DISK })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, useEditorStore } from '@/stores/editor.store';
import { CodeEditor } from '@/panels/Editor/CodeEditor';
import { ConflictDiffPanel } from '@/panels/Editor/ConflictDiffPanel';
import { EditorGroupIdContext } from '@/panels/Editor/editor-group-context';
import { clearEditorViewStates } from '@/panels/Editor/editor-view-state-cache';
import { CONFLICT_DIFF_PANEL_TYPE, CONFLICT_DIFF_TITLE_KEY } from '@/panels/Editor/conflict-diff-constants';
import { conflictDiffMineViewOf } from '@/panels/Editor/conflict-diff-mine-view';

const A = '/w/a.ts';
const G1 = 'editor';

beforeEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: G1, tabIds: [], activeTabId: null }],
    activeGroupId: G1,
    groupMru: [G1],
    mode: 'source',
    viewRefs: new Map(),
  });
  clearEditorViewStates();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => cleanup());

function GroupCode(): ReactNode {
  const tab = useEditorStore((s) => s.tabs.find((t) => t.id === A));
  return (
    <EditorGroupIdContext.Provider value={G1}>
      <div data-testid="cm-g1">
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

/** 组 1 显示 A,同时打开 A 的冲突比较(差异右侧 = 同一文档)。 */
async function setup(initial: string): Promise<{ g1: EditorView; diff: EditorView }> {
  useEditorStore.getState().openTab(createTab(A, initial));
  const params = { tabId: A, groupId: G1, titleKey: CONFLICT_DIFF_TITLE_KEY, titleArgs: { name: 'a.ts' } } as const;
  render(
    <div>
      <GroupCode />
      <ConflictDiffPanel params={params} />
    </div>,
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  const g1 = EditorView.findFromDOM(screen.getByTestId('cm-g1').querySelector('.cm-editor') as HTMLElement)!;
  const diff = EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-merge-b')!)!;
  return { g1, diff };
}

const content = (): string => useEditorStore.getState().tabs.find((t) => t.id === A)!.content;
const typeAt = (v: EditorView, at: number, text: string): void =>
  act(() => v.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent: 'input.type' }));

describe('差异右侧与编辑器组:各自只撤自己的输入', () => {
  // 第 265 轮:活动 dock 面板是差异 tab 时菜单 / ⌘Z 撤销经此找到「你的版本」(VSCode getActiveCodeEditor 对差异编辑器返回 modified)
  it('差异 tab 登记的「你的版本」是右侧视图;卸载后注销', async () => {
    const { g1, diff } = await setup('mine\n');
    const panel = { view: { contentComponent: CONFLICT_DIFF_PANEL_TYPE }, params: { tabId: A, groupId: G1 } };
    expect(conflictDiffMineViewOf(panel)).toBe(diff);
    expect(conflictDiffMineViewOf(panel)).not.toBe(g1);
    cleanup();
    expect(conflictDiffMineViewOf(panel)).toBeUndefined();
  });

  it('组 1 输入 Y 后撤掉:差异右侧 ⌘Z 不把 Y 加回来,组 1 ⌘⇧Z 只恢复一个 Y(不出现 YY)', async () => {
    const { g1, diff } = await setup('mine\n');
    typeAt(g1, 0, 'Y');
    expect(diff.state.doc.toString()).toBe('Ymine\n');
    expect(undoDepth(diff.state)).toBe(0);
    act(() => void undo(g1));
    expect(content()).toBe('mine\n');
    expect(diff.state.doc.toString()).toBe('mine\n');
    act(() => void undo(diff));
    expect(content()).toBe('mine\n');
    act(() => void redo(g1));
    expect(content()).toBe('Ymine\n');
    expect(diff.state.doc.toString()).toBe('Ymine\n');
  });

  it('组 1 输入 Q:差异右侧 ⌘Z 不撤组 1 的输入;差异右侧自己的输入照常可撤,组 1 的输入留在原处', async () => {
    const { g1, diff } = await setup('mine\n');
    typeAt(diff, 4, 'M');
    expect(content()).toBe('mineM\n');
    typeAt(g1, 0, 'Q');
    expect(diff.state.doc.toString()).toBe('QmineM\n');
    act(() => void undo(diff));
    expect(content()).toBe('Qmine\n');
    act(() => void undo(diff));
    expect(content()).toBe('Qmine\n');
    // 反向:差异右侧的输入不进组 1 的撤销栈
    act(() => void undo(g1));
    expect(content()).toBe('mine\n');
    act(() => void undo(g1));
    expect(content()).toBe('mine\n');
  });

  it('还原(磁盘重载)只进编辑器组的撤销栈:差异右侧清空撤销历史,⌘Z 不撤重载、也不再撤重载前的输入', async () => {
    const { g1, diff } = await setup('mine\n');
    typeAt(diff, 4, 'M');
    act(() => useEditorStore.getState().reloadFromDisk(A, 'disk2\n', A, { discardChanges: true }));
    expect(diff.state.doc.toString()).toBe('disk2\n');
    expect(undoDepth(diff.state)).toBe(0);
    act(() => void undo(diff));
    expect(content()).toBe('disk2\n');
    act(() => void undo(g1));
    expect(content()).toBe('mineM\n');
    expect(diff.state.doc.toString()).toBe('mineM\n');
  });

  it('组 1 多光标多处编辑:差异右侧按原始修改套用,夹在两处之间的光标留在原处', async () => {
    const { g1, diff } = await setup('aaa\nbbb\nccc\n');
    act(() => diff.dispatch({ selection: EditorSelection.cursor(5) })); // bbb 中间
    act(() =>
      g1.dispatch({
        changes: [
          { from: 0, insert: 'X' },
          { from: 11, insert: 'Z' },
        ],
        userEvent: 'input.type',
      }),
    );
    expect(diff.state.doc.toString()).toBe('Xaaa\nbbb\ncccZ\n');
    expect(diff.state.selection.main.head).toBe(6);
  });

  it('差异右侧多处编辑:组 1 的光标按区段映射', async () => {
    const { g1, diff } = await setup('aaa\nbbb\nccc\n');
    act(() => g1.dispatch({ selection: EditorSelection.cursor(5) }));
    act(() =>
      diff.dispatch({
        changes: [
          { from: 0, insert: 'X' },
          { from: 11, insert: 'Z' },
        ],
        userEvent: 'input.type',
      }),
    );
    expect(content()).toBe('Xaaa\nbbb\ncccZ\n');
    expect(g1.state.doc.toString()).toBe('Xaaa\nbbb\ncccZ\n');
    expect(g1.state.selection.main.head).toBe(6);
  });
});
