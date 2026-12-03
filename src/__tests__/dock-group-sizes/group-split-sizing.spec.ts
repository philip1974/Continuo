// @vitest-environment jsdom
// BDD:加组 / 删组不再把整排均分、激活被缩到最小的编辑器组时展开(对齐 VSCode workbench.editor.splitSizing 'auto' 与
// EditorPart.doRestoreGroup,见同目录 README 5–6):
//   - 加组:那一排原本等宽 → 等分;否则新组与参照组对半分参照组的尺寸,其它组(含终端等非编辑器组)不变;
//   - 删组:那一排原本等宽 → 等分;否则尺寸并给左邻(第一个给右邻),其它组不变;邻组是侧栏组时给另一侧;
//   - 移动组(源组只有一个面板)= 先删后加;整体换布局(fromJSON)不动;
//   - 激活的编辑器组宽或高处在最小值 → 展开(其它组缩到最小);非编辑器组不展开。
// 真实 dockview(jsdom 无布局引擎:dock.layout 给定网格尺寸,dockview 自行按 splitview 计算各组尺寸)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DockviewComponent, type DockviewApi } from 'dockview-react';
import { noteSplitReference, trackGroupSplitSizing } from '@/shell/dock/group-split-sizing';
import { toggleExpandGroup } from '@/shell/dock/group-sizes';

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function createDock(): { api: DockviewApi; dock: DockviewComponent } {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const dock = new DockviewComponent(container, {
    createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
  });
  return { api: dock.api, dock };
}

const flush = () => new Promise<void>((r) => setTimeout(r));
const widthOf = (api: DockviewApi, id: string) => api.getPanel(id)!.group.api.width;
const heightOf = (api: DockviewApi, id: string) => api.getPanel(id)!.group.api.height;
const groupOf = (api: DockviewApi, id: string) => api.getPanel(id)!.group;
const widths = (api: DockviewApi, ids: string[]) => ids.map((id) => widthOf(api, id));

