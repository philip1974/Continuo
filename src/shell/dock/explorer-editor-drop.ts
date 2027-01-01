// 从资源管理器树拖到编辑器组(对齐 VSCode editorDropTarget + ResourcesDropHandler;BDD: src/__tests__/explorer-drag-out/):
// - 拖到编辑器组(dock tab 栏、组内 tab 栏或内容区)→ dockview 的放置高亮;放下 → 在该组以常驻方式打开(VSCode pinned: true),
//   多选打开多个,第一个成为活动编辑器(VSCode openEditors:第一个激活,其余不激活),该组获焦;
// - 拖到内容区的左 / 右 / 上 / 下边缘 → 在那一侧拆出新编辑器组并在其中打开(VSCode 按落点拆分);
// - 文件夹不打开(VSCode 资源拖放数据里不含文件夹;它把单独拖入的文件夹当作工作区在新窗口打开,这里不做)。
// - 编辑器内容区不把路径插进文档(codemirror-media-drop / milkdown-media-drop 拦下文本插入);按住 ⇧ 放到文本上 = 插入
//   (VSCode editor.dropIntoEditor),这里不接收。
// 编辑器组自己的 tab 栏在 dock 面板内容里:dockview 会把它当内容区顶部边缘(拆分),而 VSCode 的 tab 栏是放进该组 ——
// tab 栏自己接收(useEditorTabBarDrop),经过它时不接受 dockview 的内容区高亮。
// 接收树拖出的自定义 MIME,以及从 Finder / 桌面拖来的文件(VSCode editorDropTarget 对桌面文件同样按落点拆分;放下交给
// openOs = os-files-drop-open,文件夹打开为工作区;编辑器内容已插入的文件不再打开,见 os-file-drop)。dockview 自己的 tab / 组拖动
// 有面板数据,不走这里。
// 拖到组内 tab 栏 → 按落点(落在哪个 tab 的左 / 右半,空白处 = 末尾)插入 / 移到该位置(VSCode multiEditorTabsControl onDrop)。
// dockview 的放置监听随组进 popout 子窗,不用另绑子窗文档。

import { useCallback, useState, type DragEvent as ReactDragEvent } from 'react';
import type { DockviewApi, DockviewGroupPanel, Position } from 'dockview-react';
import { isEditorGroupId } from '../../../electron/shared/editor-group-id';
import { readExplorerDragData, hasExplorerDrag } from '@/lib/explorer-drag';
import { editorGroupIdsOf, groupTabsOf, useEditorStore } from '@/stores/editor.store';
import { openFileByPath } from '@/panels/Editor/editor-file-actions';
import { editorFileDeps } from '@/panels/Editor/editor-file-deps';
import { findEditorFileTabByPath } from '@/panels/Editor/editor-tab-lookup';
import { commandEditorGroupId, splitEditor, type SplitDirection } from '@/panels/Editor/editor-groups-actions';
import { getDockApi } from './dock-api-ref';
import { rightNeighborGroup } from './group-sizes';
import { activateDockPanel } from './wrap-panel-close';
import { captureEditorFocusIntent } from '@/panels/Editor/editor-focus-registry';
import { openFileOrNotify } from '@/notifications/notify-open-failed';
import { basenamePreserveTrailing } from '@/panels/Explorer/path-utils';
import { isOsFileDrop, takeUnclaimedDroppedPaths } from '@/panels/Editor/editor-media-drop';
import { isDocumentImageMime } from '../../../electron/shared/document-image';
import { conflictDiffParamsOf } from '@/panels/Editor/conflict-diff-constants';

const EDITOR_PANEL_TYPE = 'editor';

/** 编辑器组 tab 栏根元素上的标记(useEditorTabBarDrop 的接收区)。 */
export const EDITOR_TAB_BAR_ATTR = 'data-editor-tab-bar';

/** 拖动事件落在编辑器组的 tab 栏里(按事件目标;popout 子窗的元素不是本窗口的 Element,不用 instanceof)。 */
export function isOverEditorTabBar(event: Pick<Event, 'target'>): boolean {
  const target = event.target as { closest?: (selector: string) => unknown } | null;
  return typeof target?.closest === 'function' && target.closest(`[${EDITOR_TAB_BAR_ATTR}]`) !== null;
}

