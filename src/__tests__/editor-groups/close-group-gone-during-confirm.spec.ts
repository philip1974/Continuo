// @vitest-environment jsdom
// BDD: editor-groups / 关组确认框开着时该组已不在 → 确认后什么都不关(边界审计第 192 轮)
// 探针:关闭编辑器组的确认框开着时该组已不在(tab 都移走 / 关掉,只剩一个组)→ 确认后按发起时的 ids 对已不存在的组 closeTab,
// 单组模式下 closeTab 不看 groupId → 关掉剩下那个组里的同名文档(含从未问过的脏文档)。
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
import { closeEditorGroup, registerEditorPanelActions, type EditorPanelActions } from '../../panels/Editor/editor-commands';

const X = '/w/x.ts';
const SHARED = '/w/shared.ts';
const st = () => useEditorStore.getState();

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

function setup(): void {
  // editor: SHARED;editor:2: SHARED X。SHARED、X 脏
  st().openTab(createTab(SHARED, 's'));
  st().splitGroup('editor', 'editor:2', SHARED);
  st().openTab(createTab(X, 'x'));
  st().updateContent(SHARED, 's-mine');
  st().updateContent(X, 'x-mine');
}

describe('关闭编辑器组:确认框开着时该组已不在', () => {
  {
    const register = registerEditorPanelActions;
    const close = closeEditorGroup;
    it(`组里的 tab 都移到另一组后点「不保存」→ 另一组里没问过的脏文档不该被关`, async () => {
      setup();
      const calls: string[][] = [];
      const actions = {
        confirmCloseDocs: async (ids: readonly string[]) => {
          if (calls.length >= 6) throw new Error('confirm loop does not terminate');
          calls.push([...ids]);
          await Promise.resolve();
          if (calls.length === 1) {
            st().moveTab(X, 'editor:2', 'editor');
            st().closeTab(SHARED, 'editor:2');
          }
          return true;
        },
      } as unknown as EditorPanelActions;
      const d1 = register(actions, 'editor');
      const d2 = register(actions, 'editor:2');
      await close('editor:2');
      d1();
      d2();
      expect(editorGroupsOf(st()).map((g) => g.id)).toEqual(['editor']);
      expect(JSON.stringify({ calls, tabs: st().tabs.map((t) => [t.id, t.dirty]) })).toContain(SHARED + '",true');
    });
  }
});