/** 横排各列(id 依次向右),宽 total,再按 sizes 调宽。 */
async function columns(ids: string[], sizes: number[], component = 'editor') {
  const { api, dock } = createDock();
  api.addPanel({ id: ids[0]!, component, title: ids[0]! });
  for (let i = 1; i < ids.length; i += 1) {
    api.addPanel({ id: ids[i]!, component, title: ids[i]!, position: { referencePanel: ids[i - 1]!, direction: 'right' } });
  }
  dock.layout(
    sizes.reduce((a, b) => a + b, 0),
    600,
  );
  for (let i = 0; i < sizes.length - 1; i += 1) groupOf(api, ids[i]!).api.setSize({ width: sizes[i]! });
  const sub = trackGroupSplitSizing(api);
  await flush();
  return { api, dock, sub };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('加组(拆分)', () => {
  it('[238, 714] 在组 1 向右拆分 → [119, 119, 714](新组与源组对半分源组宽度,另一组不变)', async () => {
    const { api } = await columns(['editor', 'editor:2'], [238, 714]);
    expect(widths(api, ['editor', 'editor:2'])).toEqual([238, 714]);
    noteSplitReference(groupOf(api, 'editor').id);
    api.addPanel({ id: 'editor:3', component: 'editor', title: '3', position: { referencePanel: 'editor', direction: 'right' } });
    await flush();
    expect(widths(api, ['editor', 'editor:3', 'editor:2'])).toEqual([119, 119, 714]);
  });

  it('那一排原本等宽 → 等分', async () => {
    const { api } = await columns(['editor', 'editor:2'], [476, 476]);
    noteSplitReference(groupOf(api, 'editor').id);
    api.addPanel({ id: 'editor:3', component: 'editor', title: '3', position: { referencePanel: 'editor', direction: 'right' } });
    await flush();
    const w = widths(api, ['editor', 'editor:3', 'editor:2']);
    expect(Math.max(...w) - Math.min(...w)).toBeLessThanOrEqual(1);
  });

  it('参照组在中间、向左拆分:按记下的参照组对半分(不是左邻)', async () => {
    const { api } = await columns(['a', 'b', 'c'], [500, 300, 400]);
    noteSplitReference(groupOf(api, 'b').id);
    api.addPanel({ id: 'd', component: 'editor', title: 'd', position: { referencePanel: 'b', direction: 'left' } });
    await flush();
    expect(widths(api, ['a', 'd', 'b', 'c'])).toEqual([500, 150, 150, 400]);
  });

  it('没有记下参照组(其它入口)→ 新组左邻为参照;终端等非编辑器组的宽不变', async () => {
    const { api } = await columns(['term', 'editor'], [300, 900], 'terminal');
    api.addPanel({ id: 't2', component: 'terminal', title: 't2', position: { referencePanel: 'term', direction: 'right' } });
    await flush();
    expect(widths(api, ['term', 't2', 'editor'])).toEqual([150, 150, 900]);
  });

  it('侧栏组(搜索)带初始宽加入 → 保持初始宽(不按编辑器组规则等分)', async () => {
    const { api } = await columns(['editor'], [952]);
    api.addPanel({ id: 'search', component: 'search', title: 's', position: { referencePanel: 'editor', direction: 'left' }, initialWidth: 280 });
    await flush();
    expect(widths(api, ['search', 'editor'])).toEqual([280, 672]);
  });

  it('向下拆分(与该排垂直):各列宽不变,源组上下对半', async () => {
    const { api } = await columns(['editor', 'editor:2'], [300, 900]);
    noteSplitReference(groupOf(api, 'editor:2').id);
    api.addPanel({ id: 'editor:3', component: 'editor', title: '3', position: { referencePanel: 'editor:2', direction: 'below' } });
    await flush();
    expect(widths(api, ['editor', 'editor:2', 'editor:3'])).toEqual([300, 900, 900]);
    expect(Math.abs(heightOf(api, 'editor:2') - heightOf(api, 'editor:3'))).toBeLessThanOrEqual(1);
  });
});

describe('删组(关闭组 / 合并组)', () => {
  it('[467, 167, 318] 关组 3 → [467, 485](宽度并给相邻组,组 1 不变)', async () => {
    const { api } = await columns(['editor', 'editor:2', 'editor:3'], [467, 167, 318]);
    expect(widths(api, ['editor', 'editor:2', 'editor:3'])).toEqual([467, 167, 318]);
    api.getPanel('editor:3')!.api.close();
    await flush();
    expect(widths(api, ['editor', 'editor:2'])).toEqual([467, 485]);
  });

  it('关第一个组 → 宽度给右邻', async () => {
    const { api } = await columns(['a', 'b', 'c'], [200, 300, 700]);
    api.getPanel('a')!.api.close();
    await flush();
    expect(widths(api, ['b', 'c'])).toEqual([500, 700]);
  });

  it('那一排原本等宽 → 等分', async () => {
    const { api } = await columns(['a', 'b', 'c'], [400, 400, 400]);
    api.getPanel('b')!.api.close();
    await flush();
    expect(widths(api, ['a', 'c'])).toEqual([600, 600]);
  });

  it('左邻是侧栏组(搜索)→ 宽度给右邻,侧栏宽不变', async () => {
    const { api } = await columns(['search', 'x', 'y'], [250, 300, 650]);
    api.getPanel('x')!.api.close();
    await flush();
    expect(widths(api, ['search', 'y'])).toEqual([250, 950]);
  });

  it('移动组(拖到别处边缘,源组只有它)= 先删后加:[467, 167, 318] 把组 3 移到组 1 右侧 → [233.5…, 233.5…, 485]', async () => {
    const { api } = await columns(['a', 'b', 'c'], [467, 167, 318]);
    // dock 拖放:onWillDrop 记下目标组(参照)与被拖的组
    noteSplitReference(groupOf(api, 'a').id, groupOf(api, 'c').id);
    groupOf(api, 'c').api.moveTo({ group: groupOf(api, 'a'), position: 'right' });
    await flush();
    const [wa, wc, wb] = widths(api, ['a', 'c', 'b']);
    expect(wb).toBe(485);
    expect(Math.abs(wa! - wc!)).toBeLessThanOrEqual(1);
  });

  it('整体换布局(fromJSON)→ 不动', async () => {
    const { api } = await columns(['a', 'b'], [300, 900]);
    const json = api.toJSON();
    api.getPanel('b')!.group.api.setSize({ width: 800 });
    await flush();
    api.fromJSON(json);
    await flush();
    expect(widths(api, ['a', 'b'])).toEqual([300, 900]);
  });
});

describe('激活被缩到最小的编辑器组 → 展开', () => {
  it('[476, 476] 展开组 2(组 1 缩到最小)→ 激活组 1:组 1 展开、组 2 缩到最小', async () => {
    const { api } = await columns(['editor', 'editor:2'], [476, 476]);
    groupOf(api, 'editor:2').api.setActive();
    toggleExpandGroup(api, groupOf(api, 'editor:2'));
    await flush();
    expect(widthOf(api, 'editor')).toBe(groupOf(api, 'editor').minimumWidth);
    api.getPanel('editor')!.api.setActive();
    await flush();
    expect(widthOf(api, 'editor')).toBeGreaterThan(800);
    expect(widthOf(api, 'editor:2')).toBe(groupOf(api, 'editor:2').minimumWidth);
  });

  it('非编辑器组(终端)被激活 → 不展开', async () => {
    const { api } = await columns(['term', 'editor'], [476, 476]);
    groupOf(api, 'editor').api.setActive();
    toggleExpandGroup(api, groupOf(api, 'editor'));
    await flush();
    const before = widthOf(api, 'term');
    api.getPanel('term')!.api.setActive();
    await flush();
    expect(widthOf(api, 'term')).toBe(before);
  });

  it('不在最小尺寸 → 激活不改尺寸', async () => {
    const { api } = await columns(['editor', 'editor:2'], [300, 652]);
    groupOf(api, 'editor:2').api.setActive();
    await flush();
    api.getPanel('editor')!.api.setActive();
    await flush();
    expect(widths(api, ['editor', 'editor:2'])).toEqual([300, 652]);
  });
});
