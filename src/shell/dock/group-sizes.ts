// dock 组的大小调整(对齐 VSCode 编辑器组;BDD: src/__tests__/dock-group-sizes/):
// - 双击组之间的分隔条(VSCode sash onDidReset → Grid.onDidSashReset):左(上)侧视图有首选尺寸 → 恢复它,否则右(下)侧;
//   都没有 → 等分那一排(gridview.distributeViewSizes(parentLocation))。侧栏组首选宽 = 侧栏默认宽、终端等面板组首选高 = 容器高
//   40% / 首选宽 300(sidebarPart / panelPart preferredWidth / Height),差值只由分隔条另一侧吸收(VSCode 编辑器部件
//   LayoutPriority.High 吸收,splitview.resizeView);编辑器组没有首选尺寸。两侧同类(都是编辑器组 / 都是终端…)
//   时没有首选尺寸(VSCode 编辑器网格 / 终端拆分在各自的 splitview 里),只在那一排的同类组之间等分,其它组不动;
// - 双击 tab → 切换组大小(workbench.editor.doubleClickTabToToggleEditorGroupSizes 默认 'expand',EditorPart.toggleExpandGroup):
//   该组已「展开」(沿途每一级的其它兄弟都已缩到最小)→ 全部等分(GroupsArrangement.EVEN = gridWidget.distributeViewSizes(),
//   整个网格递归);否则展开它(gridview.expandView:沿途每一级把它 resizeChild 到 +∞,兄弟缩到最小);少于 2 个组 → 不动。
//   编辑器组只在编辑器组之间计数与调整(VSCode 编辑器网格里没有终端面板 / 侧栏):含编辑器组的混排分支算一个单元,
//   终端、侧栏等不含编辑器组的子节点尺寸不变;
// - tab 右键「最大化组 / 取消最大化组」(VSCode workbench.action.toggleMaximizeEditorGroup)= dockview maximizeGroup /
//   exitMaximizedGroup(同 ⇧⌘Enter 终端缩放所用的原生最大化);编辑器组按编辑器组计数(前置条件:多个编辑器组或已最大化)。
// Ported from microsoft/vscode (MIT,见 LICENSE-3RD-PARTY.md):src/vs/base/browser/ui/grid/grid.ts(onDidSashReset)、
// src/vs/base/browser/ui/splitview/splitview.ts(resizeView LayoutPriority)、
// src/vs/workbench/browser/parts/editor/editorPart.ts(toggleExpandGroup / arrangeGroups)。
// 只作用于主窗网格里的组(floating / popout 组不在网格里,没有分隔条可调)。
// dockview 6 没有公开的分隔条双击 / 等分 / 展开 API:经 api.component.gridview 的分支节点(BranchNode:children + splitview)
// 调 splitview 自带的 distributeViewSizes / resizeView,再按拖动分隔条结束时同一路径(BranchNode._onDidChange)通知布局变化
// (触发 onDidLayoutChange → 布局持久化)。内部结构不符(升级后改名)→ 静默不动。

import type { DockviewApi, DockviewGroupPanel } from 'dockview-react';
import type { TabMenuEntry } from '@/lib/TabContextMenu';
import { forceDragCursor } from '@/lib/drag-cursor';
import { coApp } from '@/plugins/co-app';
import { isSidePanelGroup, SIDE_PANEL_INITIAL_WIDTH } from './side-panel';
import { isEditorGroupId } from '../../../electron/shared/editor-group-id';

/**
 * 编辑器组所在的 dock 组:组内全部面板都是编辑器区面板 —— 编辑器组面板,或注册时明确声明 `editorArea` 的面板(设置页 /
 * 保存冲突对比 / 欢迎页;VSCode 里它们都是编辑器组里的编辑器)。第三方插件面板与未注册类型算「其它」(VSCode 面板区的扩展
 * 视图不是编辑器)。按全部面板而非活动 tab 判定:编辑器与终端等视图混放的组算「其它」,不随活动 tab 变化。
 */
export function isEditorDockGroup(group: DockviewGroupPanel): boolean {
  return group.panels.length > 0 && group.panels.every(isEditorAreaPanel);
}

function isEditorAreaPanel(panel: DockviewGroupPanel['panels'][number]): boolean {
  const component = panel.view?.contentComponent;
  if (component === undefined) return false;
  return component === 'editor' ? isEditorGroupId(panel.id) : coApp.panels.get(component)?.editorArea === true;
}

