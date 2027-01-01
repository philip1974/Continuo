// @vitest-environment jsdom
// BDD: editor-groups / 再问的确认框开着时,先前问过且当时干净的文档变脏 → 再问(边界审计第 192 轮)
// 外层循环的「已问」只增不减:第一轮列进去时是干净的文档,在第二轮(为新变成随之关闭的脏文档再问)的框开着时被改脏 ——
// 第二轮的 confirmCloseDocs 只复查自己那批 ids,外层又因「已问过」跳过它 → 未保存的修改从未被问到就随之关闭。
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async () => ({ ok: true, data: 'x' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, editorGroupsOf, useEditorStore } from '../../stores/editor.store';
import {
  closeAllEditors,
  closeEditorGroup,
  registerEditorPanelActions,
  type EditorPanelActions,
} from '../../panels/Editor/editor-commands';

const A = '/w/a.ts';
const B = '/w/b.ts';
const C = '/w/c.ts';
const SHARED = '/w/shared.ts';
const st = () => useEditorStore.getState();
const isDirty = (id: string): boolean => st().tabs.some((t) => t.id === id && t.dirty);

/**
 * 按 confirmCloseDocs 的契约应答的桩:每次调用先执行 during[n](确认框开着时发生的事),再对「此刻这批 ids 里脏的」答「不保存」(true)。
 * 调用超过 6 次即抛错(断路器)。返回每次调用时的 ids 与当时已脏的 ids。
 */
function answering(during: readonly (() => void)[]): { readonly calls: { ids: string[]; dirty: string[] }[]; readonly dispose: () => void } {
  const calls: { ids: string[]; dirty: string[] }[] = [];
  const confirmCloseDocs = async (ids: readonly string[]): Promise<boolean> => {
    if (calls.length >= 6) throw new Error('confirm loop does not terminate');
    const n = calls.length;
    calls.push({ ids: [...ids], dirty: [] });
    await Promise.resolve();
    during[n]?.();
    calls[n]!.dirty = ids.filter(isDirty);
    return true;
  };
  const actions = { confirmCloseDocs } as unknown as EditorPanelActions;
  const disposers = editorGroupsOf(st()).map((g) => registerEditorPanelActions(actions, g.id));
  return { calls, dispose: () => disposers.forEach((d) => d()) };
}

/** 用户对 id 的未保存修改表过态:某次确认返回时它在那批 ids 里且是脏的。 */
const consented = (calls: readonly { ids: string[]; dirty: string[] }[], id: string): boolean => calls.some((c) => c.dirty.includes(id));

beforeEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    stickyTabs: new Map(),
    previewTabs: new Map(),
    tabMru: new Map(),
    mode: 'source',
    viewRefs: new Map(),
  });
});

describe('再问的确认框开着时,前一轮问过的干净文档变脏', () => {
  it('全部关闭:第二轮的框开着时 A 被改脏 → A 要么再问、要么留下', async () => {
    // editor: SHARED A B(活动组);editor:2: SHARED(固定)C。SHARED、B 脏,A 干净
    st().openTab(createTab(SHARED, 's'));
    st().splitGroup('editor', 'editor:2', SHARED);
    st().openTab(createTab(C, 'c'));
    st().pinEditor(SHARED, 'editor:2');
    st().setActiveGroup('editor');
    st().openTab(createTab(A, 'a'));
    st().openTab(createTab(B, 'b'));
    st().updateContent(SHARED, 's-mine');
    st().updateContent(B, 'b-mine');
    const { calls, dispose } = answering([
      // 第一轮(A B C)的框开着:SHARED 在 editor:2 被关掉 → 变成随之关闭
      () => st().closeTab(SHARED, 'editor:2'),
      // 第二轮(SHARED)的框开着:A 被改脏
      () => st().updateContent(A, 'a-mine'),
    ]);
    await closeAllEditors(false);
    dispose();
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls[1]!.ids).toEqual([SHARED]);
    expect(isDirty(A) || consented(calls, A)).toBe(true);
  });

  it('关闭编辑器组:第二轮的框开着时 A 被改脏 → A 要么再问、要么组不关', async () => {
    // editor: SHARED;editor:2: SHARED A B。SHARED、B 脏,A 干净
    st().openTab(createTab(SHARED, 's'));
    st().splitGroup('editor', 'editor:2', SHARED);
    st().openTab(createTab(A, 'a'));
    st().openTab(createTab(B, 'b'));
    st().updateContent(SHARED, 's-mine');
    st().updateContent(B, 'b-mine');
    const { calls, dispose } = answering([
      () => st().closeTab(SHARED, 'editor'),
      () => st().updateContent(A, 'a-mine'),
    ]);
    await closeEditorGroup('editor:2');
    dispose();
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls[1]!.ids).toEqual([SHARED]);
    expect(isDirty(A) || consented(calls, A)).toBe(true);
  });

  it('对照:只有一轮时(框开着时 A 变脏由 confirmCloseDocs 自己复查)A 算问过', async () => {
    st().openTab(createTab(A, 'a'));
    st().openTab(createTab(B, 'b'));
    st().updateContent(B, 'b-mine');
    const { calls, dispose } = answering([() => st().updateContent(A, 'a-mine')]);
    await closeAllEditors(false);
    dispose();
    expect(calls).toHaveLength(1);
    expect(consented(calls, A)).toBe(true);
    expect(st().tabs).toEqual([]);
  });
});
