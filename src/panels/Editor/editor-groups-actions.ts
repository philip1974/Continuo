// 编辑器组的工作台动作(对齐 VSCode):拆分编辑器(workbench.action.splitEditor / splitEditorDown、tab 右键「向右拆分」)、
// 聚焦第 N 个编辑器组(workbench.action.focusFirst…EighthEditorGroup)、移动编辑器(moveEditorToNext/Previous/First/LastGroup、
// moveEditorLeft/RightInGroup)与合并组(joinTwoGroups / joinAllGroups)。组 = 一个 editor dock 面板,
// 组的内容在 editor.store(BDD: src/__tests__/editor-groups/、src/__tests__/editor-tab-management/)。
// 本模块不静态引入编辑引擎(EditorHeader / EditorPlugin 的命令都引用它)。

import { getDockApi, showEditorGroupPanel } from '@/shell/dock/dock-api-ref';
import { activateDockPanel } from '@/shell/dock/wrap-panel-close';
import type { IDockviewPanel } from 'dockview-react';
import { focusDockPanelSoon, focusPanelContent } from '@/shell/dock/panel-focus';
import { editorGroupsInWindowOf, mainEditorGroupOrder } from '@/shell/dock/editor-group-order';
import { activePanelInDocument, editorGroupInDocument, mostRecentPanel } from '@/shell/dock/group-mru';
import { getCommandDocument } from '@/shell/dock/popout-documents';
import { noteSplitReference } from '@/shell/dock/group-split-sizing';
import {
  editorGroupIdsOf,
  groupActiveTabIdOf,
  groupTabsOf,
  liveEditorViewOf,
  useEditorStore,
} from '@/stores/editor.store';
import { tWithFallback } from '@/i18n/translate';
import { isEditorGroupId, nextEditorGroupId } from '../../../electron/shared/editor-group-id';
import { saveCodeEditorViewState, snapshotCodeEditorView } from './editor-view-state-cache';
import { flushEditorWriteBacks } from './editor-writeback-registry';
import { withoutUndoHistory } from './codemirror-undo-history';
import { requestEditorFocus } from './editor-focus-registry';
import { replacingNavigationEntry } from './navigation-history';
import { isEditorAreaPanelType } from '@/panels/Welcome/startup-editor';
import { conflictDiffMineViewOf } from './conflict-diff-mine-view';

/**
 * 编辑器组类命令作用的组:触发命令的窗口(按键所在窗口 / 命令面板所在窗口)的编辑器组(VSCode:命令作用于触发它的窗口的
 * 活动编辑器组;见 editorGroupInDocument)。dock 未就绪 → 活动编辑器组;该窗口没有编辑器组 → undefined(命令 no-op)。
 * 只在命令的同步部分有效(getCommandDocument)。
 */
export function commandEditorGroupId(): string | undefined {
  const active = useEditorStore.getState().activeGroupId;
  const api = getDockApi();
  return api ? editorGroupInDocument(api, getCommandDocument(), active) : active;
}

/**
 * tab 级命令(移动编辑器、按序号打开、下一个 / 上一个编辑器)作用的组:同 commandEditorGroupId,但触发窗口的活动 dock 面板是编辑器区
 * 面板(设置页 / 冲突比较页等,isEditorAreaPanelType)且该编辑器组被它挡住(不可见)时 → undefined(命令 no-op),不去动用户看不见的
 * 文件。VSCode 里设置 / 比较页本身是编辑器,这些命令作用于它;Continuo 里它们是 dock 面板,不归编辑器组管。活动面板是终端等视图
 *(VSCode 面板区 / 侧栏的东西)→ 照旧作用于该编辑器组,被挡住也一样(切 tab 时编辑器随之露出;VSCode:焦点在终端时 nextEditor 等
 * 同样作用于活动编辑器组)。活动面板在别的组(编辑器组仍可见)→ 照旧。
 */
