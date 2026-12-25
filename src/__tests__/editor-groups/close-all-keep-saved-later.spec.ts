// @vitest-environment jsdom
// BDD: editor-groups / 全部关闭:保存失败留下的文档在再问期间已存好 → 一起关(边界审计第 194 轮)
// 外层循环的「留下」只增不剪:第一轮没保存成的文档记进留下;第二轮(为新出现的脏文档再问)的框开着时它被存好(覆盖确认框里点了
// 「覆盖」/ 别的窗口 ⌘S)—— 此刻是干净的,却仍被留着不关,命令对它毫无反应,要再点一次。
// 面板内确认框的口径:返回前把已变干净的从留下里剔掉。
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
import {
  closeAllEditors,
  registerEditorPanelActions,
  type CloseDocsPartial,
  type EditorPanelActions,
} from '../../panels/Editor/editor-commands';

const A = '/w/a.ts';
const LATE = '/w/late.ts';
const st = () => useEditorStore.getState();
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

/** 第一轮:A 没保存成(留下),框开着时又多了一个脏文档;第二轮:为它再问,由 duringSecond 决定框开着时 A 的遭遇,答「不保存」。 */
async function closeAllWith(duringSecond: () => void): Promise<string[][]> {
  openDirty(A);
  const calls: string[][] = [];
  const confirmCloseDocs = async (ids: readonly string[]): Promise<boolean | CloseDocsPartial> => {
    calls.push([...ids]);
    if (calls.length > 6) throw new Error('确认次数超限(疑似不终止)');
    await Promise.resolve();
    if (calls.length === 1) {
      openDirty(LATE);
      return { renamed: new Map(), keep: new Set([A]) };
    }
    duringSecond();
    return true;
  };
  const dispose = registerEditorPanelActions({ confirmCloseDocs } as unknown as EditorPanelActions, 'editor');
  try {
    await closeAllEditors(false);
  } finally {
    dispose();
  }
  return calls;
}

describe('全部关闭:没保存成而留下的文档之后被存好', () => {
  it('再问的框开着时它已保存(此刻干净)→ 随其余一起关', async () => {
    const calls = await closeAllWith(() => st().markSaved(A));
    expect(calls).toEqual([[A], [LATE]]);
    expect(st().tabs.map((t) => t.id)).toEqual([]);
  });

  it('对照:一直没保存成(仍脏)→ 留下,其余照关', async () => {
    const calls = await closeAllWith(() => undefined);
    expect(calls).toEqual([[A], [LATE]]);
    expect(st().tabs.map((t) => [t.id, t.dirty])).toEqual([[A, true]]);
  });
});