/**
 * 含编辑器的 dock 组(混放终端 / 输出等的也算):按 VSCode 编辑器组计数、展开 / 等分 / 激活展开时用 —— 输出等视图作为 tab 落进
 * 编辑器组后,VSCode 里那仍是一个编辑器组(视图在面板区)。计数与调整须用同一判定,否则混放组计入却不参与展开 → 双击无反应。
 */
export function hasEditorPanel(group: DockviewGroupPanel): boolean {
  return group.panels.some(isEditorAreaPanel);
}

interface SplitviewLike {
  readonly sashes?: ReadonlyArray<{ readonly container?: unknown }>;
  distributeViewSizes(): void;
}

export interface GridNodeLike {
  readonly minimumSize: number;
  readonly view?: unknown;
  readonly children?: readonly GridNodeLike[];
}

export interface BranchLike extends GridNodeLike {
  /** 'HORIZONTAL':子节点从左到右排列;'VERTICAL':从上到下。 */
  readonly orientation?: string;
  readonly children: readonly GridNodeLike[];
  readonly splitview: SplitviewLike;
  readonly _onDidChange?: { fire(event: object): void };
  getChildSize(index: number): number;
  resizeChild(index: number, size: number): void;
  isChildVisible(index: number): boolean;
}

export function isBranch(node: GridNodeLike | undefined): node is BranchLike {
  const n = node as Partial<BranchLike> | undefined;
  return (
    Array.isArray(n?.children) &&
    typeof n?.splitview?.distributeViewSizes === 'function' &&
    typeof n.resizeChild === 'function' &&
    typeof n.getChildSize === 'function'
  );
}

/** 网格根(BranchNode);内部结构不符 → undefined。 */
export function gridRoot(api: DockviewApi): BranchLike | undefined {
  const component = (api as unknown as { component?: { gridview?: { root?: GridNodeLike } } }).component;
  const root = component?.gridview?.root;
  return isBranch(root) ? root : undefined;
}

/** 网格的根元素(分隔条的事件委托挂在这里)。 */
function gridElement(api: DockviewApi): HTMLElement | undefined {
  const component = (api as unknown as { component?: { gridview?: { element?: unknown } } }).component;
  const el = component?.gridview?.element as HTMLElement | undefined;
  return el && typeof el.addEventListener === 'function' ? el : undefined;
}

/** 按拖动分隔条结束时同一路径通知布局变化(沿父分支冒泡到网格 → onDidLayoutChange)。 */
export function notifyChanged(branch: BranchLike): void {
  branch._onDidChange?.fire({});
}

function findBranchOfSash(node: GridNodeLike, sash: unknown): BranchLike | undefined {
  if (!isBranch(node)) return undefined;
  if (node.splitview.sashes?.some((s) => s.container === sash)) return node;
  for (const child of node.children) {
    const found = findBranchOfSash(child, sash);
    if (found) return found;
  }
  return undefined;
}

/** 面板组(VSCode 面板区:终端等)的首选宽(panelPart preferredWidth = max(最佳宽, 300))。 */
const PANEL_PREFERRED_WIDTH = 300;
/** 面板组的首选高:容器高的 40%(panelPart preferredHeight)。 */
const PANEL_PREFERRED_HEIGHT_RATIO = 0.4;

/** 网格子节点的类别:全是编辑器组的子树 → editor;侧栏组 → side;其它组(终端等)→ other;混放的分支 → mixed。 */
function kindOf(node: GridNodeLike): 'editor' | 'side' | 'other' | 'mixed' {
  if (isBranch(node)) return onlyEditors(node, isEditorDockGroup) ? 'editor' : 'mixed';
  const group = node.view as DockviewGroupPanel | undefined;
  if (!group || !Array.isArray(group.panels)) return 'mixed';
  return isSidePanelGroup(group) ? 'side' : isEditorDockGroup(group) ? 'editor' : 'other';
}

/**
 * 双击分隔条(VSCode Grid.onDidSashReset):左(上)侧视图有首选尺寸 → 恢复它;否则右(下)侧;都没有 → 等分那一排。
 * 首选尺寸只给与另一侧不同类的侧栏组(宽 = 侧栏默认宽)/ 其它组(宽 300、高 = 容器高 40%);两侧同类(VSCode 编辑器网格 / 终端
 * 拆分各在自己的 splitview 里)或都没有首选尺寸时,只在那一排与两侧同类的子节点之间等分,其它子节点不动。不是网格的分隔条 → false。
 */
