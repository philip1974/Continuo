// @vitest-environment jsdom
// BDD: os-file-drop / 多文件拖到编辑器组 g2,第 1 个文件读盘期间用户回到活动组(切 tab / 打开文件 —— 更晚的用户选择):
// 第 1 个只后台加入 g2;后续文件不该再以「最新用户选择」打开、把活动组 / 活动 tab 抢到 g2(VSCode 两次操作各自落组,
// 最终活动的是用户后一次选择所在的组)。preserveFocus 拖放更不该让活动组停在 g2(边界审计第 231 轮)。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ reads: [] as { path: string; release: () => void }[] }));
vi.mock('@/panels/Editor/editor-file-deps', () => ({
  editorFileDeps: {
    fs: {
      readFile: (p: string) =>
        new Promise((r) => {
          m.reads.push({ path: p, release: () => r({ ok: true, data: p }) });
        }),
    },
  },
}));

import { createTab, groupTabsOf, useEditorStore } from '@/stores/editor.store';
import { openDroppedFiles } from '@/shell/dock/explorer-editor-drop';
import { openFileByPath } from '@/panels/Editor/editor-file-actions';
import { editorFileDeps } from '@/panels/Editor/editor-file-deps';

const st = () => useEditorStore.getState();
const x = createTab('/w/x.txt', 'x');

beforeEach(() => {
  m.reads.length = 0;
  useEditorStore.setState({
    tabs: [x],
    activeTabId: x.id,
    groups: [
      { id: 'editor', tabIds: [x.id], activeTabId: x.id },
      { id: 'g2', tabIds: [], activeTabId: null },
    ],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});

const active = () => ({ group: st().activeGroupId, tab: st().activeTabId });

describe('多文件拖放:第 1 个读盘期间被超越,后续文件也不抢活动组', () => {
  for (const preserveFocus of [true, false]) {
    it(`preserveFocus=${preserveFocus}:用户切回 editor 的 x → 两个文件后台加入 g2,活动的仍是 x`, async () => {
      const dropped = openDroppedFiles(['/w/a.txt', '/w/b.txt'], 'g2', undefined, { preserveFocus });
      await vi.waitFor(() => expect(m.reads).toHaveLength(1));
      st().switchTab(x.id, { groupId: 'editor' });
      m.reads[0]!.release();
      await vi.waitFor(() => expect(m.reads).toHaveLength(2));
      m.reads[1]!.release();
      await dropped;
      expect(groupTabsOf(st(), 'g2').map((t) => t.id)).toEqual(['/w/a.txt', '/w/b.txt']);
      expect(active()).toEqual({ group: 'editor', tab: x.id });
    });
  }

  it('用户在 editor 打开另一个文件(读盘中):后续拖放文件不把它挤成后台,活动的是用户打开的文件', async () => {
    const dropped = openDroppedFiles(['/w/a.txt', '/w/b.txt'], 'g2');
    await vi.waitFor(() => expect(m.reads).toHaveLength(1));
    const user = openFileByPath('/w/u.txt', editorFileDeps, { preview: false, groupId: 'editor' });
    await vi.waitFor(() => expect(m.reads).toHaveLength(2));
    m.reads[0]!.release();
    await vi.waitFor(() => expect(m.reads).toHaveLength(3));
    m.reads[1]!.release();
    await user;
    m.reads[2]!.release();
    await dropped;
    expect(groupTabsOf(st(), 'g2').map((t) => t.id)).toEqual(['/w/a.txt', '/w/b.txt']);
    expect(active()).toEqual({ group: 'editor', tab: '/w/u.txt' });
  });
});
