// @vitest-environment jsdom
// BDD: os-file-drop / 没指定组的多文件打开(Finder 拖到编辑区以外 / 「打开文件…」多选):第 1 个读盘期间用户切到别的组的 tab(更晚的用户选择)→
// 这一批文件应一起落在打开开始时的活动组(VSCode 打开前就定下目标组),不该第 1 个落进用户刚切到的组、其余落回原组,被拆到两个组里。(边界审计第 232 轮)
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

import { createTab, useEditorStore } from '@/stores/editor.store';
import { openDroppedFiles } from '@/shell/dock/explorer-editor-drop';

const st = () => useEditorStore.getState();
const groupsOf = (path: string) => st().groups.filter((g) => g.tabIds.includes(path)).map((g) => g.id);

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

describe('没指定组的多文件打开被超越:整批落在同一个组', () => {
  it('第 1 个读盘期间用户切到 g2 的 y.txt → a.txt、b.txt 都在 editor 组,活动的仍是 g2 的 y.txt', async () => {
    const dropped = openDroppedFiles(['/w/a.txt', '/w/b.txt'], undefined);
    await vi.waitFor(() => expect(m.reads).toHaveLength(1));
    st().switchTab('/w/y.txt', { groupId: 'g2' });
    m.reads[0]!.release();
    await vi.waitFor(() => expect(m.reads).toHaveLength(2));
    m.reads[1]!.release();
    await dropped;
    expect({ a: groupsOf('/w/a.txt'), b: groupsOf('/w/b.txt') }).toEqual({ a: ['editor'], b: ['editor'] });
    expect({ group: st().activeGroupId, tab: st().activeTabId }).toEqual({ group: 'g2', tab: '/w/y.txt' });
  });
});