export function distributeSashSizes(api: DockviewApi, sash: unknown): boolean {
  const root = gridRoot(api);
  const branch = root && findBranchOfSash(root, sash);
  if (!branch) return false;
  const index = branch.splitview.sashes?.findIndex((s) => s.container === sash) ?? -1;
  const before = branch.children[index];
  const after = branch.children[index + 1];
  if (!before || !after) return false;
  const preferred = (kind: ReturnType<typeof kindOf>): number | undefined => {
    if (branch.orientation === 'HORIZONTAL') {
      return kind === 'side' ? SIDE_PANEL_INITIAL_WIDTH : kind === 'other' ? PANEL_PREFERRED_WIDTH : undefined;
    }
    return branch.orientation === 'VERTICAL' && kind === 'other' ? Math.round(api.height * PANEL_PREFERRED_HEIGHT_RATIO) : undefined;
  };
  const kinds = [kindOf(before), kindOf(after)];
  for (let side = 0; side < 2 && kinds[0] !== kinds[1]; side += 1) {
    const size = preferred(kinds[side]!);
    if (size === undefined) continue;
    // 差值只由分隔条另一侧的子节点吸收(VSCode 编辑器部件 LayoutPriority.High 吸收,侧栏 / 面板不连带改变);dockview
    // resizeView 会把差值给该排最后一个子节点 → 显式算出整排目标尺寸,其它子节点不动。有隐藏的子节点(最大化)→ 不动。
    if (branch.children.some((_, i) => !branch.isChildVisible(i))) return true;
    const sizes = branch.children.map((_, i) => branch.getChildSize(i));
    const [target, other] = side === 0 ? [index, index + 1] : [index + 1, index];
    const pair = sizes[index]! + sizes[index + 1]!;
    const fitted = Math.max(branch.children[target]!.minimumSize, Math.min(size, pair - branch.children[other]!.minimumSize));
    sizes[target] = fitted;
    sizes[other] = pair - fitted;
    applySizes(branch, sizes);
    notifyChanged(branch);
    return true;
  }
  if (distributeChildren(branch, (child) => kinds.includes(kindOf(child)))) notifyChanged(branch);
  return true;
}

/** 依次设各子节点到目标尺寸(dockview resizeView 由后面的子节点吸收差值,总和不变 → 逐个设到目标)。 */
function applySizes(branch: BranchLike, sizes: readonly number[]): void {
  for (let i = 0; i < sizes.length - 1; i += 1) branch.resizeChild(i, sizes[i]!);
}

/** 只在那一排选中的子节点之间等分(其它子节点尺寸不变);有隐藏的子节点(最大化)/ 选中不足 2 个 → false。 */
function distributeChildren(branch: BranchLike, pick: (child: GridNodeLike) => boolean): boolean {
  if (branch.children.some((_, i) => !branch.isChildVisible(i))) return false;
  const picked = branch.children.flatMap((child, i) => (pick(child) ? [i] : []));
  if (picked.length < 2) return false;
  const sizes = branch.children.map((_, i) => branch.getChildSize(i));
  const total = picked.reduce((sum, i) => sum + sizes[i]!, 0);
  const each = Math.floor(total / picked.length);
  picked.forEach((i, k) => {
    sizes[i] = k === picked.length - 1 ? total - each * (picked.length - 1) : each;
  });
  applySizes(branch, sizes);
  return true;
}

/** 从根到组所在叶子的路径:每一级的分支与组在其中的下标。不在网格里 → undefined。 */
function pathToGroup(node: GridNodeLike, group: DockviewGroupPanel): Array<{ branch: BranchLike; index: number }> | undefined {
  if (!isBranch(node)) return undefined;
  for (let i = 0; i < node.children.length; i += 1) {
    const child = node.children[i]!;
    if (child.view === group) return [{ branch: node, index: i }];
    const rest = pathToGroup(child, group);
    if (rest) return [{ branch: node, index: i }, ...rest];
  }
  return undefined;
}

function gridGroupCount(node: GridNodeLike): number {
  if (!isBranch(node)) return 1;
  let n = 0;
  for (const child of node.children) n += gridGroupCount(child);
  return n;
}

/**
 * 组已「展开」:沿途每一级里其它可见兄弟都已是最小尺寸(VSCode BranchNode.isChildExpanded);编辑器组(含编辑器的组)只看
 * 含编辑器组的兄弟子树(VSCode 编辑器网格;与展开 / 等分同一判定)。
 */