export function visibleCommandEditorGroupId(): string | undefined {
  const groupId = commandEditorGroupId();
  const api = getDockApi();
  if (groupId === undefined || !api) return groupId;
  const active = activePanelInDocument(api, getCommandDocument());
  if (!active || isEditorGroupId(active.id) || !isEditorAreaPanelType(active.view.contentComponent)) return groupId;
  return api.getPanel(groupId)?.api.isVisible === false ? undefined : groupId;
}

/**
 * 编辑器组 groupId 被同一 dock 组里的编辑器区面板(冲突比较差异 tab / 设置页等,VSCode 里是组内编辑器、组的活动编辑器)挡住:
 * 组面板不是其 dock 组的活动面板,且同 dock 组里比它更近激活的是编辑器区面板。与窗口活动面板无关:焦点在同组终端里(终端在最前、
 * 差异 tab 在其后)也算;只有终端等视图挡着 → 不算。⌃Tab / ⌃- 的第一步据此露出组的活动 tab;在终端中运行所选文本 / 活动文件、
 * 大纲、转到符号据此不作用于后面看不见的文件(第 268 轮)。dock 组正显示的就是编辑器区面板 → 直接算挡住:面板 MRU 只记跟踪开始后
 * 的激活,重启恢复后组里正显示的设置页 / 差异 tab 可能不在 MRU 里,按面板创建顺序会排在编辑器组面板之后(第 269 轮)。
 */
export function isEditorGroupCoveredByEditorArea(groupId: string | undefined): boolean {
  return editorAreaPanelCovering(groupId) !== undefined;
}

/** 挡住编辑器组 groupId 的编辑器区面板(规则见 isEditorGroupCoveredByEditorArea);没被挡住 → undefined。 */
export function editorAreaPanelCovering(groupId: string | undefined): IDockviewPanel | undefined {
  const api = getDockApi();
  const panel = groupId === undefined ? undefined : api?.getPanel(groupId);
  const shown = panel?.group.activePanel;
  if (!api || !panel || !shown || shown === panel) return undefined;
  if (!isEditorGroupId(shown.id) && isEditorAreaPanelType(shown.view.contentComponent)) return shown;
  const front = mostRecentPanel(
    api,
    (p) => p.group === panel.group && (p === panel || (!isEditorGroupId(p.id) && isEditorAreaPanelType(p.view.contentComponent))),
  );
  return front !== undefined && front !== panel ? front : undefined;
}

/**
 * 焦点回活动编辑器组(VSCode editorGroupService.activeGroup.focus();「显示资源管理器 / 运行和调试」在该视图已获焦时再按,
 * viewsService registerOpenViewContainerAction)。组被同 dock 组的编辑器区面板挡住(VSCode 里它就是该组的活动编辑器)→ 聚焦
 * 那个面板;只被终端 / 输出等视图挡住 → 露出编辑器组(VSCode 编辑器与面板区并存)。有活动 tab → 其编辑器;空组 → 组根。
 * 组 = 触发命令的窗口 doc 自己的编辑器组(VSCode 按活动窗口的编辑器部件取活动组;editorGroupInDocument):活动组在另一个窗口时
 * 不把焦点送进那个窗口(第 271 轮)。该窗口没有编辑器组 / 组面板不在 dock 里 → 无操作。
 */
export function focusActiveEditorGroupPart(doc: Document = getCommandDocument()): void {
  const api = getDockApi();
  const id = api ? editorGroupInDocument(api, doc, useEditorStore.getState().activeGroupId) : undefined;
  if (id !== undefined) focusEditorGroupPart(id);
}

/**
 * 焦点交给编辑器组 id(规则同 focusActiveEditorGroupPart;VSCode group.focus() 聚焦组的活动编辑器):⌘1–⌘8 聚焦第 N 个组、
 * ⌃` 从终端回到编辑器共用(第 271 轮:此前直接激活组面板,把设置页压到后面)。组面板不在 dock 里 → 无操作。
 */
