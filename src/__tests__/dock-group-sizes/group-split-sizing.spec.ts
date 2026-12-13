// @vitest-environment jsdom
// BDD:加组 / 删组不再把整排均分、激活被缩到最小的编辑器组时展开(对齐 VSCode workbench.editor.splitSizing 'auto' 与
// EditorPart.doRestoreGroup,见同目录 README 5–6):
//   - 加组:那一排原本等宽 → 等分;否则新组与参照组对半分参照组的尺寸,其它组(含终端等非编辑器组)不变;
//   - 删组:那一排原本等宽 → 等分;否则尺寸并给左邻(第一个给右邻),其它组不变;邻组是侧栏组时给另一侧;
//   - 移动组(源组只有一个面板)= 先删后加;整体换布局(fromJSON)不动;
//   - 激活的编辑器组宽或高处在最小值 → 展开(其它组缩到最小);非编辑器组不展开。
// 真实 dockview(jsdom 无布局引擎:dock.layout 给定网格尺寸,dockview 自行按 splitview 计算各组尺寸)。
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DockviewComponent, type DockviewApi } from 'dockview-react';
import { noteSplitReference, trackGroupSplitSizing } from '@/shell/dock/group-split-sizing';
import { toggleExpandGroup } from '@/shell/dock/group-sizes';
import { coApp } from '@/plugins/co-app';
import { createScopedApp } from '@/plugins/scoped-app';
import type { Disposable } from '@/plugins/types';