export function isGroupExpanded(api: DockviewApi, group: DockviewGroupPanel): boolean {
  const root = gridRoot(api);
  const path = root && pathToGroup(root, group);
  if (!path) return false;
  const editor = hasEditorPanel(group);
  for (const { branch, index } of path) {
    for (let i = 0; i < branch.children.length; i += 1) {
      if (i === index || !branch.isChildVisible(i)) continue;
      if (editor && editorGroupCount(branch.children[i]!, hasEditorPanel) === 0) continue;
      if (branch.getChildSize(i) > branch.children[i]!.minimumSize) return false;
    }
  }
  return true;
}

function distributeAll(branch: BranchLike): void {
  branch.splitview.distributeViewSizes();
  for (const child of branch.children) if (isBranch(child)) distributeAll(child);
}

/**
 * 网格里各排含编辑器组(含编辑器的组)的子节点之间等分(递归):编辑器与终端等混排的分支在所在那一排算编辑器网格的一个单元
 * (VSCode 终端在面板区,那一格就是其中的编辑器组);终端、侧栏等不含编辑器组的子节点尺寸不变。
 */
function distributeEditors(branch: BranchLike): void {
  distributeChildren(branch, (child) => editorGroupCount(child, hasEditorPanel) > 0);
  for (const child of branch.children) if (isBranch(child)) distributeEditors(child);
}

/**
 * 沿途这一级把含编辑器组的兄弟子树缩到最小、让出的尺寸给该组(其它兄弟不动;与等分 / isGroupExpanded 同一判定,展开后再双击
 * 才能等分回来)。有隐藏的子节点(最大化)/ 没有可让出的 → false。
 */
function squeezeEditorSiblings(
  branch: BranchLike,
  index: number,
  isEditor: (group: DockviewGroupPanel) => boolean,
): boolean {
  if (branch.children.some((_, i) => !branch.isChildVisible(i))) return false;
  const sizes = branch.children.map((_, i) => branch.getChildSize(i));
  let freed = 0;
  branch.children.forEach((child, i) => {
    if (i === index || editorGroupCount(child, isEditor) === 0) return;
    freed += Math.max(0, sizes[i]! - child.minimumSize);
    sizes[i] = Math.min(sizes[i]!, child.minimumSize);
  });
  if (freed < 1) return false;
  sizes[index] = sizes[index]! + freed;
  applySizes(branch, sizes);
  return true;
}

/**
 * 双击 tab 切换组大小(VSCode toggleExpandGroup):已展开 → 等分;否则展开该组。编辑器组(含编辑器的组,计数与调整同一判定)
 * 只在编辑器组之间计数、展开(只压编辑器兄弟子树)与等分(VSCode 编辑器网格里没有终端面板 / 侧栏),其它组照整个网格。
 * 组不在主窗网格 / 不足 2 个(编辑器)组 → false。
 */
export function toggleExpandGroup(api: DockviewApi, group: DockviewGroupPanel): boolean {
  const root = gridRoot(api);
  const path = root && pathToGroup(root, group);
  if (!root || !path) return false;
  if (hasEditorPanel(group)) {
    if (editorGroupCount(root, hasEditorPanel) < 2) return false;
    if (isGroupExpanded(api, group)) distributeEditors(root);
    else for (const { branch, index } of path) squeezeEditorSiblings(branch, index, hasEditorPanel);
    notifyChanged(root);
    return true;
  }
  if (gridGroupCount(root) < 2) return false;
  if (isGroupExpanded(api, group)) {
    distributeAll(root);
  } else {
    for (const { branch, index } of path) branch.resizeChild(index, Number.POSITIVE_INFINITY);
  }
  notifyChanged(root);
  return true;
}

/** 子树里的组全是编辑器组。 */
function onlyEditors(node: GridNodeLike, isEditor: (group: DockviewGroupPanel) => boolean): boolean {
  if (isBranch(node)) return node.children.every((c) => onlyEditors(c, isEditor));
  return node.view !== undefined && isEditor(node.view as DockviewGroupPanel);
}

function editorGroupCount(node: GridNodeLike, isEditor: (group: DockviewGroupPanel) => boolean): number {
  if (!isBranch(node)) return node.view !== undefined && isEditor(node.view as DockviewGroupPanel) ? 1 : 0;
  let n = 0;
  for (const child of node.children) n += editorGroupCount(child, isEditor);
  return n;
}