/** 可编辑的文本:contenteditable、可写的 textarea / 文本类 input。 */
const TEXT_DROP_TARGET = [':not([type])', '[type="text"]', '[type="search"]', '[type="url"]', '[type="email"]', '[type="tel"]', '[type="password"]']
  .map((type) => `input${type}`)
  .concat('textarea')
  .map((field) => `${field}:not([readonly]):not([disabled])`)
  .concat('[contenteditable="true"]')
  .join(', ');

/**
 * ⇧ 拖到可编辑的文本内容上(代码编辑器 / Markdown 源码 · 编辑视图):VSCode 按住 ⇧ 放下 = 插入到编辑器里(由编辑器自己处理,
 * 见 codemirror-media-drop / milkdown-media-drop),不打开、不拆分 —— dockview 不接收也不显示放置高亮。组内可编辑的文本输入框(查找 /
 * 替换框、搜索编辑器输入框、Crepe 浮层输入框)同样是文本:浏览器默认把拖来的文字(资源管理器拖动带 text/plain)插入(第一百六十五轮 A1 #3)。
 */
export function isShiftDropIntoText(event: Pick<DragEvent, 'target' | 'shiftKey'>): boolean {
  if (!event.shiftKey) return false;
  const target = event.target as { closest?: (selector: string) => unknown } | null;
  return typeof target?.closest === 'function' && target.closest(TEXT_DROP_TARGET) !== null;
}

type DockPanelLike = Pick<DockviewGroupPanel['panels'][number], 'id' | 'view' | 'params'>;

const isEditorGroupPanel = (panel: DockPanelLike): boolean =>
  isEditorGroupId(panel.id) && panel.view?.contentComponent === EDITOR_PANEL_TYPE;

/**
 * dock 组当前显示的是编辑器组面板 → 该编辑器组 id;冲突比较 tab 盖在编辑器组上 → 同一 dock 组里的编辑器组(VSCode 差异编辑器就在
 * 该编辑器组里,拖进去 = 在该组打开);否则(终端、设置、插件面板,或没有组)undefined。
 */
export function editorGroupIdOfDockGroup(
  group: (Pick<DockviewGroupPanel, 'activePanel'> & Partial<Pick<DockviewGroupPanel, 'panels'>>) | undefined,
): string | undefined {
  const panel = group?.activePanel;
  if (!panel) return undefined;
  if (isEditorGroupPanel(panel)) return panel.id;
  if (conflictDiffParamsOf(panel) === null) return undefined;
  return group?.panels?.find(isEditorGroupPanel)?.id;
}

/** 放下的落点组(besidePanelId:新组建在这个 dock 面板处,见 OpenInGroupOptions)。 */
export interface EditorDropTarget {
  readonly groupId: string;
  readonly besidePanelId?: string;
}

/**
 * 拖放落点:dock 组里有编辑器组 → 它(见 editorGroupIdOfDockGroup);dock 组里只有冲突比较 tab(被拖出来单独成组)→ 在差异 tab 处
 * 新建编辑器组打开(VSCode 差异编辑器总在某个编辑器组里,拖进去 = 在该组新增 tab;落在边缘 = 在那一侧拆分),新组以差异 tab 的
 * 来源组为源组(已不在 → 活动编辑器组)。其余 undefined(不接收)。第 267 轮 A1:修前不接收,拖进去没有任何反应。
 */
export function editorDropTargetOfDockGroup(group: Parameters<typeof editorGroupIdOfDockGroup>[0]): EditorDropTarget | undefined {
  const groupId = editorGroupIdOfDockGroup(group);
  if (groupId !== undefined) return { groupId };
  const panel = group?.activePanel;
  const diff = panel ? conflictDiffParamsOf(panel) : null;
  if (!panel || !diff) return undefined;
  const store = useEditorStore.getState();
  return {
    groupId: editorGroupIdsOf(store).includes(diff.groupId) ? diff.groupId : store.activeGroupId,
    besidePanelId: panel.id,
  };
}