export function focusEditorGroupPart(id: string): void {
  const panel = getDockApi()?.getPanel(id);
  if (!panel) return;
  const target = editorAreaPanelCovering(id) ?? panel;
  showEditorGroupPanel(target);
  const tabId = target === panel ? groupActiveTabIdOf(useEditorStore.getState(), id) : null;
  if (tabId !== null) requestEditorFocus(tabId, id);
  else if (target !== panel && conflictDiffMineViewOf(target)) {
    // 冲突比较差异 tab:聚焦「你的版本」(右侧;VSCode TextDiffEditor.focus() 聚焦 modified),不是第一个可编辑区(左侧只读磁盘版本)
    queueMicrotask(() => {
      if (target.api.isActive) conflictDiffMineViewOf(target)?.focus();
    });
  } else focusDockPanelSoon(target, () => target.api.isActive);
}

/**
 * 编辑器组面板被同 dock 组里的终端 / 输出等挡住(不可见)→ 露出它(激活组面板,不把焦点交给内容;见 showEditorGroupPanel)。
 * 大纲 / 转到符号确认定位前调用(VSCode 编辑器与面板区并存,定位总看得见);转到行也用它露出被挡住的冲突比较差异 tab(按面板 id)。
 */
export function revealEditorGroupPanel(groupId: string): void {
  const panel = getDockApi()?.getPanel(groupId);
  if (panel && !panel.api.isVisible) showEditorGroupPanel(panel);
}

/** 命令只用 right / down;left / up 供把资源管理器的文件拖到组的左 / 上边缘(VSCode 按落点四向拆分)。 */
export type SplitDirection = 'right' | 'down' | 'left' | 'up';

const DOCK_DIRECTION = { right: 'right', down: 'below', left: 'left', up: 'above', within: 'within' } as const;

export interface SplitEditorOptions {
  /**
   * 新组的位置参照这个 dock 面板(缺省源组面板):资源管理器 / Finder 的文件拖到单独成组的冲突比较 tab 上,新组建在差异 tab 处
   *(见 explorer-editor-drop editorDropTargetOfDockGroup)。
   */
  readonly besidePanelId?: string;
  /** 源组(缺省触发窗口的编辑器组,见 commandEditorGroupId)。 */
  readonly groupId?: string;
  /** 拆分哪个文件(缺省源组的活动文件);null = 新建空组(⌘N 聚焦尚不存在的下一个组)。 */
  readonly tabId?: string | null;
  /** 新组获焦(缺省 true);false = 只建组不动焦点(资源管理器 ⌥ 单击在侧边打开,VSCode preserveFocus)。 */
  readonly focus?: boolean;
}

/**
 * 在源组的右侧 / 下方新建编辑器组并打开该文件(同一文档,共享内容与脏状态),新组成为活动组并获焦。
 * 'within':新组作为参照面板所在 dock 组里的另一个面板(不分栏)。
 * 源组没有可拆分的文件 / 源组面板不在 dock 里 / 组数已达上限 → false。
 */
export function splitEditor(direction: SplitDirection | 'within', opts: SplitEditorOptions = {}): boolean {
  const api = getDockApi();
  if (!api) return false;
  const store = useEditorStore.getState();
  const source = opts.groupId ?? commandEditorGroupId();
  const refPanel = source === undefined ? undefined : api.getPanel(opts.besidePanelId ?? source);
  if (source === undefined || !refPanel) return false;
  const tabId = opts.tabId === undefined ? groupActiveTabIdOf(store, source) : opts.tabId;
  const newId = nextEditorGroupId([...editorGroupIdsOf(store), ...api.panels.map((p) => p.id)]);
  // 新组的视图从源组视图的当前状态起步(VSCode 拆分复制视图状态:光标 / 滚动 / 折叠):源组的 CodeMirror 视图
  // 还挂着,先把它的状态存成新组的视图状态,新视图挂载时取用(视图状态按组 + 文件;BDD: src/__tests__/editor-view-state-groups/)。
  // 撤销历史不复制、留在源组:各组撤销栈独立,同一步留在两个组的栈里会被撤 / 重做两次(BDD: src/__tests__/editor-groups/)。
  const live = tabId === null ? undefined : liveEditorViewOf(tabId, source);
  if (tabId !== null && live) {
    const snapshot = snapshotCodeEditorView(live);
    saveCodeEditorViewState(tabId, { ...snapshot, state: withoutUndoHistory(snapshot.state) }, newId);
  }
  if (!store.splitGroup(source, newId, tabId)) return false;
  const options = {
    id: newId,
    component: 'editor',
    title: tWithFallback('panels.editor.title', 'Editor'),
    params: { titleKey: 'panels.editor.title' },
  };
  if (!api.getPanel(newId)) {
    // 新组与源组对半分源组的尺寸(那一排原本等宽则等分;VSCode splitSizing 'auto',见 group-split-sizing)
    if (direction !== 'within') noteSplitReference(refPanel.group.id);
    try {
      api.addPanel({ ...options, position: { referencePanel: refPanel, direction: DOCK_DIRECTION[direction] } });
    } catch {
      // popout / 浮动组不能再分栏:作为同一 dock 组里的另一个面板
      api.addPanel({ ...options, position: { referencePanel: refPanel, direction: 'within' } });
    }
  }
  if (opts.focus === false) return true;
  if (tabId !== null) requestEditorFocus(tabId, newId);
  else {
    const panel = api.getPanel(newId);
    if (panel) queueMicrotask(() => focusPanelContent(panel.api));
  }
  return true;
}

