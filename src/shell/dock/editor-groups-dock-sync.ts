// 编辑器组 ↔ dock 面板的双向同步(组 id = editor 面板 id;BDD: src/__tests__/editor-groups/):
// - store 里组被关闭(组内最后一个 tab 关掉 / 删除文件致空 / 恢复时丢弃)→ 关闭对应 dock 面板;
// - dock 面板被关掉(dock tab × / 组整体关闭;移动到别的组 / popout 不算)→ 移除该组:关闭守卫(editor-group-close)已对
//   只在该组的脏文档确认过保存 / 不保存 → 全部关闭;未经确认的关闭(守卫不在的路径)仍保守处理:干净文档关闭、脏文档移到最近
//   使用的组。唯一的组不移除,与历史一致;
// - dock 激活某个编辑器组面板 → 它成为活动编辑器组(打开文件落在这里);激活冲突比较差异 tab → 其来源组(仍在时)成为活动编辑器组。
// 启动恢复结束后 reconcileEditorGroupsWithDock 对齐两边(没有面板的组并入有面板的组,没有文档的多余组面板关闭)。

import type { DockviewApi, IDockviewPanel } from 'dockview-react';
import {
  editorGroupIdsOf,
  editorGroupsOf,
  groupPreviewTabIdOf,
  groupStickyTabsOf,
  groupTabMruOf,
  useEditorStore,
} from '@/stores/editor.store';
import { isEditorGroupId } from '../../../electron/shared/editor-group-id';
import { getDockApi, runWhenDockLayoutReady, subscribeDockApi } from './dock-api-ref';
import { mainEditorGroupOrder } from './editor-group-order';
import { mainWindowAddPosition } from './group-mru';
import { addPanelKeepingActive, cancelPendingPanelClose, isPanelClosing } from './wrap-panel-close';
import { tWithFallback } from '@/i18n/translate';
import { conflictDiffParamsOf } from '@/panels/Editor/conflict-diff-constants';
import { renameEditorViewStateGroups } from '@/panels/Editor/editor-view-state-cache';

const EDITOR_PANEL_TYPE = 'editor';

// 关闭守卫已确认(保存 / 不保存)的组:面板移除时其文档全部关闭(不再把脏文档移走)。
const approvedGroupCloses = new Set<string>();

/** 关闭守卫确认后调用:该组面板随后被移除时关闭其全部文档。 */
export function markEditorGroupCloseApproved(groupId: string): void {
  approvedGroupCloses.add(groupId);
}

function isEditorGroupPanel(panel: Pick<IDockviewPanel, 'id' | 'view'>): boolean {
  return isEditorGroupId(panel.id) && panel.view?.contentComponent === EDITOR_PANEL_TYPE;
}

function closePanel(panel: IDockviewPanel): void {
  try {
    panel.api.close();
  } catch {
    /* 已被其它路径移除 */
  }
}

export function trackEditorGroups(api: DockviewApi): { dispose: () => void } {
  const unsubscribe = useEditorStore.subscribe((s, prev) => {
    // 最后一个文档关掉(关最后一个编辑器 / 关闭文件夹):保留下来的空组在 popout 子窗里 → 关掉它的面板,子窗随之关闭
    // (VSCode AuxiliaryEditorPart.removeGroup:辅助窗口最后一个组被移除即关窗;主窗总保留一个组,这里也只关子窗里的)。
    if (s.tabs.length === 0 && prev.tabs.length > 0) {
      for (const id of editorGroupIdsOf(s)) {
        const panel = api.getPanel(id);
        if (panel && isEditorGroupPanel(panel) && panel.api.location.type === 'popout') closePanel(panel);
      }
    }
    if (s.groups === prev.groups) return;
    const now = new Set(editorGroupIdsOf(s));
    for (const id of editorGroupIdsOf(prev)) {
      if (now.has(id)) continue;
      const panel = api.getPanel(id);
      if (panel && isEditorGroupPanel(panel)) closePanel(panel);
    }
  });
  const subs = [
    api.onDidRemovePanel((panel) => {
      if (!isEditorGroupPanel(panel)) return;
      const id = panel.id;
      // 移到别的 dock 组 / 弹出 / 收回:dockview 先移除再加入,微任务后仍在 → 不是关闭
      queueMicrotask(() => {
        const approved = approvedGroupCloses.delete(id);
        if (api.getPanel(id)) return;
        useEditorStore.getState().removeGroup(id, approved ? 'none' : 'dirty');
      });
    }),
    api.onDidActivePanelChange((panel) => {
      if (!panel) return;
      const store = useEditorStore.getState();
      if (isEditorGroupPanel(panel)) store.setActiveGroup(panel.id);
      else {
        // 冲突比较差异 tab → 其来源组(VSCode 差异编辑器在组内,点它激活该组;⌃Tab / ⌃- 等组命令作用于它)
        const diff = conflictDiffParamsOf(panel);
        if (diff && editorGroupIdsOf(store).includes(diff.groupId)) store.setActiveGroup(diff.groupId);
      }
    }),
  ];
  return {
    dispose: () => {
      unsubscribe();
      for (const sub of subs) sub.dispose();
    },
  };
}