/**
 * 激活的编辑器组被缩到最小时展开它(VSCode EditorPart.doSetGroupActive → doRestoreGroup:组宽或高等于其最小值 →
 * arrangeGroups(EXPAND) = 编辑器网格里 gridview.expandView,兄弟缩到最小)。VSCode 的终端面板 / 侧栏不在编辑器网格里:
 * 只在编辑器组之间重新分配 —— 沿途每一级只在该组处于最小的那个方向上调,只把含编辑器组的兄弟子树缩到最小,其它兄弟
 * (终端、侧栏)尺寸不变。组不在主窗网格 / 网格里编辑器组不足 2 个 / 不在最小尺寸 / 没有可让出的尺寸 → false。
 */
export function restoreMinimizedGroup(
  api: DockviewApi,
  group: DockviewGroupPanel,
  isEditor: (group: DockviewGroupPanel) => boolean,
): boolean {
  const root = gridRoot(api);
  const path = root && pathToGroup(root, group);
  if (!root || !path || editorGroupCount(root, isEditor) < 2) return false;
  const atMin = (size: number, min: number) => size <= min + 0.5;
  const minWidth = atMin(group.api.width, group.minimumWidth);
  const minHeight = atMin(group.api.height, group.minimumHeight);
  let changed = false;
  for (const { branch, index } of path) {
    const dimensionAtMin =
      branch.orientation === 'HORIZONTAL' ? minWidth : branch.orientation === 'VERTICAL' ? minHeight : false;
    if (dimensionAtMin && squeezeEditorSiblings(branch, index, isEditor)) changed = true;
  }
  if (changed) notifyChanged(root);
  return changed;
}

/** 子树最左上的组(紧贴该子树左缘 / 上缘)。 */
function firstLeafView(node: GridNodeLike): unknown {
  let cur: GridNodeLike | undefined = node;
  while (isBranch(cur)) cur = cur.children[0];
  return cur?.view;
}

/**
 * 网格里紧挨着该组右侧的组(VSCode findGroup({ direction: RIGHT }) = gridWidget 的右邻视图,取最上面那个):沿路径向上找最近的
 * 横向分支里它右边的兄弟子树,取其最左上的组。右边没有组 / 不在网格里 → undefined。
 */
export function rightNeighborGroup(api: DockviewApi, group: DockviewGroupPanel): DockviewGroupPanel | undefined {
  const root = gridRoot(api);
  const path = root && pathToGroup(root, group);
  if (!path) return undefined;
  for (let i = path.length - 1; i >= 0; i -= 1) {
    const { branch, index } = path[i]!;
    if (branch.orientation !== 'HORIZONTAL' || index >= branch.children.length - 1) continue;
    return firstLeafView(branch.children[index + 1]!) as DockviewGroupPanel | undefined;
  }
  return undefined;
}

/**
 * 「最大化组」可用:组在主窗网格里且网格里不止它一个组(VSCode precondition:多个编辑器组或已最大化);编辑器组按含编辑器的组
 * 计数(单编辑器组 + 终端 / 侧栏 → 不可用;另一组里混放了输出等 tab 仍算编辑器组)。
 */
export function canMaximizeGroup(api: DockviewApi, group: DockviewGroupPanel): boolean {
  if (group.api.location?.type !== 'grid') return false;
  if (group.api.isMaximized()) return true;
  const root = gridRoot(api);
  if (root === undefined) return false;
  return (hasEditorPanel(group) ? editorGroupCount(root, hasEditorPanel) : gridGroupCount(root)) > 1;
}

/** tab 右键「最大化组 / 取消最大化组」(VSCode toggleMaximizeEditorGroup)。 */
export function toggleMaximizeGroup(api: DockviewApi, group: DockviewGroupPanel): void {
  if (group.api.isMaximized()) {
    api.exitMaximizedGroup();
    return;
  }
  const panel = group.activePanel;
  if (!panel || !canMaximizeGroup(api, group)) return;
  api.maximizeGroup(panel);
}

/**
 * 组最小高:VSCode 编辑器组 DEFAULT_EDITOR_MIN_DIMENSIONS.height = 70(组头 35 + 一行内容;Continuo 组头 36,仍留一行)。
 * dockview 默认 100:最小窗口(dock 区约 210 高)纵向三组放不下,第三组几乎看不见。
 */
export const GROUP_MIN_HEIGHT = 70;

