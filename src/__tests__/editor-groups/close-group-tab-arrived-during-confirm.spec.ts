// @vitest-environment jsdom
// BDD: editor-groups / 关组确认框开着时组里新来的 tab 随组关闭(边界审计第 195 轮)
// 「关闭编辑器组」的确认框开着时组里多了一个干净的 tab(外部打开 / 从别的组移入)→ 确认后只关发起时的那些,新来的留着、组不关
//(VSCode closeEditorsAndGroup 确认后按此刻组里的全部关;dock tab × 走的面板移除也是全部关)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const st = () => useEditorStore.getState();
let dispose: (() => void) | undefined;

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
afterEach(() => dispose?.());

describe('关闭编辑器组:确认框开着时组里新来的干净 tab', () => {
  it('确认「不保存」后组里的 tab 全部关闭、组随之关闭', async () => {
    // editor: A;editor:2: B(脏)
    st().openTab(createTab('/w/a.ts', 'a'));
    st().splitGroup('editor', 'editor:2', '/w/a.ts');
    st().openTab(createTab('/w/b.ts', 'b'));
    st().closeTab('/w/a.ts', 'editor:2');
    st().updateContent('/w/b.ts', 'b-mine');
    let asks = 0;
    const confirmCloseDocs = async (): Promise<boolean> => {
      asks += 1;
      if (asks > 5) throw new Error('confirmCloseDocs 被反复调用');
      await Promise.resolve();
      // 框开着时一个干净的文件在这个组里被打开
      if (asks === 1) {
        st().setActiveGroup('editor:2');
        st().openTab(createTab('/w/c.ts', 'c'));
      }
      return true;
    };
    dispose = registerEditorPanelActions({ confirmCloseDocs } as unknown as EditorPanelActions, 'editor:2');
    await closeEditorGroup('editor:2');
    expect(editorGroupsOf(st()).map((g) => [g.id, g.tabIds])).toEqual([['editor', ['/w/a.ts']]]);
  });
});