/** 落点 → 拆分方向(中央 / tab 栏 = 不拆分,放进该组)。 */
export function splitDirectionOfDrop(position: Position): SplitDirection | undefined {
  switch (position) {
    case 'left':
      return 'left';
    case 'right':
      return 'right';
    case 'top':
      return 'up';
    case 'bottom':
      return 'down';
    default:
      return undefined;
  }
}

export interface OpenInGroupOptions {
  /** 以预览方式打开(缺省 false = 常驻)。 */
  readonly preview?: boolean;
  /**
   * 不动焦点、活动编辑器组不变(VSCode preserveFocus 打开到 SIDE_GROUP:该组不激活)。缺省 false:目标组成为活动组并获焦。
   */
  readonly preserveFocus?: boolean;
  /**
   * 放到 tab 栏的落点(目标组 tab 列表里的插入位置,0 = 最前,tab 数 = 末尾;见 tabBarDropIndex):第一个文件插入 / 移到该位置,其余依次
   * 排在它后面(VSCode openEditors:第一个用 options.index,其余 index + 1…;已在组里的移过去)。落进固定区 → 随之固定(VSCode
   * EditorGroupModel:index 在固定区内即固定)。缺省:新 tab 按默认位置,已在组里的不动。给了 direction(拆分)时不用。
   */
  readonly index?: number;
  /**
   * 新组建在这个 dock 面板处(见 editorDropTargetOfDockGroup):direction 缺省 → 放进它所在的 dock 组;给了 → 在它那一侧拆分。
   * 新组以 groupId 为源组。
   */
  readonly besidePanelId?: string;
}

/**
 * 在编辑器组 groupId(给了 direction → 先在它那一侧拆出新组)依次打开 paths(缺省常驻);第一个打开成功的成为该组活动编辑器并获焦。
 * groupId 缺省 = 活动编辑器组(从 Finder 拖到编辑区以外,见 os-file-drop)。打不开的照常提示(与资源管理器单击打开同一套反馈)。
 * preserveFocus:打开后把活动编辑器组还给打开前的组,不聚焦编辑器。
 */
export async function openDroppedFiles(
  paths: readonly string[],
  groupId: string | undefined,
  direction?: SplitDirection,
  opts: OpenInGroupOptions = {},
): Promise<void> {
  const preview = opts.preview ?? false;
  // 焦点意图在打开开始那一刻(读盘之前)记:读盘期间用户移到别处的输入框 → 打开后不抢回(VSCode openEditors → doOpenEditor
  // 在 await doSetInput 之前取 activeElement)。放下 / 多选 Enter / ⌃Enter 都是在用户操作里同步调用到这里。
  const focusIntent = opts.preserveFocus === true ? null : captureEditorFocusIntent();
  const activeBefore = useEditorStore.getState().activeGroupId;
  let target = groupId;
  const beside = opts.besidePanelId;
  const split = direction ?? (beside === undefined ? undefined : 'within');
  if (
    groupId !== undefined &&
    split !== undefined &&
    splitEditor(split, {
      groupId,
      tabId: null,
      ...(opts.preserveFocus === true ? { focus: false } : {}),
      ...(beside === undefined ? {} : { besidePanelId: beside }),
    })
  ) {
    target = useEditorStore.getState().activeGroupId;
  }
  const inGroup = target === undefined ? {} : { groupId: target };
  // 拆分出新组时落点无意义(新组是空的)
  let slot = target === groupId ? opts.index : undefined;
  const opened: string[] = [];
  // 读盘期间被更晚的用户选择超越(用户又在别处打开 / 切换)→ 文件只在后台加入目标组,最后不抢回激活 / 焦点
  let superseded = false;
  const onSuperseded = (): void => {
    superseded = true;
  };
  for (const path of paths) {
    // 已被超越:这一批余下的文件后台打开进目标组(不再计入用户激活代际,不把用户之后的选择挤成后台、不激活目标组)
    const where = superseded
      ? { groupId: target ?? activeBefore, requestFocus: false as const, activate: false as const }
      : { ...inGroup, onSuperseded };
    const ok = await openFileOrNotify(
      () => openFileByPath(path, editorFileDeps, { preview, ...where }),
      basenamePreserveTrailing(path),
      'editor-drop',
      (encoding) => openFileByPath(path, editorFileDeps, { preview, ...where, encoding }),
    );
    if (!ok) continue;
    const id = findEditorFileTabByPath(useEditorStore.getState().tabs, path)?.id ?? null;
    if (id === null) continue;
    opened.push(id);
    if (slot !== undefined) slot = placeTabAtSlot(id, target ?? useEditorStore.getState().activeGroupId, slot);
  }
  // 第一个打开的为活动 tab;读盘期间被关掉的跳过(此前切到已关闭的 id,没有活动 tab)
  // 按目标组判定:文件在别的组还开着时,本组关掉的不复活(switchTab 多组会在本组重新打开它)
  const group = target ?? useEditorStore.getState().activeGroupId;
  const groupIds = new Set(groupTabsOf(useEditorStore.getState(), group).map((t) => t.id));
  const first = opened.find((id) => groupIds.has(id));
  if (first === undefined || superseded) return;
  useEditorStore.getState().switchTab(first, { groupId: group });
  if (focusIntent === null) {
    restoreActiveEditorGroup(activeBefore);
    return;
  }
  focusIntent.focus(first, group);
}

