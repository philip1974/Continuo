// @vitest-environment jsdom
// BDD: editor-orphaned-tab / 文件夹改名 / 移动只移动磁盘上还在的子项(边界审计第 213 轮):
// 其下已标「(已删除)」的 tab(文件此前已被删除)随前缀改到新路径后,
// 新路径上同样没有这个文件,仍应标记已删除。renamePath 对改名涉及的每个 tab 都清除 orphaned(只对改名的那个
// 文件本身成立)→ 子文件夹先被外部删除、再在资源管理器里改名父文件夹,tab 指向一个不存在的文件却不再显示已删除,
// 之后的定期复查(只查 orphaned 的 tab)也不会再查它。
import { beforeEach, describe, expect, it } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';

const find = (id: string) => useEditorStore.getState().tabs.find((t) => t.id === id);

beforeEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
  useEditorStore.getState().openTab(createTab('/w/d/a.ts', 'a'));
  useEditorStore.getState().openTab(createTab('/w/d/s/e.ts', 'e'));
});

describe('文件夹改名:其下已删除的文件仍标记已删除', () => {
  it('子文件夹已被外部删除(tab 标记已删除)→ 改名父文件夹后,移到新路径的该 tab 仍是已删除', () => {
    useEditorStore.getState().markPathsDeleted(['/w/d/s']);
    expect(find('/w/d/s/e.ts')?.orphaned).toBe(true);

    useEditorStore.getState().renamePath('/w/d', '/w/renamed');

    expect(find('/w/renamed/a.ts')?.orphaned).toBeFalsy();
    expect(find('/w/renamed/s/e.ts')?.orphaned).toBe(true);
  });

  it('有未保存修改的已删除 tab 同样保留标记,内容不丢', () => {
    useEditorStore.getState().updateContent('/w/d/s/e.ts', 'mine');
    useEditorStore.getState().markPathsDeleted(['/w/d/s/e.ts']);

    useEditorStore.getState().renamePath('/w/d', '/w/renamed');

    expect(find('/w/renamed/s/e.ts')).toMatchObject({ content: 'mine', dirty: true, orphaned: true });
  });
});
