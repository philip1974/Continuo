// @vitest-environment jsdom
// BDD: os-file-drop / 多文件拖到编辑器组 g2,第 1 个文件读盘期间用户在 g2 打开了另一个文件 u.txt(更晚的用户选择,读完成为 g2 的活动 tab):
// 拖放余下的文件只该在后台加入 g2,不该把 g2 的活动 tab 从 u.txt 换成拖放的文件(VSCode openEditors:除第一个外均 inactive)。(边界审计第 232 轮)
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
const readOf = async (path: string) => {
  await vi.waitFor(() => expect(m.reads.some((x) => x.path === path)).toBe(true));
  return m.reads.find((x) => x.path === path)!;
};

beforeEach(() => {
  m.reads.length = 0;
  const x = createTab('/w/x.txt', 'x');
  const y = createTab('/w/y.txt', 'y');
  useEditorStore.setState({
    tabs: [x, y],
    activeTabId: x.id,
    groups: [
      { id: 'editor', tabIds: [x.id], activeTabId: x.id },
      { id: 'g2', tabIds: [y.id], activeTabId: y.id },
    ],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});

describe('多文件拖放被超越后:余下文件后台加入,不换掉用户在目标组里刚打开的活动 tab', () => {
  it('用户在 g2 打开 u.txt 后,拖放的 b.txt 加入 g2 但 g2 活动的仍是 u.txt', async () => {
    const dropped = openDroppedFiles(['/w/a.txt', '/w/b.txt'], 'g2', undefined, { preserveFocus: true });
    const a = await readOf('/w/a.txt');
    const user = openFileByPath('/w/u.txt', editorFileDeps, { preview: false, groupId: 'g2' });
    (await readOf('/w/u.txt')).release();
    await user;
    expect({ group: st().activeGroupId, tab: st().activeTabId }).toEqual({ group: 'g2', tab: '/w/u.txt' });
    a.release();
    (await readOf('/w/b.txt')).release();
    await dropped;
    expect(groupTabsOf(st(), 'g2').map((t) => t.id)).toEqual(expect.arrayContaining(['/w/a.txt', '/w/b.txt', '/w/u.txt']));
    expect({ group: st().activeGroupId, tab: st().activeTabId }).toEqual({ group: 'g2', tab: '/w/u.txt' });
  });
});
