// @vitest-environment jsdom
// BDD: os-file-drop / 拖文件到编辑器组 g2,读盘期间用户在资源管理器里打开同一文件(活动组 editor),资源管理器那次先读完:
// 拖放读完后该文件也应在 g2 里打开(同拖入别的文件被更晚的用户选择超越时那样后台加入;VSCode 两次打开各自落在自己的组)。
// 此前读后复检发现已有标签、又不是最新的用户选择 → 什么都不做,拖到 g2 的文件没有打开(边界审计第 226 轮)。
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

describe('拖入的文件读盘期间被另一次打开先建了标签', () => {
  it('拖放读完后文件仍在拖放目标组里打开', async () => {
    const dropped = openDroppedFiles(['/w/c.txt'], 'g2');
    await vi.waitFor(() => expect(m.reads).toHaveLength(1));
    const explorer = openFileByPath('/w/c.txt', editorFileDeps, { preview: false });
    await vi.waitFor(() => expect(m.reads).toHaveLength(2));
    m.reads[1]!.release();
    await explorer;
    expect(groupTabsOf(st(), 'editor').map((t) => t.id)).toEqual(['/w/c.txt']);
    m.reads[0]!.release();
    await dropped;
    expect(groupTabsOf(st(), 'g2').map((t) => t.id)).toEqual(['/w/c.txt']);
    expect(groupTabsOf(st(), 'editor').map((t) => t.id)).toEqual(['/w/c.txt']);
  });

  it('对照:读盘期间被更晚的打开超越、文件没开着 → 照样后台加入目标组', async () => {
    const dropped = openDroppedFiles(['/w/c.txt'], 'g2');
    await vi.waitFor(() => expect(m.reads).toHaveLength(1));
    const explorer = openFileByPath('/w/d.txt', editorFileDeps, { preview: false });
    await vi.waitFor(() => expect(m.reads).toHaveLength(2));
    m.reads[1]!.release();
    await explorer;
    m.reads[0]!.release();
    await dropped;
    expect(groupTabsOf(st(), 'g2').map((t) => t.id)).toEqual(['/w/c.txt']);
  });
});
