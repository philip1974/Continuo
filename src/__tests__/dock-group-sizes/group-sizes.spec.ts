// @vitest-environment jsdom
// BDD:只用鼠标调整 dock 组大小(对齐 VSCode 编辑器组,见同目录 README):
//   1. 双击两组之间的分隔条 → 该分隔条所在那一排等分;
//   2. 双击 tab 切换组大小(doubleClickTabToToggleEditorGroupSizes 默认 expand):未展开 → 展开(其它组缩到最小),已展开 → 全部等分;
//   3. 最大化组 / 取消最大化组(dockview 原生最大化);只有一个组时不可用;
//   4. 改动经 onDidLayoutChange 通知(布局持久化)。
// 真实 dockview(jsdom 无布局引擎:dock.layout 给定网格尺寸,dockview 自行按 splitview 计算各组尺寸)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DockviewComponent, type DockviewApi } from 'dockview-react';
import {
  canMaximizeGroup,
  distributeSashSizes,
  GROUP_MIN_HEIGHT,
  isGroupExpanded,
  trackGroupMinimumHeight,
  toggleExpandGroup,
  toggleMaximizeGroup,
  trackSashReset,
} from '@/shell/dock/group-sizes';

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

/** 三列:a | b | c,宽 1200;再把 a 拖宽、c 拖窄成不等宽。 */
function threeColumns() {
  const { api, dock } = createDock();
  api.addPanel({ id: 'a', component: 'x', title: 'A' });
  api.addPanel({ id: 'b', component: 'x', title: 'B', position: { referencePanel: 'a', direction: 'right' } });
  api.addPanel({ id: 'c', component: 'x', title: 'C', position: { referencePanel: 'b', direction: 'right' } });
  dock.layout(1200, 600);
  api.getPanel('a')!.group.api.setSize({ width: 700 });
  return { api, dock };
}

const widthOf = (api: DockviewApi, id: string) => api.getPanel(id)!.group.api.width;
const heightOf = (api: DockviewApi, id: string) => api.getPanel(id)!.group.api.height;
const groupOf = (api: DockviewApi, id: string) => api.getPanel(id)!.group;

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('双击分隔条 → 该排等分', () => {
  it('三列不等宽,双击任一分隔条 → 三列等宽,并通知布局变化', () => {
    const { api } = threeColumns();
    expect(widthOf(api, 'a')).toBeGreaterThan(widthOf(api, 'c') + 100);
    const onLayout = vi.fn();
    api.onDidLayoutChange(onLayout);
    const sashes = document.querySelectorAll('.dv-sash');
    expect(sashes.length).toBeGreaterThan(0);
    expect(distributeSashSizes(api, sashes[0])).toBe(true);
    expect(Math.abs(widthOf(api, 'a') - widthOf(api, 'b'))).toBeLessThanOrEqual(1);
    expect(Math.abs(widthOf(api, 'b') - widthOf(api, 'c'))).toBeLessThanOrEqual(1);
    return new Promise<void>((r) => setTimeout(r)).then(() => expect(onLayout).toHaveBeenCalled());
  });

  it('只等分双击的那一排:右列上下拆分后,双击上下之间的分隔条只等分上下,左右宽度不变', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'a', component: 'x', title: 'A' });
    api.addPanel({ id: 'b', component: 'x', title: 'B', position: { referencePanel: 'a', direction: 'right' } });
    api.addPanel({ id: 'd', component: 'x', title: 'D', position: { referencePanel: 'b', direction: 'below' } });
    dock.layout(1200, 600);
    groupOf(api, 'a').api.setSize({ width: 800 });
    groupOf(api, 'b').api.setSize({ height: 450 });
    const widthA = widthOf(api, 'a');
    // 右列内部(上下)的分隔条:在 b 所在 dv-branch-node 里
    const verticalSash = groupOf(api, 'b').element.closest('.dv-branch-node')!.querySelector('.dv-sash')!;
    expect(distributeSashSizes(api, verticalSash)).toBe(true);
    expect(Math.abs(heightOf(api, 'b') - heightOf(api, 'd'))).toBeLessThanOrEqual(1);
    expect(widthOf(api, 'a')).toBe(widthA);
  });

  it('不是网格分隔条的元素 → 不动(false)', () => {
    const { api } = threeColumns();
    const before = widthOf(api, 'a');
    expect(distributeSashSizes(api, document.createElement('div'))).toBe(false);
    expect(widthOf(api, 'a')).toBe(before);
  });

  it('trackSashReset:真实 dblclick 落在分隔条上 → 等分;落在别处不动;dispose 后不再处理', () => {
    const { api } = threeColumns();
    const sub = trackSashReset(api);
    const before = widthOf(api, 'a');
    groupOf(api, 'a').element.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(widthOf(api, 'a')).toBe(before);
    document.querySelector('.dv-sash')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(Math.abs(widthOf(api, 'a') - widthOf(api, 'c'))).toBeLessThanOrEqual(1);
    sub.dispose();
    groupOf(api, 'a').api.setSize({ width: 700 });
    const skewed = widthOf(api, 'a');
    document.querySelector('.dv-sash')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(widthOf(api, 'a')).toBe(skewed);
  });
});

