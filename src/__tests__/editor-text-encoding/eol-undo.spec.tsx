// @vitest-environment jsdom
// BDD:更改行尾序列进撤销栈、自成一步(VSCode TextModel.pushEOL)。CRLF 文件输入 Q → 改 LF → ⌘Z 恢复 CRLF 且 Q 保留 → 再 ⌘Z 撤 Q;
// ⇧⌘Z 依次重做。多组:只记在发起的活动组(同重载 reloadUndoGroupOf),别组的撤销不碰行尾。见同目录 README。
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { EditorView } from '@codemirror/view';
import { redo, undo } from '@codemirror/commands';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { createTab, useEditorStore } from '../../stores/editor.store';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { changeLineEnding } from '../../plugins/editor-encoding/encoding-actions';

const A = '/w/a.txt';
const G1 = 'editor';
const G2 = 'editor:2';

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

const tab = () => useEditorStore.getState().tabs.find((t) => t.id === A)!;
const typeQ = (v: EditorView): void =>
  act(() => v.dispatch({ changes: { from: 1, insert: 'Q' }, selection: { anchor: 2 }, userEvent: 'input.type' }));

describe('更改行尾序列进撤销栈', () => {
  it('CRLF 文件输入 Q → 改 LF → ⌘Z 恢复 CRLF、Q 保留 → 再 ⌘Z 撤 Q、不再脏;⇧⌘Z 依次重做(第九十八轮审计 B 组)', () => {
    const v = setup('a\r\nb\r\nc\r\n', [G1]).get(G1)!;
    typeQ(v);
    expect(tab().content).toBe('aQ\r\nb\r\nc\r\n');
    act(() => changeLineEnding(A, 'LF'));
    expect(tab()).toMatchObject({ content: 'aQ\nb\nc\n', dirty: true });
    act(() => void undo(v));
    expect(tab()).toMatchObject({ content: 'aQ\r\nb\r\nc\r\n', dirty: true });
    act(() => void undo(v));
    expect(tab()).toMatchObject({ content: 'a\r\nb\r\nc\r\n', dirty: false });
    act(() => void redo(v));
    expect(tab().content).toBe('aQ\r\nb\r\nc\r\n');
    act(() => void redo(v));
    expect(tab().content).toBe('aQ\nb\nc\n');
    // 之后的输入按新行尾写回
    act(() => v.dispatch({ changes: { from: v.state.doc.length, insert: 'd' }, userEvent: 'input.type' }));
    expect(tab().content).toBe('aQ\nb\nc\nd');
  });

  it('改行尾后紧接着输入:⌘Z 先撤输入,再撤行尾(自成一步,不与输入合并)', () => {
    const v = setup('a\nb\n', [G1]).get(G1)!;
    act(() => changeLineEnding(A, 'CRLF'));
    typeQ(v);
    expect(tab().content).toBe('aQ\r\nb\r\n');
    act(() => void undo(v));
    expect(tab().content).toBe('a\r\nb\r\n');
    act(() => void undo(v));
    expect(tab()).toMatchObject({ content: 'a\nb\n', dirty: false });
  });

  it('两组:只记在活动组;另一组 ⌘Z 不碰行尾,其视图随内容切换行尾', () => {
    const views = setup('a\r\nb\r\n', [G1, G2]);
    act(() => useEditorStore.getState().setActiveGroup(G1));
    act(() => changeLineEnding(A, 'LF'));
    expect(tab().content).toBe('a\nb\n');
    act(() => void undo(views.get(G2)!));
    expect(tab().content).toBe('a\nb\n');
    // 另一组的输入按新行尾写回
    act(() => views.get(G2)!.dispatch({ changes: { from: 0, insert: 'X' }, userEvent: 'input.type' }));
    expect(tab().content).toBe('Xa\nb\n');
    act(() => void undo(views.get(G1)!));
    expect(tab().content).toBe('Xa\r\nb\r\n');
  });
});
