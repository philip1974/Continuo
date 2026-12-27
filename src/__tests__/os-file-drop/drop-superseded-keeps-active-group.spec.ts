// @vitest-environment jsdom
// BDD: os-file-drop / 拖文件到编辑器组 g2,读盘期间用户在活动组里又打开了文件(更晚的用户选择):拖放读完后只后台加入 g2,
// 不应再把活动组 / 活动 tab 抢回 g2(openTabWith 对被超越的打开约定「仅后台加入,不抢激活 / 焦点」;VSCode 两次打开各自落组,
// 最终活动的是后一次打开所在的组)。此前 openDroppedFiles 打开后无条件 switchTab 到 g2 的第一个文件(边界审计第 230 轮)。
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

import { groupTabsOf, useEditorStore } from '@/stores/editor.store';
import { openDroppedFiles } from '@/shell/dock/explorer-editor-drop';
import { openFileByPath } from '@/panels/Editor/editor-file-actions';
import { editorFileDeps } from '@/panels/Editor/editor-file-deps';

const st = () => useEditorStore.getState();

beforeEach(() => {
  m.reads.length = 0;
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [
      { id: 'editor', tabIds: [], activeTabId: null },
      { id: 'g2', tabIds: [], activeTabId: null },
    ],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});

async function dropThenOpen(opened: string): Promise<void> {
  const dropped = openDroppedFiles(['/w/c.txt'], 'g2');
  await vi.waitFor(() => expect(m.reads).toHaveLength(1));
  const explorer = openFileByPath(opened, editorFileDeps, { preview: false });
  await vi.waitFor(() => expect(m.reads).toHaveLength(2));
  m.reads[1]!.release();
  await explorer;
  m.reads[0]!.release();
  await dropped;
}

describe('拖放读盘期间被更晚的打开超越:读完后不抢活动组', () => {
  it('同一文件被更晚的打开先建了标签:拖放后台加入 g2,活动的仍是后一次打开', async () => {
    await dropThenOpen('/w/c.txt');
    expect(groupTabsOf(st(), 'g2').map((t) => t.id)).toEqual(['/w/c.txt']);
    expect({ group: st().activeGroupId, tab: st().activeTabId }).toEqual({ group: 'editor', tab: '/w/c.txt' });
  });

  it('更晚打开的是另一个文件:拖放后台加入 g2,活动的仍是后一次打开的文件', async () => {
    await dropThenOpen('/w/d.txt');
    expect(groupTabsOf(st(), 'g2').map((t) => t.id)).toEqual(['/w/c.txt']);
    expect({ group: st().activeGroupId, tab: st().activeTabId }).toEqual({ group: 'editor', tab: '/w/d.txt' });
  });
});