describe('双击 tab → 切换组大小(展开 / 等分)', () => {
  it('未展开 → 展开:其它组缩到最小;再次 → 全部等分', () => {
    const { api } = threeColumns();
    const b = groupOf(api, 'b');
    expect(isGroupExpanded(api, b)).toBe(false);
    expect(toggleExpandGroup(api, b)).toBe(true);
    expect(isGroupExpanded(api, b)).toBe(true);
    expect(widthOf(api, 'a')).toBe(groupOf(api, 'a').minimumWidth);
    expect(widthOf(api, 'c')).toBe(groupOf(api, 'c').minimumWidth);
    expect(widthOf(api, 'b')).toBeGreaterThan(900);

    expect(toggleExpandGroup(api, b)).toBe(true);
    expect(isGroupExpanded(api, b)).toBe(false);
    expect(Math.abs(widthOf(api, 'a') - widthOf(api, 'b'))).toBeLessThanOrEqual(1);
    expect(Math.abs(widthOf(api, 'b') - widthOf(api, 'c'))).toBeLessThanOrEqual(1);
  });

  it('嵌套:展开右列下方的组 → 左列宽度缩到最小、同列上方的组高度缩到最小', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'a', component: 'x', title: 'A' });
    api.addPanel({ id: 'b', component: 'x', title: 'B', position: { referencePanel: 'a', direction: 'right' } });
    api.addPanel({ id: 'd', component: 'x', title: 'D', position: { referencePanel: 'b', direction: 'below' } });
    dock.layout(1200, 600);
    expect(toggleExpandGroup(api, groupOf(api, 'd'))).toBe(true);
    expect(widthOf(api, 'a')).toBe(groupOf(api, 'a').minimumWidth);
    expect(heightOf(api, 'b')).toBe(groupOf(api, 'b').minimumHeight);
  });

  it('只有一个组 → 不动(false)', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'a', component: 'x', title: 'A' });
    api.addPanel({ id: 'a2', component: 'x', title: 'A2' });
    dock.layout(1200, 600);
    expect(toggleExpandGroup(api, groupOf(api, 'a'))).toBe(false);
  });
});

describe('最大化组 / 取消最大化组', () => {
  it('多个组时可用:最大化 → isMaximized;再次 → 取消', () => {
    const { api } = threeColumns();
    const b = groupOf(api, 'b');
    expect(canMaximizeGroup(api, b)).toBe(true);
    toggleMaximizeGroup(api, b);
    expect(b.api.isMaximized()).toBe(true);
    toggleMaximizeGroup(api, b);
    expect(b.api.isMaximized()).toBe(false);
    expect(api.hasMaximizedGroup()).toBe(false);
  });

  it('只有一个组 → 不可用,也不最大化', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'a', component: 'x', title: 'A' });
    dock.layout(1200, 600);
    const a = groupOf(api, 'a');
    expect(canMaximizeGroup(api, a)).toBe(false);
    toggleMaximizeGroup(api, a);
    expect(a.api.isMaximized()).toBe(false);
  });

  it('浮动组不可最大化', () => {
    const { api } = threeColumns();
    api.addPanel({ id: 'f', component: 'x', title: 'F', floating: true });
    expect(canMaximizeGroup(api, groupOf(api, 'f'))).toBe(false);
  });
});

