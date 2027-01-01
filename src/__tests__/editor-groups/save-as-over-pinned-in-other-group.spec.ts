// @vitest-environment jsdom
// BDD: 编辑器组 / 另存为覆盖一个只开在别的组里的文件(源文件只在发起组):别的组里那个文件的 tab 原地留下、显示新内容,它在该组的
// 固定(sticky)状态与 svg「按源文本显示」状态也应保留 —— 那个编辑器没被替换(VSCode doSaveAsTextFile 目标 model 已加载 →
// updateModel 只改内容,replaceEditors 只作用于发起组)。改名(renamePath)经 movedTabIdMap 已按组区分,这里不应只因 id 被「顶掉」
// 就清掉别的组的记录(边界审计第 245 轮)。(边界审计第 245 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { createTab, editorGroupsOf, groupStickyTabsOf, isSvgShownAsText, useEditorStore } from '@/stores/editor.store';

const A = '/w/a.txt';
const B = '/w/b.txt';
const X = '/w/x.txt';
const SA = '/w/a.svg';
const SB = '/w/b.svg';
const st = () => useEditorStore.getState();

afterEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    tabMru: new Map(),
    previewTabs: new Map(),
    stickyTabs: new Map(),
    svgTextTabs: new Map(),
    groupMru: ['editor'],
  });
});

describe('另存为覆盖别的组里开着的文件', () => {
  it('目标文件在别的组里是固定的 → 另存为后仍固定', () => {
    st().openTab(createTab(A, 'A'));
    expect(st().splitGroup('editor', 'editor:2', null)).toBe(true);
    st().openTab(createTab(B, 'B'), { groupId: 'editor:2' });
    st().openTab(createTab(X, 'X'), { groupId: 'editor:2' });
    st().pinEditor(B, 'editor:2');
    expect(groupStickyTabsOf(st(), 'editor:2')).toEqual([B]);

    // 源 a.txt 只开在 editor 组:整体换(save-as 传 groupId,但 a 不在别的组 → 非「只换发起组」分支)
    st().retargetTab(A, B, { groupId: 'editor' });

    const g2 = editorGroupsOf(st()).find((g) => g.id === 'editor:2')!;
    expect(g2.tabIds).toEqual([B, X]);
    expect(st().tabs.find((t) => t.id === B)?.content).toBe('A');
    expect(groupStickyTabsOf(st(), 'editor:2')).toEqual([B]);
  });

  it('目标 svg 在别的组里按源文本显示 → 另存为后仍按源文本显示', () => {
    st().openTab(createTab(SA, '<svg/>'));
    expect(st().splitGroup('editor', 'editor:2', null)).toBe(true);
    st().openTab(createTab(SB, '<svg></svg>'), { groupId: 'editor:2' });
    st().setSvgAsText(SB, true, 'editor:2');
    expect(isSvgShownAsText(st(), 'editor:2', SB)).toBe(true);

    st().retargetTab(SA, SB, { groupId: 'editor' });

    expect(editorGroupsOf(st()).find((g) => g.id === 'editor:2')!.tabIds).toEqual([SB]);
    expect(isSvgShownAsText(st(), 'editor:2', SB)).toBe(true);
  });
});
