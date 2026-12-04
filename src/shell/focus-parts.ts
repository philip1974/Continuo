// F6 / ⇧F6 在工作台区域间移动焦点(VSCode workbench.action.focusNextPart / focusPreviousPart):终端 / 代码编辑器
// 吃掉 Tab 时,键盘用户靠它离开当前区域。顺序同 VSCode navigationActions findVisibleNeighbour(编辑器 → 面板 → 辅助栏 →
// 状态栏 → 活动栏 → 侧栏 → 编辑器)取 Continuo 有的四个区域:活动 dock 组 → 状态栏 → 活动栏 → 侧栏。区域由 data-workbench-part 标记;不可聚焦 / 隐藏的区域跳过;焦点不在任何
// 区域时先到活动 dock 组(VSCode 同)。作用于触发命令的窗口(getCommandDocument):主窗里活动面板在子窗时 dock 区域取主窗
// 最近使用的组;主窗没有面板(全关光 / 全弹出)时落到主窗空态。popout 子窗只在本窗的两个区域间循环:组 tab 栏(正显示的
// tab)↔ 面板内容(VSCode 辅助窗口:编辑器 ↔ 状态栏,只在本窗口里移动;子窗没有状态栏,tab 栏是键盘用户到达 tab 与
// 「更多操作」的入口 —— 只有终端的子窗里 Tab 进了 shell)。
// BDD: src/__tests__/keyboard-focus-parity/

import { getDockApi } from '@/shell/dock/dock-api-ref';
import { focusPanelContent } from '@/shell/dock/panel-focus';
import { mostRecentMainWindowPanel, popoutGroupOfDocument } from '@/shell/dock/group-mru';
import { getCommandDocument } from '@/shell/dock/popout-documents';
import { activateDockPanel } from '@/shell/dock/wrap-panel-close';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';

export const FOCUS_NEXT_PART_COMMAND = { id: 'workbench.action.focusNextPart', hotkey: 'f6' } as const;
export const FOCUS_PREVIOUS_PART_COMMAND = { id: 'workbench.action.focusPreviousPart', hotkey: 'shift+f6' } as const;
/** 聚焦侧栏(VSCode workbench.action.focusSideBar,⌘0 / Ctrl+0;命令在 explorer-commands 注册)。 */
export const FOCUS_SIDEBAR_COMMAND = { id: 'workbench.action.focusSideBar', hotkey: 'mod+0' } as const;

/** 区域标记属性(DockShell 根 / 状态栏 footer / 活动栏 aside / Explorer 侧栏 aside)。 */
export const WORKBENCH_PART_ATTR = 'data-workbench-part';
const PARTS = ['dock', 'statusbar', 'activitybar', 'sidebar'] as const;
type Part = (typeof PARTS)[number];

const TABBABLE =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// 侧栏里上次获焦的视图(VSCode viewPaneContainer lastFocusedPane):⌘0 / F6 / ⇧F6 进侧栏时回到它(VSCode
// ViewPaneContainer.focus 优先 lastFocusedPane)。视图容器标 data-sidebar-view(资源管理器 / 大纲),ExplorerSidebar 的
// focusin 调 noteSidebarFocus 记录。
let lastSidebarView: Element | null = null;

/** 记下侧栏里获焦元素所在的视图(不在任何视图里,如侧栏宽度拖拽条 → 不变)。 */
export function noteSidebarFocus(target: EventTarget | null): void {
  const view = target instanceof Element ? target.closest('[data-sidebar-view]') : null;
  if (view) lastSidebarView = view;
}

/** 忘掉上次获焦的视图(新建文件 / 文件夹总落资源管理器视图,VSCode explorer.newFile 聚焦资源管理器视图)。 */
export function forgetLastSidebarView(): void {
  lastSidebarView = null;
}

/**
 * 上次获焦的是文件树以外的视图(大纲)→ 它的树(有行时 tabindex=0),没有行则其过滤框;还在解析(侧栏隐藏期间换了文档,
 * 显示后才开始解析)→ 解析中的树(aria-busy,获焦即请求解析完再聚焦树;VSCode outlinePane.focus() 等解析完再 domFocus);
 * 视图已收起 / 不在了 / 确定无内容 → 忘掉它(VSCode 收起视图时清掉 lastFocusedPane)。没有这样的视图 → null。
 */
function lastViewTarget(root: HTMLElement): HTMLElement | null {
  const view = lastSidebarView;
  if (!view || view.getAttribute('data-sidebar-view') === 'explorer') return null;
  const target = root.contains(view)
    ? (view.querySelector<HTMLElement>('[role="tree"][tabindex="0"]') ??
      view.querySelector<HTMLElement>('input:not([disabled])') ??
      view.querySelector<HTMLElement>('[role="tree"][aria-busy="true"]'))
    : null;
  if (!target) lastSidebarView = null;
  return target;
}

/** 侧栏落点:上次获焦的视图(大纲,lastViewTarget),否则文件树的当前项(roving tabindex=0)。 */
function sidebarTarget(root: HTMLElement): HTMLElement | null {
  return lastViewTarget(root) ?? root.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]');
}

/**
 * 「显示资源管理器」⇧⌘E / 侧栏隐藏时的 ⌘0 显示侧栏后:上次获焦的是文件树以外的视图(大纲)→ 聚焦它并返回 true(VSCode
 * openViewContainer → ViewPaneContainer.focus() 优先 lastFocusedPane);否则 false,调用方走文件树落点(等文件树加载)。
 */