// 第 300 轮 B1:VSCode 双击 tab(toggleExpandGroup)/ 最大化组(toggleMaximizeEditorGroup)只在编辑器网格里操作,终端面板 /
// 侧栏不在其中;arrangeGroups 编辑器组数 < 2 不动,最大化前置条件「多个编辑器组或已最大化」。此前按网格里所有 dock 组计数:
// 单编辑器组 + 终端 370/370 双击 → 670/70;两组 + 侧栏再双击 → 侧栏也被等分。
describe('编辑器组的展开 / 等分 / 最大化只在编辑器组之间(终端、侧栏不动)', () => {
  /** 编辑器组(上)+ 终端组(下),952×740,编辑器高 370。 */
  function editorOverTerminal() {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E' });
    api.addPanel({ id: 'term', component: 'terminal', title: 'T', position: { referencePanel: 'editor', direction: 'below' } });
    dock.layout(952, 740);
    groupOf(api, 'editor').api.setSize({ height: 370 });
    return api;
  }

  /** 搜索侧栏(左,宽 280)+ 编辑器组(editor 起,依次向右),952×740。 */
  function searchAndEditors(ids: string[]) {
    const { api, dock } = createDock();
    api.addPanel({ id: ids[0]!, component: 'editor', title: ids[0]! });
    for (let i = 1; i < ids.length; i += 1) {
      api.addPanel({ id: ids[i]!, component: 'editor', title: ids[i]!, position: { referencePanel: ids[i - 1]!, direction: 'right' } });
    }
    api.addPanel({ id: 'search', component: 'search', title: 'S', position: { direction: 'left' } });
    dock.layout(952, 740);
    groupOf(api, 'search').api.setSize({ width: 280 });
    return api;
  }

  it('单编辑器组 + 下方终端:双击常驻 tab 不动(false),终端高不变;「最大化组」不可用也不执行', () => {
    const api = editorOverTerminal();
    expect([heightOf(api, 'editor'), heightOf(api, 'term')]).toEqual([370, 370]);
    expect(toggleExpandGroup(api, groupOf(api, 'editor'))).toBe(false);
    expect([heightOf(api, 'editor'), heightOf(api, 'term')]).toEqual([370, 370]);
    expect(canMaximizeGroup(api, groupOf(api, 'editor'))).toBe(false);
    toggleMaximizeGroup(api, groupOf(api, 'editor'));
    expect(api.hasMaximizedGroup()).toBe(false);
  });

  it('另一编辑器组里混放了终端 tab:仍按 2 个编辑器组计数,「最大化组」可用', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E' });
    api.addPanel({ id: 'editor:2', component: 'editor', title: 'E2', position: { referencePanel: 'editor', direction: 'right' } });
    api.addPanel({ id: 'term', component: 'terminal', title: 'T', position: { referencePanel: 'editor:2', direction: 'within' } });
    dock.layout(952, 740);
    expect(canMaximizeGroup(api, groupOf(api, 'editor'))).toBe(true);
    toggleMaximizeGroup(api, groupOf(api, 'editor'));
    expect(groupOf(api, 'editor').api.isMaximized()).toBe(true);
  });

  // 第 301 轮 A1:计数按含编辑器的组、展开 / 等分却只认纯编辑器组 → 混放组被跳过,双击什么也不做(宽 [300, 652] 不变)
  it('另一编辑器组里混放了终端 tab:双击纯编辑器组 tab → 展开(混放组缩到最小);再次 → 两组等分', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E' });
    api.addPanel({ id: 'editor:2', component: 'editor', title: 'E2', position: { referencePanel: 'editor', direction: 'right' } });
    api.addPanel({ id: 'term', component: 'terminal', title: 'T', position: { referencePanel: 'editor:2', direction: 'within' } });
    dock.layout(952, 740);
    groupOf(api, 'editor').api.setSize({ width: 300 });
    expect([widthOf(api, 'editor'), widthOf(api, 'editor:2')]).toEqual([300, 652]);
    expect(isGroupExpanded(api, groupOf(api, 'editor'))).toBe(false);
    expect(toggleExpandGroup(api, groupOf(api, 'editor'))).toBe(true);
    expect(widthOf(api, 'editor:2')).toBe(groupOf(api, 'editor:2').minimumWidth);
    expect(isGroupExpanded(api, groupOf(api, 'editor'))).toBe(true);
    expect(toggleExpandGroup(api, groupOf(api, 'editor'))).toBe(true);
    expect([widthOf(api, 'editor'), widthOf(api, 'editor:2')]).toEqual([476, 476]);
  });

  // 第 307 轮 A1:[编辑器 | 右列(编辑器 / 终端)] 双击右组 tab → [100, 852],此后再双击任一组都停在 [100, 852]:等分只调全是
  // 编辑器组的子节点(右列混排 → 根排只 1 个不等分)、isGroupExpanded 跳过混排兄弟(左组永远「已展开」)、展开不压混排兄弟。
  // VSCode 编辑器网格 [A | C](终端在面板区):双击 C 展开、再双击等分;双击 A 展开 A。
  it('[编辑器 | 右列(编辑器 / 终端)]:双击右编辑器组 → 展开,再双击 → 等分;双击左组 → 展开左组;终端高始终不变', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E' });
    api.addPanel({ id: 'editor:2', component: 'editor', title: 'E2', position: { referencePanel: 'editor', direction: 'right' } });
    api.addPanel({ id: 'term', component: 'terminal', title: 'T', position: { referencePanel: 'editor:2', direction: 'below' } });
    dock.layout(952, 740);
    groupOf(api, 'editor').api.setSize({ width: 476 });
    groupOf(api, 'term').api.setSize({ height: 300 });
    const minLeft = groupOf(api, 'editor').minimumWidth;
    expect([widthOf(api, 'editor'), widthOf(api, 'editor:2'), heightOf(api, 'term')]).toEqual([476, 476, 300]);

    expect(toggleExpandGroup(api, groupOf(api, 'editor:2'))).toBe(true);
    expect([widthOf(api, 'editor'), widthOf(api, 'editor:2')]).toEqual([minLeft, 952 - minLeft]);
    expect(isGroupExpanded(api, groupOf(api, 'editor:2'))).toBe(true);
    expect(isGroupExpanded(api, groupOf(api, 'editor'))).toBe(false);

    expect(toggleExpandGroup(api, groupOf(api, 'editor:2'))).toBe(true);
    expect([widthOf(api, 'editor'), widthOf(api, 'editor:2')]).toEqual([476, 476]);

    expect(toggleExpandGroup(api, groupOf(api, 'editor'))).toBe(true);
    const minRight = groupOf(api, 'editor:2').minimumWidth;
    expect([widthOf(api, 'editor'), widthOf(api, 'editor:2')]).toEqual([952 - minRight, minRight]);
    expect(toggleExpandGroup(api, groupOf(api, 'editor'))).toBe(true);
    expect([widthOf(api, 'editor'), widthOf(api, 'editor:2')]).toEqual([476, 476]);
    expect(heightOf(api, 'term')).toBe(300);
  });

  it('搜索侧栏 + 单编辑器组:双击常驻 tab 不动,侧栏宽不变', () => {
    const api = searchAndEditors(['editor']);
    expect(toggleExpandGroup(api, groupOf(api, 'editor'))).toBe(false);
    expect(widthOf(api, 'search')).toBe(280);
  });

  it('搜索侧栏 + 两编辑器组:展开只压另一编辑器组;再次只等分编辑器组 —— 侧栏宽始终 280', () => {
    const api = searchAndEditors(['editor', 'editor:2']);
    groupOf(api, 'editor').api.setSize({ width: 200 });
    expect(toggleExpandGroup(api, groupOf(api, 'editor'))).toBe(true);
    expect(widthOf(api, 'search')).toBe(280);
    expect(widthOf(api, 'editor:2')).toBe(groupOf(api, 'editor:2').minimumWidth);
    expect(widthOf(api, 'editor')).toBe(672 - groupOf(api, 'editor:2').minimumWidth);
    expect(isGroupExpanded(api, groupOf(api, 'editor'))).toBe(true);

    expect(toggleExpandGroup(api, groupOf(api, 'editor'))).toBe(true);
    expect([widthOf(api, 'search'), widthOf(api, 'editor'), widthOf(api, 'editor:2')]).toEqual([280, 336, 336]);
  });

  it('两编辑器组(上)+ 整行宽的终端(下):展开 / 等分只改两编辑器组的宽,终端高不变;「最大化组」可用', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E' });
    api.addPanel({ id: 'editor:2', component: 'editor', title: 'E2', position: { referencePanel: 'editor', direction: 'right' } });
    api.addPanel({ id: 'term', component: 'terminal', title: 'T', position: { direction: 'below' } });
    dock.layout(952, 740);
    groupOf(api, 'term').api.setSize({ height: 240 });
    expect(canMaximizeGroup(api, groupOf(api, 'editor'))).toBe(true);

    expect(toggleExpandGroup(api, groupOf(api, 'editor'))).toBe(true);
    expect(heightOf(api, 'term')).toBe(240);
    expect(widthOf(api, 'editor:2')).toBe(groupOf(api, 'editor:2').minimumWidth);

    expect(toggleExpandGroup(api, groupOf(api, 'editor'))).toBe(true);
    expect(heightOf(api, 'term')).toBe(240);
    expect([widthOf(api, 'editor'), widthOf(api, 'editor:2')]).toEqual([476, 476]);
  });
});