/**
 * 聚焦第 index 个(1 起,按空间顺序 —— 网格从左到右、从上到下,同 dock 标题「编辑器 N」,VSCode GRID_APPEARANCE)编辑器组:成为活动组,
 * 激活其面板并聚焦其活动编辑器(空组 → 面板根;被同 dock 组的设置页等编辑器区面板挡住 → 聚焦该面板,见 focusEditorGroupPart)。index 恰为「组数 + 1」→
 * 在最后一个组右侧新建空组并聚焦(VSCode 同);更大 → no-op。
 * 只数主窗(grid / floating)里的组:⌘1/⌘2/⌘3 只在主窗分发(popout 子窗不分发),VSCode 按触发窗口自己的编辑器组编号 ——
 * 子窗里的组不计入、也不作新建组的参照(否则新组建进子窗、顶替子窗原显示的内容)。
 */
export function focusEditorGroup(index: number): void {
  const api = getDockApi();
  if (!api) return;
  const store = useEditorStore.getState();
  const ids = mainEditorGroupOrder(api);
  const id = ids[index - 1];
  if (id === undefined) {
    if (index === ids.length + 1) {
      const last = ids[ids.length - 1];
      if (last !== undefined) splitEditor('right', { groupId: last, tabId: null });
    }
    return;
  }
  if (!api.getPanel(id)) return;
  store.setActiveGroup(id);
  focusEditorGroupPart(id);
}

/** groupId 所在窗口的编辑器组(按空间顺序,同 dock 标题「编辑器 N」);dock 未就绪 → store 的组顺序。只含 store 里存在的组。 */
export function editorGroupsInWindow(groupId: string): string[] {
  const api = getDockApi();
  const live = editorGroupIdsOf(useEditorStore.getState());
  const order = api ? editorGroupsInWindowOf(api, groupId) : live;
  const out = order.filter((id) => live.includes(id));
  return out.includes(groupId) ? out : [groupId, ...out];
}

/** 在组 groupId 里激活 tabId 并聚焦其编辑器(该组成为活动组、其 dock 面板激活)。 */
export function openEditorInGroup(groupId: string, tabId: string): void {
  useEditorStore.getState().switchTab(tabId, { groupId });
  const panel = getDockApi()?.getPanel(groupId);
  if (panel) activateDockPanel(panel);
  requestEditorFocus(tabId, groupId);
}

/**
 * 把组 from 里的 tabId 移到组 to(跨组;store.moveTab):先回写编辑器里尚未上抛的输入(脏内容跟随);目标组还没有它时 store 把源组的
 * 视图状态(光标 / 选区 / 滚动 / 折叠 / 撤销历史)交给目标组(VSCode 移动编辑器带视图状态)。返回是否移动了。
 */
function moveTabAcrossGroups(tabId: string, from: string, to: string): boolean {
  flushEditorWriteBacks([tabId]);
  return useEditorStore.getState().moveTab(tabId, from, to);
}

