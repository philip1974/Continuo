// @vitest-environment jsdom
// BDD: editor-groups / 答过「不保存」的文档之后被保存又改脏 → 再问(边界审计第 193 轮)
// 外层循环的「已问」只增不剪:第一轮答了「不保存」的脏文档记进已问;第二轮(为新出现的脏文档再问)的框开着时它在别的窗口被保存
//(第二轮结束时是干净的,看得到);第三轮的框开着时又被输入 —— 这份修改从未被问到,却因「已问过」随全部关闭而关掉。
// 面板内确认框的口径:已问只留「此刻仍脏」的,每轮把已变干净的剔掉。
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

import { createTab, useEditorStore } from '../../stores/editor.store';
import { closeAllEditors, registerEditorPanelActions, type EditorPanelActions } from '../../panels/Editor/editor-commands';

const A = '/w/a.ts';
const st = () => useEditorStore.getState();
const isDirty = (id: string): boolean => st().tabs.some((t) => t.id === id && t.dirty);
const openDirty = (id: string): void => {
  st().openTab(createTab(id, 'c'));
  st().updateContent(id, 'mine');
};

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

describe('全部关闭:答过「不保存」的文档之后被保存、又被改脏', () => {
  it('第二轮框开着时被保存、第三轮框开着时又输入 → 关闭前为它再问一次', async () => {
    openDirty(A);
    // 每次确认:先发生「框开着时的事」,再对这批里脏的答「不保存」;记下返回时这批里脏的
    const during: (() => void)[] = [
      () => openDirty('/w/n1.ts'),
      () => {
        st().markSaved(A);
        openDirty('/w/n2.ts');
      },
      () => st().updateContent(A, 'typed after save'),
    ];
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
    const dispose = registerEditorPanelActions({ confirmCloseDocs } as unknown as EditorPanelActions, 'editor');
    await closeAllEditors(false);
    dispose();
    // 保存之后的那份修改:要么被问到(第三次确认之后还有一次列了 A 且当时是脏的),要么 A 还开着
    const askedAfterSave = calls.slice(3).some((c) => c.dirty.includes(A));
    expect(askedAfterSave || isDirty(A), `calls=${JSON.stringify(calls)}`).toBe(true);
  });
});