// 第 300 轮 B2:VSCode Grid.onDidSashReset —— 分隔条左(上)侧视图有首选尺寸 → 恢复它;否则右(下)侧;都没有 → 等分那一排。
// 侧栏首选宽(sidebarPart preferredWidth;这里取侧栏默认宽 280)、面板首选高 = 容器高 40%(panelPart preferredHeight)、
// 面板首选宽 300;编辑器组没有首选尺寸。此前一律等分:侧栏 280 + 编辑器 672 双击 → 476 / 476。
describe('双击分隔条:侧栏 / 面板恢复首选尺寸,编辑器组之间等分', () => {
  const sashOf = (api: DockviewApi, id: string) =>
    groupOf(api, id).element.closest('.dv-split-view-container')!.querySelector(':scope > .dv-sash-container > .dv-sash')!;

  it('搜索侧栏(拖宽到 400)+ 编辑器:双击两者之间的分隔条 → 侧栏回到 280,不等分', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E' });
    api.addPanel({ id: 'search', component: 'search', title: 'S', position: { direction: 'left' } });
    dock.layout(952, 740);
    groupOf(api, 'search').api.setSize({ width: 400 });
    expect(distributeSashSizes(api, sashOf(api, 'search'))).toBe(true);
    expect([widthOf(api, 'search'), widthOf(api, 'editor')]).toEqual([280, 672]);
  });

  it('编辑器(上)+ 终端(下):双击 → 终端高 = 容器高 40%', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E' });
    api.addPanel({ id: 'term', component: 'terminal', title: 'T', position: { referencePanel: 'editor', direction: 'below' } });
    dock.layout(952, 740);
    groupOf(api, 'editor').api.setSize({ height: 370 });
    expect(distributeSashSizes(api, sashOf(api, 'editor'))).toBe(true);
    expect([heightOf(api, 'editor'), heightOf(api, 'term')]).toEqual([740 - 296, 296]);
  });

  it('编辑器 | 终端 横排:双击 → 终端宽 300', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E' });
    api.addPanel({ id: 'term', component: 'terminal', title: 'T', position: { referencePanel: 'editor', direction: 'right' } });
    dock.layout(952, 740);
    expect(distributeSashSizes(api, sashOf(api, 'editor'))).toBe(true);
    expect([widthOf(api, 'editor'), widthOf(api, 'term')]).toEqual([652, 300]);
  });

  // 第 301 轮 A1:VSCode 编辑器部件 LayoutPriority.High 吸收差值,侧栏 / 面板不连带改变。此前 dockview resizeView 把差值给了
  // 该排最后一个组:[400 | 500 | 300] → [280, 500, 420];[400 | 500 | 300] → [400, 300, 500]。
  it('搜索侧栏 | 编辑器 | 终端 横排:双击侧栏 / 编辑器分隔条 → 侧栏 280、编辑器吸收差值,终端宽不变', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E' });
    api.addPanel({ id: 'term', component: 'terminal', title: 'T', position: { referencePanel: 'editor', direction: 'right' } });
    api.addPanel({ id: 'search', component: 'search', title: 'S', position: { direction: 'left' } });
    dock.layout(1200, 740);
    groupOf(api, 'search').api.setSize({ width: 400 });
    groupOf(api, 'editor').api.setSize({ width: 500 });
    expect([widthOf(api, 'search'), widthOf(api, 'editor'), widthOf(api, 'term')]).toEqual([400, 500, 300]);
    expect(distributeSashSizes(api, sashOf(api, 'search'))).toBe(true);
    expect([widthOf(api, 'search'), widthOf(api, 'editor'), widthOf(api, 'term')]).toEqual([280, 620, 300]);
  });

  it('编辑器 | 终端 | 搜索侧栏(右)横排:双击编辑器 / 终端分隔条 → 终端 300、编辑器吸收差值,侧栏宽不变', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E' });
    api.addPanel({ id: 'term', component: 'terminal', title: 'T', position: { referencePanel: 'editor', direction: 'right' } });
    api.addPanel({ id: 'search', component: 'search', title: 'S', position: { direction: 'right' } });
    dock.layout(1200, 740);
    groupOf(api, 'editor').api.setSize({ width: 400 });
    groupOf(api, 'term').api.setSize({ width: 500 });
    expect([widthOf(api, 'editor'), widthOf(api, 'term'), widthOf(api, 'search')]).toEqual([400, 500, 300]);
    expect(distributeSashSizes(api, sashOf(api, 'editor'))).toBe(true);
    expect([widthOf(api, 'editor'), widthOf(api, 'term'), widthOf(api, 'search')]).toEqual([600, 300, 300]);
  });

  it('搜索侧栏 + 两编辑器组:双击两编辑器组之间的分隔条 → 只等分编辑器组,侧栏宽不变', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E' });
    api.addPanel({ id: 'editor:2', component: 'editor', title: 'E2', position: { referencePanel: 'editor', direction: 'right' } });
    api.addPanel({ id: 'search', component: 'search', title: 'S', position: { direction: 'left' } });
    dock.layout(952, 740);
    groupOf(api, 'search').api.setSize({ width: 280 });
    groupOf(api, 'editor').api.setSize({ width: 200 });
    const sashes = [...groupOf(api, 'search').element.closest('.dv-split-view-container')!.querySelectorAll(':scope > .dv-sash-container > .dv-sash')];
    expect(sashes).toHaveLength(2);
    expect(distributeSashSizes(api, sashes[1])).toBe(true);
    expect([widthOf(api, 'search'), widthOf(api, 'editor'), widthOf(api, 'editor:2')]).toEqual([280, 336, 336]);
  });
});