/**
 * 组 groupId 里的 tabId 移到落点 slot(按移动前的列表数;原来就在落点前 → 落点左移一位,同 VSCode 组内拖动 tab;越过固定区边界
 * 随之固定 / 取消固定,见 moveTab)。返回紧接在它后面的落点(多文件依次排在后面)。
 */
function placeTabAtSlot(tabId: string, groupId: string, slot: number): number {
  const store = useEditorStore.getState();
  const from = groupTabsOf(store, groupId).findIndex((t) => t.id === tabId);
  if (from < 0) return slot;
  store.moveTab(tabId, groupId, groupId, from < slot ? slot - 1 : slot);
  return groupTabsOf(useEditorStore.getState(), groupId).findIndex((t) => t.id === tabId) + 1;
}

/**
 * tab 栏上的落点(VSCode multiEditorTabsControl:落在某个 tab 的左半 = 它前面,右半 = 它后面;不在 tab 上 —— tab 栏空白处、
 * 编辑器操作区 = 末尾)。tabs:tab 栏里按顺序的 tab 元素。返回插入位置(0…tab 数)。
 * Ported from getTabDragOverLocation / tab onDrop target index (microsoft/vscode multiEditorTabsControl.ts, MIT;
 * 见 LICENSE-3RD-PARTY.md)。
 */
export function tabBarDropIndex(
  target: EventTarget | null,
  clientX: number,
  tabs: ArrayLike<Pick<Element, 'getBoundingClientRect'>>,
): number {
  const el = target as { closest?: (selector: string) => unknown } | null;
  const tab = typeof el?.closest === 'function' ? el.closest('[role="tab"]') : null;
  const index = tab === null ? -1 : Array.prototype.indexOf.call(tabs, tab);
  if (index < 0) return tabs.length;
  const rect = tabs[index]!.getBoundingClientRect();
  return clientX - rect.left <= rect.width / 2 ? index : index + 1;
}

/** 活动编辑器组还给 groupId(store 与 dock 活动面板一起;不移动 DOM 焦点)。 */
export function restoreActiveEditorGroup(groupId: string): void {
  const store = useEditorStore.getState();
  if (store.activeGroupId === groupId) return;
  const panel = getDockApi()?.getPanel(groupId);
  if (panel) activateDockPanel(panel);
  store.setActiveGroup(groupId);
}

/**
 * 资源管理器「在侧边打开」(VSCode explorer.openToSide / ⌥ 单击 → SIDE_GROUP):打开到源组(触发窗口的活动编辑器组)右侧紧挨着的
 * 编辑器组,右边没有编辑器组就向右拆分出新组。文件夹由调用方滤掉。
 * - 右键菜单 / ⌃Enter:常驻打开,侧边组成为活动组并获焦(多选时依次打开,第一个成为活动编辑器);
 * - ⌥ 单击:与单击一样以预览方式、焦点留在资源管理器,且活动组不变(VSCode 对 SIDE_GROUP + preserveFocus 不激活该组 ——
 *   反复 ⌥ 单击都落在同一个侧边组,不会每次再拆一个);⌥ 双击常驻并聚焦。
 * dock 未就绪 / 没有源组 → 按普通方式在活动组打开。BDD: src/__tests__/explorer-open-to-side/
 */