// 面板类型按内置插件注册:终端是视图;设置页 / 欢迎页 / 保存冲突对比声明 editorArea(VSCode 编辑器区的编辑器)
let registered: Disposable[] = [];
beforeAll(() => {
  const factory = () => null;
  const panels = createScopedApp(coApp, 'core.test-panels', null).panels;
  registered = [
    panels.register({ type: 'terminal', title: 'Terminal', factory }),
    ...['settings', 'welcome', 'conflict-diff'].map((type) =>
      panels.register({ type, title: type, factory, editorArea: true }),
    ),
  ];
});
afterAll(() => {
  for (const d of registered) d.dispose();
});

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

  it('编辑器与终端左右等宽 [476, 476] 拆分编辑器 → 只在编辑器组之间等分:[238, 238, 476](终端不变)', async () => {
    const { api } = await columns(['editor', 'term'], [476, 476]);
    noteSplitReference(groupOf(api, 'editor').id);
    api.addPanel({ id: 'editor:2', component: 'editor', title: '2', position: { referencePanel: 'editor', direction: 'right' } });
    await flush();
    expect(widths(api, ['editor', 'editor:2', 'term'])).toEqual([238, 238, 476]);
  });

  it('[编辑器 476 | 混放(editor:2 + 终端)476] 拆分编辑器 → [238, 238, 476]:混放组算其它类,不论其活动 tab 是哪个', async () => {
    for (const activeInMixed of ['editor:2', 'term']) {
      const { api, dock } = createDock();
      api.addPanel({ id: 'editor', component: 'editor', title: 'e' });
      api.addPanel({ id: 'editor:2', component: 'editor', title: '2', position: { referencePanel: 'editor', direction: 'right' } });
      api.addPanel({ id: 'term', component: 'terminal', title: 't', position: { referencePanel: 'editor:2', direction: 'within' } });
      api.getPanel(activeInMixed)!.api.setActive();
      dock.layout(952, 600);
      groupOf(api, 'editor').api.setSize({ width: 476 });
      trackGroupSplitSizing(api);
      await flush();
      noteSplitReference(groupOf(api, 'editor').id);
      api.addPanel({ id: 'editor:3', component: 'editor', title: '3', position: { referencePanel: 'editor', direction: 'right' } });
      await flush();
      expect(widths(api, ['editor', 'editor:3', 'term'])).toEqual([238, 238, 476]);
      document.body.innerHTML = '';
    }
  });

  it('[编辑器(含冲突比较 / 设置 / 欢迎页 tab)476 | editor:2 476] 在 editor:2 拆分 → 等分 [317, 318, 317]:编辑器区面板算编辑器类', async () => {
    for (const extra of ['conflict-diff', 'settings', 'welcome']) {
      const { api, dock } = createDock();
      api.addPanel({ id: 'editor', component: 'editor', title: 'e' });
      api.addPanel({ id: 'editor:2', component: 'editor', title: '2', position: { referencePanel: 'editor', direction: 'right' } });
      api.addPanel({ id: extra, component: extra, title: 'x', position: { referencePanel: 'editor', direction: 'within' } });
      api.getPanel('editor')!.api.setActive();
      dock.layout(952, 600);
      groupOf(api, 'editor').api.setSize({ width: 476 });
      trackGroupSplitSizing(api);
      await flush();
      noteSplitReference(groupOf(api, 'editor:2').id);
      api.addPanel({ id: 'editor:3', component: 'editor', title: '3', position: { referencePanel: 'editor:2', direction: 'right' } });
      await flush();
      expect(widths(api, ['editor', 'editor:2', 'editor:3'])).toEqual([317, 318, 317]);
      document.body.innerHTML = '';
    }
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

  it('两编辑器组等宽、旁边终端同宽 [400, 400, 400] 关组 1 → 只在编辑器组之间:[800, 400](终端不变)', async () => {
    const { api } = await columns(['editor', 'editor:2', 'term'], [400, 400, 400]);
    api.getPanel('editor')!.api.close();
    await flush();
    expect(widths(api, ['editor:2', 'term'])).toEqual([800, 400]);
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

  it('含设置 tab 的编辑器组缩到最小后激活 → 照常展开(设置页是编辑器区面板)', async () => {
    const { api } = await columns(['editor', 'editor:2'], [476, 476]);
    api.addPanel({ id: 'settings', component: 'settings', title: 's', position: { referencePanel: 'editor', direction: 'within' } });
    groupOf(api, 'editor:2').api.setActive();
    toggleExpandGroup(api, groupOf(api, 'editor:2'));
    await flush();
    expect(widthOf(api, 'editor')).toBe(groupOf(api, 'editor').minimumWidth);
    api.getPanel('settings')!.api.setActive();
    await flush();
    expect(widthOf(api, 'editor')).toBeGreaterThan(800);
    expect(widthOf(api, 'editor:2')).toBe(groupOf(api, 'editor:2').minimumWidth);
  });

  it('非编辑器组(终端)被激活 → 不展开', async () => {
    const { api } = await columns(['term', 'editor'], [476, 476]);
    groupOf(api, 'editor').api.setActive();
    groupOf(api, 'term').api.setSize({ width: groupOf(api, 'term').minimumWidth });
    await flush();
    const before = widthOf(api, 'term');
    expect(before).toBe(groupOf(api, 'term').minimumWidth);
    api.getPanel('term')!.api.setActive();
    await flush();
    expect(widthOf(api, 'term')).toBe(before);
  });

  it('A:单个编辑器组 + 下方终端,编辑器压到最小高后激活 → 不展开(编辑器组不足 2 个),终端高不变', async () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'e' });
    api.addPanel({ id: 'term', component: 'terminal', title: 't', position: { referencePanel: 'editor', direction: 'below' } });
    dock.layout(952, 740);
    groupOf(api, 'editor').api.setSize({ height: groupOf(api, 'editor').minimumHeight });
    trackGroupSplitSizing(api);
    await flush();
    const before = heightOf(api, 'term');
    expect(before).toBeGreaterThan(600);
    api.getPanel('editor')!.api.setActive();
    await flush();
    expect(heightOf(api, 'term')).toBe(before);
  });

  it('B:左右两编辑器组 + 下方终端,左组压到最小宽后激活 → 只在两编辑器组之间展开宽,终端高不变', async () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'e' });
    api.addPanel({ id: 'editor:2', component: 'editor', title: '2', position: { referencePanel: 'editor', direction: 'right' } });
    api.addPanel({ id: 'term', component: 'terminal', title: 't', position: { direction: 'below' } });
    dock.layout(952, 740);
    groupOf(api, 'term').api.setSize({ height: 370 });
    groupOf(api, 'editor').api.setSize({ width: groupOf(api, 'editor').minimumWidth });
    groupOf(api, 'editor:2').api.setActive();
    trackGroupSplitSizing(api);
    await flush();
    expect(heightOf(api, 'term')).toBe(370);
    api.getPanel('editor')!.api.setActive();
    await flush();
    expect(heightOf(api, 'term')).toBe(370);
    expect(widthOf(api, 'editor')).toBe(952 - groupOf(api, 'editor:2').minimumWidth);
    expect(widthOf(api, 'editor:2')).toBe(groupOf(api, 'editor:2').minimumWidth);
  });

  it('C:搜索侧栏 + 两编辑器组,激活最小的编辑器组 → 只在编辑器组之间展开,侧栏宽不变', async () => {
    for (const sizes of [
      [280, 572, 100],
      [280, 100, 572],
    ]) {
      const { api } = await columns(['search', 'editor', 'editor:2'], sizes);
      const min = sizes[1] === 100 ? 'editor' : 'editor:2';
      const other = min === 'editor' ? 'editor:2' : 'editor';
      api.getPanel(other)!.api.setActive();
      await flush();
      api.getPanel(min)!.api.setActive();
      await flush();
      expect(widthOf(api, 'search')).toBe(280);
      expect(widthOf(api, min)).toBe(572);
      expect(widthOf(api, other)).toBe(100);
    }
  });

  // 第 301 轮 A1:激活展开与双击 tab 展开、计数统一按「含编辑器的组」判定 —— 混放组也是编辑器组,一并缩到最小(不论其活动 tab)
  it('D:[编辑器(最小)| 混放(editor:2 + 终端)| 编辑器] 激活最小的编辑器组 → 混放组与纯编辑器组都缩到最小(不论其活动 tab)', async () => {
    for (const activeInMixed of ['editor:2', 'term']) {
      const { api, dock } = createDock();
      api.addPanel({ id: 'editor', component: 'editor', title: 'e' });
      api.addPanel({ id: 'editor:2', component: 'editor', title: '2', position: { referencePanel: 'editor', direction: 'right' } });
      api.addPanel({ id: 'term', component: 'terminal', title: 't', position: { referencePanel: 'editor:2', direction: 'within' } });
      api.addPanel({ id: 'editor:3', component: 'editor', title: '3', position: { referencePanel: 'editor:2', direction: 'right' } });
      api.getPanel(activeInMixed)!.api.setActive();
      dock.layout(952, 600);
      const min = groupOf(api, 'editor').minimumWidth;
      groupOf(api, 'editor').api.setSize({ width: min });
      groupOf(api, 'editor:2').api.setSize({ width: 476 });
      api.getPanel('editor:3')!.api.setActive();
      trackGroupSplitSizing(api);
      await flush();
      expect(widths(api, ['editor', 'term', 'editor:3'])).toEqual([min, 476, 952 - min - 476]);
      api.getPanel('editor')!.api.setActive();
      await flush();
      const minMixed = groupOf(api, 'term').minimumWidth;
      const min3 = groupOf(api, 'editor:3').minimumWidth;
      expect(widths(api, ['editor', 'term', 'editor:3'])).toEqual([952 - minMixed - min3, minMixed, min3]);
      document.body.innerHTML = '';
    }
  });

  // 第 307 轮 A1:此前展开 / 激活展开只压全是编辑器组的兄弟,左组旁的右列(编辑器 / 终端)混排 → 激活被缩小的左组不展开
  it('F:[编辑器 | 右列(编辑器 / 终端)] 双击右组展开后激活左组 → 左组展开、右列缩到最小,终端高不变', async () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'e' });
    api.addPanel({ id: 'editor:2', component: 'editor', title: '2', position: { referencePanel: 'editor', direction: 'right' } });
    api.addPanel({ id: 'term', component: 'terminal', title: 't', position: { referencePanel: 'editor:2', direction: 'below' } });
    dock.layout(952, 740);
    groupOf(api, 'editor').api.setSize({ width: 476 });
    groupOf(api, 'term').api.setSize({ height: 300 });
    api.getPanel('editor:2')!.api.setActive();
    trackGroupSplitSizing(api);
    await flush();
    toggleExpandGroup(api, groupOf(api, 'editor:2'));
    await flush();
    expect(widthOf(api, 'editor')).toBe(groupOf(api, 'editor').minimumWidth);
    api.getPanel('editor')!.api.setActive();
    await flush();
    const minRight = groupOf(api, 'editor:2').minimumWidth;
    expect(widths(api, ['editor', 'editor:2'])).toEqual([952 - minRight, minRight]);
    expect(heightOf(api, 'term')).toBe(300);
  });

  it('E:编辑器 + 下排「终端 | 第三方 / 未注册插件面板」压到最小高,激活插件面板 → 不展开(插件面板是视图,不是编辑器),编辑器高不变', async () => {
    const thirdParty = createScopedApp(coApp, 'thirdparty.viewer', null).panels.register({ type: 'thirdparty.viewer', title: 'v', factory: () => null });
    try {
      for (const plugin of ['thirdparty.viewer', 'not-registered.panel']) {
        const { api, dock } = createDock();
        api.addPanel({ id: 'editor', component: 'editor', title: 'e' });
        api.addPanel({ id: 'term', component: 'terminal', title: 't', position: { referencePanel: 'editor', direction: 'below' } });
        api.addPanel({ id: 'plugin', component: plugin, title: 'p', position: { referencePanel: 'term', direction: 'right' } });
        dock.layout(952, 740);
        groupOf(api, 'term').api.setSize({ height: 100 });
        api.getPanel('editor')!.api.setActive();
        trackGroupSplitSizing(api);
        await flush();
        expect([heightOf(api, 'editor'), heightOf(api, 'term')]).toEqual([640, 100]);
        api.getPanel('plugin')!.api.setActive();
        await flush();
        expect([heightOf(api, 'editor'), heightOf(api, 'term'), heightOf(api, 'plugin')]).toEqual([640, 100, 100]);
        document.body.innerHTML = '';
      }
    } finally {
      thirdParty.dispose();
    }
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