/** 所有组(已有的、之后新建 / 从布局恢复的)最小高设为 GROUP_MIN_HEIGHT(dockview 无全局组约束选项,逐组设约束)。 */
export function trackGroupMinimumHeight(api: DockviewApi): { dispose: () => void } {
  const done = new WeakSet<object>();
  let relayout = false;
  let disposed = false;
  const apply = (): void => {
    let changed = false;
    for (const group of api.groups) {
      if (done.has(group)) continue;
      done.add(group);
      group.api.setConstraints({ minimumHeight: GROUP_MIN_HEIGHT });
      changed = true;
    }
    // dockview 改约束不重排:新组按默认 100 摆放后(如 70 高的组再向下拆分),同尺寸强制重排一次才按 70 收回溢出。
    // 等这一轮增删组 / 布局完成(微任务)后再排。
    if (!changed || relayout) return;
    relayout = true;
    queueMicrotask(() => {
      relayout = false;
      if (!disposed && api.width > 0 && api.height > 0) api.layout(api.width, api.height, true);
    });
  };
  apply();
  // 从布局恢复(fromJSON)/ 移动面板拆出的组(dockview 移动期间不派发 onDidAddGroup)在随后的布局变化里补上
  const subs = [api.onDidAddGroup(apply), api.onDidLayoutChange(apply)];
  return {
    dispose: () => {
      disposed = true;
      subs.forEach((s) => s.dispose());
    },
  };
}

/** 双击组之间的分隔条 → 恢复首选尺寸 / 等分(distributeSashSizes;挂在网格根元素上的事件委托)。 */
export function trackSashReset(api: DockviewApi): { dispose: () => void } {
  const el = gridElement(api);
  if (!el) return { dispose: () => {} };
  const onDblClick = (e: MouseEvent) => {
    const target = e.target as { classList?: DOMTokenList } | null;
    if (!target?.classList?.contains('dv-sash')) return;
    if (distributeSashSizes(api, target)) e.preventDefault();
  };
  el.addEventListener('dblclick', onDblClick);
  return { dispose: () => el.removeEventListener('dblclick', onDblClick) };
}

/**
 * 拖动组之间的分隔条期间全局强制光标(VSCode sash.ts:竖向分隔条 col-resize、横向 row-resize):dockview 拖动时视图
 * pointer-events:none 且不设全局光标,拖过极限、指针离开分隔条后变回箭头。结束条件同 dockview(pointerup / pointercancel /
 * contextmenu;指针在窗口外松开 document 照样收到 pointerup)。窗口失焦不结束:dockview 拖动照常继续(VSCode sash.ts 也只在
 * pointerup 移除)。极限时 VSCode 换 e-resize / w-resize,这里拖动期间保持 col / row-resize(刻意差异)。
 */
export function trackSashDragCursor(api: DockviewApi): { dispose: () => void } {
  const el = gridElement(api);
  if (!el) return { dispose: () => {} };
  const doc = el.ownerDocument;
  let release: (() => void) | undefined;
  const end = () => {
    release?.();
    release = undefined;
    for (const type of ['pointerup', 'pointercancel', 'contextmenu']) doc.removeEventListener(type, end);
  };
  const onPointerDown = (e: Event) => {
    const target = e.target as { classList?: DOMTokenList; closest?: (sel: string) => Element | null } | null;
    if (!target?.classList?.contains('dv-sash') || target.classList.contains('dv-disabled')) return;
    end();
    const vertical = target.closest?.('.dv-split-view-container')?.classList.contains('dv-vertical');
    release = forceDragCursor(doc, vertical ? 'row-resize' : 'col-resize');
    for (const type of ['pointerup', 'pointercancel', 'contextmenu']) doc.addEventListener(type, end);
  };
  el.addEventListener('pointerdown', onPointerDown);
  return {
    dispose: () => {
      el.removeEventListener('pointerdown', onPointerDown);
      end();
    },
  };
}

/**
 * tab 右键菜单末尾的「最大化组 / 取消最大化组」(VSCode toggleMaximizeEditorGroup;dockview 原生最大化,同 ⇧⌘Enter 终端缩放)。
 * 组不在主窗网格里 / 网格里只有它一个组 → 不列。dock tab 与编辑器 tab 共用。BDD: src/__tests__/dock-group-sizes/
 */
export function groupSizeMenuEntries(
  containerApi: DockviewApi,
  group: DockviewGroupPanel,
  t: (key: 'shell.tab.ctx.maximize_group' | 'shell.tab.ctx.unmaximize_group') => string,
): TabMenuEntry[] {
  if (!canMaximizeGroup(containerApi, group)) return [];
  const maximized = group.api.isMaximized();
  return [
    'separator',
    {
      label: t(maximized ? 'shell.tab.ctx.unmaximize_group' : 'shell.tab.ctx.maximize_group'),
      onSelect: () => toggleMaximizeGroup(containerApi, group),
    },
  ];
}