export async function openFilesToSide(paths: readonly string[], opts: OpenInGroupOptions = {}): Promise<void> {
  if (paths.length === 0) return;
  const side = sideTarget();
  await openDroppedFiles(paths, side?.groupId, side?.direction, opts);
}

/** 侧边组:源组右侧紧挨着的编辑器组;没有 → 在源组右侧拆分(direction)。dock 未就绪 / 没有源组 → undefined。 */
function sideTarget(): { readonly groupId: string; readonly direction?: 'right' } | undefined {
  const api = getDockApi();
  const source = commandEditorGroupId();
  const sourcePanel = source === undefined ? undefined : api?.getPanel(source);
  if (!api || source === undefined || !sourcePanel) return undefined;
  const side = editorGroupIdOfDockGroup(rightNeighborGroup(api, sourcePanel.group));
  return side !== undefined ? { groupId: side } : { groupId: source, direction: 'right' };
}

/**
 * 「在侧边打开」的目标编辑器组 id(Quick Open ⌘Enter / 搜索结果 ⌃Enter 等自行打开的入口;规则同 openFilesToSide):右边没有
 * 编辑器组就先向右拆出新组。调用方把它作为 OpenFileOptions.groupId 打开(该组随之成为活动组)。dock 未就绪 / 没有源组 →
 * undefined(按普通方式在活动组打开)。focus=false:拆出的新组不获焦(调用方打开后自行把活动组还回去,见 restoreActiveEditorGroup)。
 */
export function takeSideEditorGroup(focus = true): string | undefined {
  const side = sideTarget();
  if (side === undefined || side.direction === undefined) return side?.groupId;
  return splitEditor(side.direction, focus ? { groupId: side.groupId, tabId: null } : { groupId: side.groupId, tabId: null, focus: false })
    ? useEditorStore.getState().activeGroupId
    : side.groupId;
}

export type OpenDroppedFiles = (
  paths: readonly string[],
  groupId: string,
  direction?: SplitDirection,
  opts?: Pick<OpenInGroupOptions, 'besidePanelId'>,
) => unknown;
/** 从 Finder / 桌面拖来的文件放到编辑器组(direction:先在那一侧拆出新组;besidePanelId 见 OpenInGroupOptions)。见 os-files-drop-open。 */
export type OpenOsFilesDrop = (event: DragEvent, target: EditorDropTarget & { readonly direction?: SplitDirection }) => unknown;

/**
 * 从 Finder 拖来的图片放到 Markdown 文本里:编辑器把图片存到文档旁并插入引用(无需 ⇧,见 os-file-drop README),不打开 ——
 * dockview 不显示放置高亮。拖动中只看得到类型,没有类型的按非图片(放下时仍由编辑器判断)。
 */
function isImageDropIntoMarkdownText(event: Pick<DragEvent, 'target' | 'dataTransfer'>): boolean {
  const target = event.target as { closest?: (selector: string) => unknown } | null;
  if (typeof target?.closest !== 'function') return false;
  if (target.closest('[contenteditable="true"]') === null || target.closest('[data-editor-markdown]') === null) return false;
  const items = event.dataTransfer?.items;
  if (!items) return false;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item?.kind === 'file' && isDocumentImageMime(item.type)) return true;
  }
  return false;
}

/**
 * 拖到编辑器组内容区(dockview 'content')的这一点由 dockview 放置区接收(放置高亮,中央打开 / 边缘拆分)。不接收:组内 tab 栏
 *(自己按落点接收)、按住 ⇧(dockview 6 content.js canDisplayOverlay:没有面板数据且按 ⇧ 的拖动一律不接收(浮动组除外,
 * Continuo 不用浮动组)—— 放到可编辑文本上由编辑器插入,放到非文本区(图片预览 / 只读 / 预览 / 行号栏)由编辑器面板在该组打开)、
 * Finder 图片放到 Markdown 可编辑文本上(存图插入)。
 * 编辑器面板(EditorPanel onDrop,React 事件先于 dockview 的放下监听)据此把 Finder 文件留给 dockview 处理。
 */