/**
 * 补建编辑器组面板(DockShell 打开文件时活动组没有面板)的落点:主窗网格里已有别的编辑器组面板 → 拆分到空间顺序最后一个的
 * 右侧(同 ⌘\ 拆出的组),不叠成同一 dock 组里的标签 —— 会话里的组多于布局里的组面板(编辑器段与 dock 布局分别防抖写盘,
 * kill -9 落在间隙)时,叠放会被随后的布局写盘固定下来;否则同其它主窗入口(mainWindowAddPosition)。
 */
export function editorGroupPanelAddPosition(
  api: DockviewApi,
  groupId: string,
): { referencePanel: string; direction: 'right' } | ReturnType<typeof mainWindowAddPosition> {
  const grid = mainEditorGroupOrder(api).filter((id) => id !== groupId && api.getPanel(id)?.api.location.type === 'grid');
  const last = grid[grid.length - 1];
  return last !== undefined ? { referencePanel: last, direction: 'right' } : mainWindowAddPosition(api);
}

/**
 * 为没有面板的组补建编辑器组面板(同一窗口切回文件夹:切走时组变空、面板已收掉;VSCode 恢复目标工作区的编辑器网格)。
 * 快照没有网格布局 → 按组顺序依次拆分:排在前面且在主窗网格里的组右侧,没有则排在后面的组左侧,都没有则同补建活动组面板。
 */
function addMissingEditorGroupPanels(api: DockviewApi, order: readonly string[], missing: ReadonlySet<string>): void {
  const inGrid = (id: string) => !missing.has(id) && api.getPanel(id)?.api.location.type === 'grid';
  const added = new Set<string>();
  for (const [i, id] of order.entries()) {
    if (!missing.has(id)) continue;
    const before = order.slice(0, i).reverse().find((x) => added.has(x) || inGrid(x));
    const after = before === undefined ? order.slice(i + 1).find(inGrid) : undefined;
    const position =
      before !== undefined
        ? { referencePanel: before, direction: 'right' as const }
        : after !== undefined
          ? { referencePanel: after, direction: 'left' as const }
          : editorGroupPanelAddPosition(api, id);
    addPanelKeepingActive(api, {
      id,
      component: EDITOR_PANEL_TYPE,
      title: tWithFallback('panels.editor.title', 'Editor'),
      params: { titleKey: 'panels.editor.title' },
      ...(position ? { position } : {}),
    });
    added.add(id);
  }
}

/**
 * 启动恢复(dock 布局 + 编辑器会话)结束后对齐组与面板:
 * - 没有面板的组:有空着的(不属于任何组的)编辑器面板 → 组搬到那个面板;否则文档并入活动组(不丢)——同一窗口切回文件夹的
 *   快照恢复(`createMissingPanels`)改为补建该组的面板(启动时 dock 布局已恢复,不补建);
 * - 没有文档的组(恢复占位 / 会话里读盘失败)丢弃,其面板随之关闭;
 * - 不属于任何组的多余编辑器面板关闭(至少留一个编辑器面板)。
 */