export type MoveEditorTarget = 'next' | 'previous' | 'first' | 'last' | 'left' | 'right';

/**
 * 移动编辑器(VSCode moveActiveEditor):'left' / 'right' = 组内左移 / 右移一位(到头不动);'next' / 'previous' / 'first' / 'last' = 移到
 * 所在窗口按空间顺序的下一个 / 上一个 / 第一个 / 最后一个组。没有下一个(上一个)组 → 向右(左)拆出新组再移过去;第一个 / 最后一个
 * 就是本组 → 不动(VSCode 同)。移动后(组内 / 跨组)所在组成为活动组、编辑器露出并获焦。缺省 = 触发窗口的编辑器组的活动 tab(该组被设置页等非编辑器面板
 * 挡住 → 不动,见 visibleCommandEditorGroupId)。返回是否移动了。
 */
export function moveEditor(to: MoveEditorTarget, opts: { readonly groupId?: string; readonly tabId?: string } = {}): boolean {
  const from = opts.groupId ?? visibleCommandEditorGroupId();
  if (from === undefined) return false;
  const store = useEditorStore.getState();
  const tabId = opts.tabId ?? groupActiveTabIdOf(store, from);
  if (tabId === null) return false;
  const tabs = groupTabsOf(store, from);
  const index = tabs.findIndex((t) => t.id === tabId);
  if (index < 0) return false;
  if (to === 'left' || to === 'right') {
    if (!store.moveTab(tabId, from, from, index + (to === 'left' ? -1 : 1))) return false;
    // 与跨组一致:编辑器组被终端等视图挡住时露出并聚焦(否则只在后台改了 tab 顺序,看不见)
    openEditorInGroup(from, tabId);
    return true;
  }
  const order = editorGroupsInWindow(from);
  const at = order.indexOf(from);
  let target = to === 'next' ? order[at + 1] : to === 'previous' ? order[at - 1] : to === 'first' ? order[0] : order.at(-1);
  if (target === undefined) {
    if (!splitEditor(to === 'next' ? 'right' : 'left', { groupId: from, tabId: null, focus: false })) return false;
    target = useEditorStore.getState().activeGroupId;
  }
  if (target === from || !moveTabAcrossGroups(tabId, from, target)) return false;
  openEditorInGroup(target, tabId);
  return true;
}

/**
 * 合并组(VSCode joinTwoGroups / joinAllGroups):all = false → 把活动组并入相邻组(按空间顺序先找下一个,没有再找上一个;VSCode 依次
 * 找右 / 下 / 左 / 上);all = true → 所在窗口的其它组都并入活动组。并入的编辑器按顺序追加到目标组末尾(固定的仍固定),目标组已有的
 * 文件用目标组的那个;被并入的组变空后关闭。合并后目标组成为活动组,原活动编辑器在其中激活并获焦。
 */
export function joinEditorGroups(all: boolean): void {
  const active = commandEditorGroupId();
  if (active === undefined) return;
  const order = editorGroupsInWindow(active);
  const at = order.indexOf(active);
  const target = all ? active : (order[at + 1] ?? order[at - 1]);
  if (target === undefined) return;
  const sources = all ? order.filter((id) => id !== active) : [active];
  if (sources.length === 0) return;
  const focusTab = groupActiveTabIdOf(useEditorStore.getState(), active);
  // 逐个移过去时每个 tab 都会在目标组临时激活:途经的不进后退 / 前进历史(用户没看过它们),只留最终活动的那个
  // (VSCode mergeGroup 对非活动编辑器以 inactive 移入)
  replacingNavigationEntry(() => {
    for (const source of sources) {
      for (const tab of groupTabsOf(useEditorStore.getState(), source)) moveTabAcrossGroups(tab.id, source, target);
    }
    const s = useEditorStore.getState();
    const tabId = focusTab !== null && groupTabsOf(s, target).some((t) => t.id === focusTab) ? focusTab : groupActiveTabIdOf(s, target);
    if (tabId !== null) openEditorInGroup(target, tabId);
  });
}