export function dockTakesContentDrop(event: Pick<DragEvent, 'target' | 'shiftKey' | 'dataTransfer'>): boolean {
  if (event.shiftKey || isOverEditorTabBar(event)) return false;
  return !(isOsFileDrop(event.dataTransfer) && isImageDropIntoMarkdownText(event));
}

/**
 * 按住 ⇧ 把资源管理器的文件放到编辑器组的非文本区(图片预览 / 只读 / Markdown 预览 / 行号栏 / 空组):dockview 遇 ⇧ 不接收,
 * 编辑器不插入 → 由编辑器面板在该组打开(不拆分;同 Finder 文件,见 os-file-drop)。组内 tab 栏自己接收;放到可编辑文本 = 插入。
 */
export function isExplorerShiftDropInGroup(event: Pick<DragEvent, 'target' | 'shiftKey' | 'dataTransfer'>): boolean {
  return event.shiftKey && hasExplorerDrag(event.dataTransfer) && !isOverEditorTabBar(event) && !isShiftDropIntoText(event);
}

/** 编辑器面板 onDrop:isExplorerShiftDropInGroup → 在 groupId 组打开拖来的文件(文件夹不打开)。处理了返回 true。 */
export function openExplorerShiftDrop(
  event: Pick<DragEvent, 'target' | 'shiftKey' | 'dataTransfer' | 'preventDefault'>,
  groupId: string,
  open: OpenDroppedFiles = openDroppedFiles,
): boolean {
  if (!isExplorerShiftDropInGroup(event)) return false;
  event.preventDefault();
  const files: string[] = [];
  for (const entry of readExplorerDragData(event.dataTransfer)?.entries ?? []) if (!entry.isDirectory) files.push(entry.path);
  if (files.length > 0) void open(files, groupId);
  return true;
}

export function trackExplorerEditorDrop(
  api: Pick<DockviewApi, 'onUnhandledDragOverEvent' | 'onDidDrop'>,
  open: OpenDroppedFiles = openDroppedFiles,
  openOs?: OpenOsFilesDrop,
): { dispose: () => void } {
  const subs = [
    // 拖动经过:接受 → dockview 显示放置高亮(中央 = 放进该组,边缘 = 拆分)。整个 dock 外缘('edge',无组)不接收。
    api.onUnhandledDragOverEvent((event) => {
      if (event.target === 'edge' || event.getData() !== undefined) return;
      const dt = event.nativeEvent.dataTransfer;
      const os = openOs !== undefined && isOsFileDrop(dt);
      if (!os && !hasExplorerDrag(dt)) return;
      if (event.target === 'content' && !dockTakesContentDrop(event.nativeEvent)) return;
      if (editorDropTargetOfDockGroup(event.group) === undefined) return;
      event.accept();
    }),
    api.onDidDrop((event) => {
      if (event.getData() !== undefined) return;
      if (isShiftDropIntoText(event.nativeEvent)) return;
      const target = editorDropTargetOfDockGroup(event.group);
      if (target === undefined) return;
      const { groupId, besidePanelId } = target;
      if (openOs !== undefined && isOsFileDrop(event.nativeEvent.dataTransfer)) {
        // dockview 接收的放下已 stopPropagation:窗口级监听收不到(编辑器面板先收到但留给这里,见 dockTakesContentDrop),
        // 文件夹(打开为工作区)也在这里处理
        void openOs(event.nativeEvent, { ...target, direction: splitDirectionOfDrop(event.position) });
        return;
      }
      const data = readExplorerDragData(event.nativeEvent.dataTransfer);
      if (!data) return;
      const files: string[] = [];
      for (const entry of data.entries) if (!entry.isDirectory) files.push(entry.path);
      if (files.length === 0) return;
      const direction = splitDirectionOfDrop(event.position);
      void (besidePanelId === undefined ? open(files, groupId, direction) : open(files, groupId, direction, { besidePanelId }));
    }),
  ];
  return {
    dispose: () => {
      for (const sub of subs) sub.dispose();
    },
  };
}