export function reconcileEditorGroupsWithDock(api: DockviewApi, opts?: { readonly createMissingPanels?: boolean }): void {
  const s = useEditorStore.getState();
  const groups = editorGroupsOf(s);
  const panelIds = api.panels.filter(isEditorGroupPanel).map((p) => p.id);
  const groupIds = new Set(groups.map((g) => g.id));
  const orphanPanels = panelIds.filter((id) => !groupIds.has(id));
  if (opts?.createMissingPanels === true) {
    // 切走时组变空、面板进入关闭动画,动画结束前又切回:撤销关闭、复用该面板(否则动画结束移除面板时 removeGroup 把组并走)
    for (const g of groups) {
      if (g.tabIds.length > 0 && panelIds.includes(g.id) && isPanelClosing(g.id)) cancelPendingPanelClose(g.id);
    }
  }
  if (s.tabs.length > 0 && (groups.length > 1 || orphanPanels.length > 0 || !panelIds.includes(groups[0]!.id))) {
    const rename = new Map<string, string>();
    const missing = new Set<string>();
    for (const g of groups) {
      if (panelIds.includes(g.id)) continue;
      const home = orphanPanels.shift();
      if (home !== undefined) rename.set(g.id, home);
      else if (opts?.createMissingPanels === true && g.tabIds.length > 0) missing.add(g.id);
    }
    if (missing.size > 0) {
      addMissingEditorGroupPanels(api, groups.map((g) => rename.get(g.id) ?? g.id), missing);
      for (const id of missing) panelIds.push(id);
    }
    const layout = groups
      .filter((g) => rename.has(g.id) || panelIds.includes(g.id))
      .map((g) => ({
        id: rename.get(g.id) ?? g.id,
        tabIds: g.tabIds,
        activeTabId: g.activeTabId,
        mru: groupTabMruOf(s, g.id),
        preview: groupPreviewTabIdOf(s, g.id),
        sticky: groupStickyTabsOf(s, g.id),
      }));
    const active = rename.get(s.activeGroupId) ?? (panelIds.includes(s.activeGroupId) ? s.activeGroupId : layout[0]?.id);
    if (active !== undefined) {
      renameEditorViewStateGroups(rename);
      // 组 MRU 里的旧 id 原位换成新 id(不传则换 id 的组掉到 MRU 末尾,再写出的会话也固化成这个顺序)
      const groupMru = rename.size > 0 ? s.groupMru.map((id) => rename.get(id) ?? id) : undefined;
      s.restoreGroups(layout, active, groupMru);
      useEditorStore.getState().restoreGroupMru(groupMru);
    } else if (groups.length > 1) {
      // 一个编辑器面板都没有(用户关掉了):全部并入活动组,打开文件时按它补建面板(与单组时一致)
      const g = groups.find((x) => x.id === s.activeGroupId) ?? groups[0]!;
      s.restoreGroups(
        [
          {
            id: g.id,
            tabIds: g.tabIds,
            activeTabId: g.activeTabId,
            mru: groupTabMruOf(s, g.id),
            preview: groupPreviewTabIdOf(s, g.id),
            sticky: groupStickyTabsOf(s, g.id),
          },
        ],
        g.id,
      );
    }
  }
  const live = new Set(editorGroupIdsOf(useEditorStore.getState()));
  let count = api.panels.filter(isEditorGroupPanel).length;
  for (const panel of api.panels.filter(isEditorGroupPanel)) {
    if (count <= 1) break;
    if (live.has(panel.id)) continue;
    closePanel(panel);
    count -= 1;
  }
}

/**
 * 启动恢复结束后调用:等 dock 出现并恢复布局后对齐一次(dock 尚未 onReady 时等它出现)。同一窗口切回文件夹的快照恢复
 * 传 createMissingPanels(没有面板的组补建面板,不并入活动组)。
 */
export function reconcileEditorGroupsAfterRestore(opts?: { readonly createMissingPanels?: boolean }): void {
  const run = (api: DockviewApi) => reconcileEditorGroupsWithDock(api, opts);
  if (getDockApi()) {
    runWhenDockLayoutReady(run);
    return;
  }
  const stop = subscribeDockApi((api) => {
    if (!api) return;
    stop();
    runWhenDockLayoutReady(run);
  });
}