export function focusLastSidebarView(doc: Document = document): boolean {
  const root = partElement(doc, 'sidebar');
  const target = root ? lastViewTarget(root) : null;
  target?.focus();
  return target !== null && doc.activeElement === target;
}

function partElement(doc: Document, part: Part): HTMLElement | null {
  const el = doc.querySelector<HTMLElement>(`[${WORKBENCH_PART_ATTR}="${part}"]`);
  return el && !el.closest('[hidden]') ? el : null;
}

/** 把焦点交给该区域;成功(焦点确实进了区域)返回 true。 */
function focusPart(doc: Document, part: Part): boolean {
  const root = partElement(doc, part);
  if (!root) return false;
  if (part === 'dock') {
    const api = getDockApi();
    let panel = api?.activePanel;
    // 活动面板在 popout 子窗:主窗 F6 只在主窗自己的区域循环(VSCode 同)→ 改用主窗最近使用的组的活动面板,先激活再聚焦。
    if (api && panel?.api.location.type === 'popout') {
      panel = mostRecentMainWindowPanel(api);
      if (panel) activateDockPanel(panel);
    }
    // 主窗没有可聚焦的面板(全关光 / 全弹出到子窗)→ 聚焦主窗空态(VSCode:F6 落到空编辑器组)。
    if (panel) focusPanelContent(panel.api);
    else root.querySelector<HTMLElement>('[data-dock-empty]')?.focus();
  } else {
    // 侧栏:上次获焦的视图(大纲)或 Explorer 树的当前项(sidebarTarget);状态栏 / 活动栏:roving 停靠点(上次聚焦的项,
    // VSCode 同);没有、或它聚焦不了(窄窗口下容器查询隐藏的状态栏项)时依次退到能聚焦的第一个控件。
    const preferred = part === 'sidebar' ? sidebarTarget(root) : root.querySelector<HTMLElement>('[tabindex="0"]');
    for (const el of [preferred, ...root.querySelectorAll<HTMLElement>(TABBABLE)]) {
      el?.focus();
      if (el && doc.activeElement === el) break;
    }
  }
  return root.contains(doc.activeElement);
}

/** 把焦点交给某个区域(同 F6 的落点规则);「显示资源管理器」命令在无工作区时用它聚焦侧栏。 */
export function focusWorkbenchPart(part: Part, doc: Document = document): boolean {
  return focusPart(doc, part);
}

/**
 * popout 子窗的 F6:组 tab 栏 ↔ 面板内容两个区域,两个方向都是切到另一个;焦点不在两者里(子窗 body)→ 先到面板内容
 *(同主窗「先到 dock」)。tab 栏落到正显示的 tab(roving tabIndex=0),没有 tab 时落到栏里第一个控件(「更多操作」)。
 */
function focusOtherPartInPopout(doc: Document): void {
  const api = getDockApi();
  const group = api ? popoutGroupOfDocument(api, doc) : undefined;
  if (!group) return;
  const header = group.element.querySelector<HTMLElement>('.dv-tabs-and-actions-container');
  const focusHeader = (): void => {
    (header?.querySelector<HTMLElement>('[role="tab"][tabindex="0"]') ?? header?.querySelector<HTMLElement>(TABBABLE))?.focus();
  };
  const inHeader = header?.contains(doc.activeElement) === true;
  if (!inHeader && group.element.contains(doc.activeElement)) {
    focusHeader();
    return;
  }
  // 在 tab 栏 / 不在任何区域 → 面板内容;没有可聚焦的内容(且不在 tab 栏)→ tab 栏
  const panel = group.activePanel;
  if (!(panel && focusPanelContent(panel.api)) && !inHeader) focusHeader();
}

/** 焦点移到下一个(1)/ 上一个(-1)区域;doc = 触发命令的窗口(popout 子窗 → 只在该子窗里循环)。 */
export function focusAdjacentPart(delta: 1 | -1, doc: Document = document): void {
  if (doc !== document) {
    focusOtherPartInPopout(doc);
    return;
  }
  const current = doc.activeElement?.closest(`[${WORKBENCH_PART_ATTR}]`)?.getAttribute(WORKBENCH_PART_ATTR);
  const index = PARTS.indexOf(current as Part);
  // 不在任何区域:从 dock 开始试(两个方向都先到 dock)
  const start = index < 0 ? 0 : index + delta;
  for (let i = 0; i < PARTS.length; i += 1) {
    const part = PARTS[(((start + delta * i) % PARTS.length) + PARTS.length) % PARTS.length]!;
    if (part === current) return;
    if (focusPart(doc, part)) return;
  }
}

/** 命令 spec(WindowPlugin 注册)。 */
export function focusPartCommandSpecs(): CommandSpec[] {
  return [
    {
      ...FOCUS_NEXT_PART_COMMAND,
      title: 'Focus Next Part',
      titleKey: 'commands.view.focus_next_part.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => focusAdjacentPart(1, getCommandDocument()),
    },
    {
      ...FOCUS_PREVIOUS_PART_COMMAND,
      title: 'Focus Previous Part',
      titleKey: 'commands.view.focus_previous_part.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => focusAdjacentPart(-1, getCommandDocument()),
    },
  ];
}