/** tab 栏里按顺序的 tab 元素。 */
function tabsOf(bar: HTMLElement): NodeListOf<HTMLElement> {
  return bar.querySelectorAll<HTMLElement>('[role="tab"]');
}

/** 落点指示线相对 tab 栏左缘的位置(px):落点前一个 tab 的右缘,最前 = 第一个 tab 的左缘。没有 tab → null。 */
function dropIndicatorLeft(bar: HTMLElement, tabs: NodeListOf<HTMLElement>, index: number): number | null {
  const ref = index < tabs.length ? tabs[index] : tabs[tabs.length - 1];
  if (ref === undefined) return null;
  const rect = ref.getBoundingClientRect();
  return (index < tabs.length ? rect.left : rect.right) - bar.getBoundingClientRect().left;
}

/**
 * 编辑器组 tab 栏的放置区:树拖出的文件、从 Finder / 桌面拖来的文件拖到 tab 栏 → 高亮整条 tab 栏并在落点画指示线,放下 → 在该组常驻打开,
 * 按落点插入 / 移到该位置(VSCode multiEditorTabsControl:拖到 tab 栏放进该组、不拆分,落在 tab 左半 = 它前面、右半 = 它后面,空白处 = 末尾)。
 * Finder 拖来的文件夹不在这里处理(窗口级打开为工作区)。返回 isOver(高亮)、indicatorLeft(指示线相对 tab 栏左缘的 px)与要挂到
 * tab 栏根元素上的属性 / 事件。
 */
export function useEditorTabBarDrop(groupId: string): {
  readonly isOver: boolean;
  readonly indicatorLeft: number | null;
  readonly props: {
    readonly [EDITOR_TAB_BAR_ATTR]: '';
    readonly onDragEnter: (e: ReactDragEvent<HTMLElement>) => void;
    readonly onDragOver: (e: ReactDragEvent<HTMLElement>) => void;
    readonly onDragLeave: (e: ReactDragEvent<HTMLElement>) => void;
    readonly onDrop: (e: ReactDragEvent<HTMLElement>) => void;
  };
} {
  const [over, setOver] = useState<{ readonly left: number | null } | null>(null);
  const onDragOver = useCallback((e: ReactDragEvent<HTMLElement>) => {
    if (!hasExplorerDrag(e.dataTransfer) && !isOsFileDrop(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const bar = e.currentTarget;
    const tabs = tabsOf(bar);
    const left = dropIndicatorLeft(bar, tabs, tabBarDropIndex(e.target, e.clientX, tabs));
    setOver((prev) => (prev?.left === left ? prev : { left }));
  }, []);
  const onDragLeave = useCallback((e: ReactDragEvent<HTMLElement>) => {
    const next = e.relatedTarget as Node | null;
    if (next !== null && e.currentTarget.contains(next)) return;
    setOver(null);
  }, []);
  const onDrop = useCallback(
    (e: ReactDragEvent<HTMLElement>) => {
      setOver(null);
      const index = tabBarDropIndex(e.target, e.clientX, tabsOf(e.currentTarget));
      let files: string[];
      if (hasExplorerDrag(e.dataTransfer)) {
        files = [];
        for (const entry of readExplorerDragData(e.dataTransfer)?.entries ?? []) if (!entry.isDirectory) files.push(entry.path);
      } else {
        // 有文件夹 / 都已被认领 → [],事件照常冒泡给窗口级(打开为工作区)
        files = takeUnclaimedDroppedPaths(e.nativeEvent);
        if (files.length === 0) return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (files.length > 0) void openDroppedFiles(files, groupId, undefined, { index });
    },
    [groupId],
  );
  return {
    isOver: over !== null,
    indicatorLeft: over?.left ?? null,
    props: { [EDITOR_TAB_BAR_ATTR]: '', onDragEnter: onDragOver, onDragOver, onDragLeave, onDrop },
  };
}