// 第 170 轮 B5:dockview 组默认最小高 100,最小窗口(dock 区约 210 高)纵向三组时 3×100 > 210,第三组几乎看不见。
// VSCode 编辑器组最小高 DEFAULT_EDITOR_MIN_DIMENSIONS.height = 70(组头 35 + 一行内容);Continuo 组头 36,70 仍留一行。
describe('组最小高 70(VSCode DEFAULT_EDITOR_MIN_DIMENSIONS)', () => {
  it('已有组与之后新建的组最小高都是 70;210 高纵向三组都放得下', () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'a', component: 'x', title: 'A' });
    const tracker = trackGroupMinimumHeight(api);
    api.addPanel({ id: 'b', component: 'x', title: 'B', position: { referencePanel: 'a', direction: 'below' } });
    api.addPanel({ id: 'c', component: 'x', title: 'C', position: { referencePanel: 'b', direction: 'below' } });
    dock.layout(800, 210);
    const heights = ['a', 'b', 'c'].map((id) => groupOf(api, id).api.height);
    for (const id of ['a', 'b', 'c']) expect(groupOf(api, id).minimumHeight, id).toBe(GROUP_MIN_HEIGHT);
    expect(GROUP_MIN_HEIGHT).toBe(70);
    for (const h of heights) expect(h).toBeGreaterThanOrEqual(70);
    expect(heights.reduce((s, h) => s + h, 0)).toBe(210);
    tracker.dispose();
  });

  it('从布局恢复(fromJSON)的组最小高也是 70', async () => {
    const source = createDock();
    source.api.addPanel({ id: 'a', component: 'x', title: 'A' });
    source.api.addPanel({ id: 'b', component: 'x', title: 'B', position: { referencePanel: 'a', direction: 'below' } });
    source.dock.layout(800, 400);
    const json = source.api.toJSON();
    const { api, dock } = createDock();
    dock.layout(800, 400);
    const tracker = trackGroupMinimumHeight(api);
    api.fromJSON(json);
    await new Promise((r) => setTimeout(r, 0));
    for (const id of ['a', 'b']) expect(groupOf(api, id).minimumHeight, id).toBe(GROUP_MIN_HEIGHT);
    tracker.dispose();
  });

  it('已是 210 高时逐个向下拆分(新组按默认 100 摆放)→ 重排后三组都放得下', async () => {
    const { api, dock } = createDock();
    api.addPanel({ id: 'a', component: 'x', title: 'A' });
    const tracker = trackGroupMinimumHeight(api);
    dock.layout(800, 210);
    api.addPanel({ id: 'b', component: 'x', title: 'B', position: { referencePanel: 'a', direction: 'below' } });
    await new Promise((r) => setTimeout(r, 0));
    api.addPanel({ id: 'c', component: 'x', title: 'C', position: { referencePanel: 'b', direction: 'below' } });
    await new Promise((r) => setTimeout(r, 0));
    const heights = ['a', 'b', 'c'].map((id) => groupOf(api, id).api.height);
    for (const h of heights) expect(h).toBeGreaterThanOrEqual(GROUP_MIN_HEIGHT);
    expect(heights.reduce((s, h) => s + h, 0)).toBe(210);
    tracker.dispose();
  });
});
