// 单行 Header:左 tab 列表 / 右 插件 actions。
//
// 与 VSCode 对齐:
//   - tabs=0  → 整个 header 不渲染(EditorWelcome 接管)
//   - tabs≥1 → 统一 TabNav,单 tab 也按内容宽(TabNavItem 同 VSCode tabSizing=fit:至少 120px、不截断),
//              右侧 panel 留空,不再撑满整行。
//   - 不显文字「保存」按钮 — dirty 由 TabNavItem 自带的 ● 指示,⌘S 保存。
//   - markdown 模式切换(Edit/Source/Preview)已搬到 EditorPanel 内的模式切换行(SegmentedControl)
//     —— tab 行下方独立一行,与编辑器同宽,视觉上更干净。

import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type WheelEvent } from 'react';
import {
  getEffectiveMode,
  groupActiveTabIdOf,
  groupPreviewTabIdOf,
  groupStickyTabsOf,
  groupTabsOf,
  isSvgShownAsText,
  useEditorStore,
  type EditorMode,
  type EditorTab,
} from '@/stores/editor.store';
import { useEditorGroupId } from './editor-group-context';
import { focusEditorNow } from './editor-focus-registry';
import { useEditorGroupNumber } from './editor-group-number';
import { moveEditor, splitEditor } from './editor-groups-actions';
import { useEditorTabBarDrop } from '@/shell/dock/explorer-editor-drop';
import { getDockApi } from '@/shell/dock/dock-api-ref';
import { useIsWindowActiveEditorGroup } from '@/shell/dock/editor-group-windows';
import { groupSizeMenuEntries, toggleExpandGroup } from '@/shell/dock/group-sizes';
import { osVariantKey, useLocale, useT } from '@/i18n';
import { runContributedAction } from '@/lib/run-contributed-action';
import {
  Button,
  IconButton,
  TabNav,
  TabNavItem,
  type TabCloseSource,
} from '@/design';
import { coApp } from '@/plugins/co-app';
import { PluginRenderBoundary } from '@/plugins/PluginRenderBoundary';
import { useRegistry } from '@/plugins/registries/useRegistry';
import { findEditorFileTabById } from './editor-tab-lookup';
import { editorTabTitle, isUntitledPath, newUntitledFile } from './untitled';
import {
  filterVisible,
  isEditorActionVisible,
  type EditorActionSpec,
} from '@/plugins/registries/EditorActionRegistry';
import { isSameOrInsidePath, pathEquals, stripRootPrefix } from '@/lib/path-cross';
import { revealInvisibleChars } from '@/lib/untrusted-text';
import { TabContextMenu, type TabMenuEntry } from '@/lib/TabContextMenu';
import { findFileReferences, supportsFileReferences } from './markdown-file-references';
import { tabCloseTargets, type TabCloseKind } from '@/lib/tab-close-targets';
import { copyToClipboardOrNotify } from '@/panels/Explorer/copy-to-clipboard';
import { revealPathOrNotify } from '@/panels/Explorer/reveal-or-notify';
import { revealInExplorerView } from '@/panels/Explorer/explorer-commands';
import { COPY_FILE_PATH_COMMAND_ID, COPY_RELATIVE_FILE_PATH_COMMAND_ID } from '@/panels/Explorer/explorer-requests';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { tabLabelDescriptions } from './tab-label-description';
import { findContentFocusTarget, focusContentTarget } from '@/lib/content-focus-target';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';
import { commandHotkeyText, useRegisteredCommandHotkeyText, withHotkey } from '@/lib/hotkey-label';
import {
  CLOSE_ACTIVE_EDITOR_COMMAND,
  CLOSE_OTHER_EDITORS_COMMAND_ID,
  moveEditorCommands,
  reopenSvgAs,
  SPLIT_EDITOR_COMMAND,
  UNPIN_EDITOR_COMMAND_ID,
  withFlushedDirty,
} from './editor-commands';
import { isSvgPath } from './editor-image';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';
import { useGitStatus } from '@/panels/Explorer/hooks/useGitStatus';
import { fileGitDecoration, GIT_KIND_LABEL_KEY, GIT_KIND_TEXT_CLASS } from '@/panels/Explorer/git-decorations';
import type { GitStatusKind } from '../../../electron/shared/git-status';
import { useSettingValue } from '@/plugins/settings/values-store';
import { EDITOR_DECORATIONS_BADGES, EDITOR_DECORATIONS_COLORS, WORKBENCH_EDITOR_SHOW_TABS } from '@/plugins/settings/core-setting-specs';

/**
 * Tab 栏渲染所需的"chrome"子集(打磨 R23):只含标题/脏态相关字段,**不含
 * content** —— 让 EditorHeader 脱离编辑正文热路径。关闭确认也只需这三个字段。
 */
export interface TabChrome {
  readonly id: string;
  readonly filePath: string;
  readonly dirty: boolean;
  /** 文件已删除、tab 因未保存修改保留(EditorTab.orphaned):标题删除线 +「(已删除)」。 */
  readonly orphaned?: boolean;
  /** 本组的预览 tab(VSCode preview editor):标题斜体,双击转常驻。BDD: src/__tests__/editor-preview-tab/ */
  readonly preview?: boolean;
  /** 本组固定(pin)的 tab:排在最左、图钉代替关闭按钮。BDD: src/__tests__/editor-tab-management/ */
  readonly sticky?: boolean;
}

interface EditorHeaderProps {
  /** source:`'keyboard'` = tab 上按 Delete(TabNav 自行把焦点移到相邻 tab,调用方不再交接焦点)。 */
  onCloseRequest: (tab: TabChrome, source?: TabCloseSource) => void;
  /**
   * 批量关闭(tab 右键「关闭其他 / 关闭右侧 / 关闭已保存 / 全部关闭」),ids 按 tab 顺序;脏 tab 的确认由调用方负责。
   * 不提供则 tab 无右键菜单。
   */
  onCloseTabsRequest?: (ids: readonly string[]) => void;
  /**
   * 编辑器面板所在窗口(popout 弹出 / 收回后变化,见 EditorPanel)。变化后 tab 栏的尺寸 / 滚动观察按所在窗口重建 ——
   * 主窗的 ResizeObserver 观察子窗里的元素,要等主窗下一次渲染才派发(主窗空闲时 tab 变宽不滚入、渐隐不更新)。
   */
  hostWindow?: Window | null;
}

const EMPTY_TAB_CHROME: TabChrome[] = [];
const EMPTY_STICKY_IDS: readonly string[] = [];
// tab 右键「移到上一组 / 下一组」右侧显示的默认键(当前生效绑定由 commandHotkeyText 按改键跟随)
const MOVE_EDITOR_SPECS = moveEditorCommands(detectPlatform() === 'mac');
const MOVE_PREVIOUS_GROUP_COMMAND = MOVE_EDITOR_SPECS.find((c) => c.to === 'previous');
const MOVE_NEXT_GROUP_COMMAND = MOVE_EDITOR_SPECS.find((c) => c.to === 'next');

/**
 * 鼠标点 tab 后把焦点交给编辑区(VSCode:点编辑器 tab 即聚焦该编辑器)。等一帧:切 tab 后新编辑器在本次
 * 渲染才挂上。只在 tab 行之外(编辑面板内)找可见落点(与 dock 面板聚焦共用 findContentFocusTarget,含只读图片 /
 * Markdown 预览)。找不到(编辑器仍在加载)且焦点已丢(面板内容被重挂 → body)时回到活动 tab;焦点已被移到
 * 面板外则不抢。
 */
function focusEditorContentNextFrame(header: HTMLElement | null): void {
  requestAnimationFrame(() => {
    const host = header?.parentElement;
    if (!header || !host) return;
    const target = findContentFocusTarget(host, (el) => header.contains(el));
    if (target) {
      focusContentTarget(target); // 切回的编辑器保持恢复的视口(BDD: focus-keeps-scroll)
      return;
    }
    if (!focusWithinOrLost(header.ownerDocument, host)) return;
    header.querySelector<HTMLElement>('[role=tab][aria-selected="true"]')?.focus();
  });
}

/**
 * 双击是否落在 tab 栏空白处(VSCode multiEditorTabsControl:dblclick 的目标是 tab 容器本身才新建无标题文件):目标是外层容器或
 * tablist 本身(tab 之后的空白、tab 之间的缝),不是某个 tab / 按钮。
 */
export function isTabBarBlankTarget(target: EventTarget | null, container: Element): boolean {
  if (target === container) return true;
  // 不用 instanceof Element:popout 子窗里的元素可能属于子窗 realm
  const el = target as Partial<Element> | null;
  return el?.nodeType === 1 && el.parentElement === container && el.getAttribute?.('role') === 'tablist';
}

/** tab 栏两侧渐隐遮罩:只在该方向确有被遮住的 tab 时显示(溢出提示)。 */
const TAB_FADE_BASE_CLASS_NAME =
  'pointer-events-none absolute inset-y-0 z-decor w-6 from-canvas to-transparent transition-opacity';

/**
 * 观察 tab 栏自身与其中每个 tab 的尺寸:tab 宽度在提交之外变化(git 装饰字母随状态出现 / 消失、界面语言切换后文案变宽)时
 * tab 栏自身尺寸不变、只有内容宽(scrollWidth)变,也要重算(VSCode 标签重绘后 layout → doLayoutTabsNonWrapping 按
 * scrollWidth 变化滚入活动 tab、更新滚动阴影)。tab 增删时 tabsKey 变、调用方 effect 重跑即换观察集合。
 * 用 tab 栏所在窗口的 ResizeObserver(popout 子窗由子窗观察,同 ToastViewport / useRovingTabStops);面板换窗口后调用方
 * effect 随 hostWindow 重跑。
 */
function observeTabBarSizes(list: HTMLElement, onResize: () => void): (() => void) | undefined {
  const RO = list.ownerDocument.defaultView?.ResizeObserver;
  if (!RO) return undefined;
  const ro = new RO(onResize);
  ro.observe(list);
  for (const item of list.querySelectorAll('.wm-tab-nav-item')) ro.observe(item);
  return () => ro.disconnect();
}

/**
 * tab 栏外层容器以 state 持有(回调 ref):标签栏隐藏(showTabs = none)再显示时 tab 栏是新挂的 DOM 而 tab 列表没变,
 * 依赖里放元素本身,滚入与渐隐才会绑到新挂的 tab 栏(同 useRovingTabStops)。hostWindow:面板换窗口后按新窗口重建观察。
 */
function useTabOverflowFades(host: HTMLDivElement | null, tabsKey: unknown, hostWindow: Window | null | undefined) {
  const [fades, setFades] = useState({ start: false, end: false });
  useEffect(() => {
    const list = host?.querySelector<HTMLElement>('[role=tablist]');
    if (!host || !list) return;
    const update = (): void => {
      const start = list.scrollLeft > 0;
      const end = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
      setFades((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };
    update();
    // scroll 不冒泡:在外层用捕获阶段监听 tablist 的滚动。
    host.addEventListener('scroll', update, true);
    const stopObserving = observeTabBarSizes(list, update);
    return () => {
      host.removeEventListener('scroll', update, true);
      stopObserving?.();
    };
  }, [host, tabsKey, hostWindow]);
  return fades;
}

/** 文件在当前工作区内(根本身除外):tab 右键「在资源管理器视图中显示」只对它们出现(菜单打开时读取)。 */
function revealableInExplorer(path: string): boolean {
  const root = useWorkspaceStore.getState().root;
  return root !== null && !pathEquals(root, path) && isSameOrInsidePath(root, path);
}

/** 渐隐遮罩宽度(`TAB_FADE_BASE_CLASS_NAME` 的 `w-6`)。 */
const TAB_FADE_WIDTH_PX = 24;

/**
 * 把激活 tab 滚入 tab 栏可视区(VSCode revealActiveTab):在左侧外 → 左缘贴齐;在右侧外 → 右缘贴齐(比可视区还宽时
 * 左缘贴齐)。两侧各让出渐隐遮罩的宽度,滚入后关闭按钮 / 标题不被遮罩盖住(VSCode 无侧边渐隐;滚到头时 scrollLeft 自然夹住,
 * 遮罩也随之消失)。只改 tab 栏自身的 scrollLeft —— scrollIntoView 会连带滚动 dock 等外层容器。
 */
function revealActiveTab(list: HTMLElement): void {
  const active = list.querySelector<HTMLElement>('[role=tab][aria-selected="true"]');
  if (!active) return;
  const item = active.closest<HTMLElement>('.wm-tab-nav-item') ?? active;
  const view = list.getBoundingClientRect();
  const tab = item.getBoundingClientRect();
  const before = tab.left - (view.left + TAB_FADE_WIDTH_PX);
  const after = tab.right - (view.right - TAB_FADE_WIDTH_PX);
  const delta = before < 0 ? before : after > 0 ? Math.min(after, before) : 0;
  if (delta === 0) return;
  // 首 / 末 tab 让出的遮罩宽度超出滚动范围:夹在 [0, 最大滚动量] 内(到头时该侧遮罩不显示)
  const max = Math.max(0, list.scrollWidth - list.clientWidth);
  const next = Math.min(max, Math.max(0, list.scrollLeft + delta));
  if (next !== list.scrollLeft) list.scrollLeft = next;
}

/**
 * 激活 tab 变化(切换 / 新开 / 关闭后落到别的 tab)、tab 增删 / 换序 / 固定状态变化、再次打开已活动的文件、组激活 / 失活时
 * 把激活 tab 滚入可见区(已完全可见不动;revealKey / tabsKey 变化即强制);tab 栏重新挂上
 *(标签栏隐藏后再显示)时同样滚入(VSCode 重建标签控件后 layout 滚入)。ResizeObserver 回调只在 tab 栏可视宽 / 内容宽真的变了
 *(窗口 / 面板缩放、git 装饰与语言切换让 tab 变宽)时滚入 —— 开始观察时的初次回调不算(VSCode doLayoutTabsNonWrapping:
 * 尺寸未变且非强制不滚入)。tabsKey 只随 tab 集合 / 顺序变化:脏标记翻转不滚入(VSCode updateEditorDirty 只重绘、不 layout)。
 * blockOnce:点 × / 中键关闭时置位,下一次滚入时机被跳过并复位(VSCode blockRevealActiveTabOnce)。
 */
function useRevealActiveTab(
  host: HTMLDivElement | null,
  revealKey: string,
  tabsKey: unknown,
  hostWindow: Window | null | undefined,
  blockOnce: { current: boolean },
) {
  // 上次布局时 tab 栏的可视宽 / 内容宽
  const dims = useRef({ width: -1, scrollWidth: -1 });
  useLayoutEffect(() => {
    const list = host?.querySelector<HTMLElement>('[role=tablist]');
    if (list) layoutTabBar(list, true, dims, blockOnce);
  }, [host, revealKey, tabsKey, hostWindow, blockOnce]);
  useEffect(() => {
    const list = host?.querySelector<HTMLElement>('[role=tablist]');
    if (!list) return;
    return observeTabBarSizes(list, () => layoutTabBar(list, false, dims, blockOnce));
  }, [host, tabsKey, hostWindow, blockOnce]);
}

function layoutTabBar(
  list: HTMLElement,
  force: boolean,
  dims: { current: { width: number; scrollWidth: number } },
  blockOnce: { current: boolean },
): void {
  const width = list.clientWidth;
  const scrollWidth = list.scrollWidth;
  const changed = width !== dims.current.width || scrollWidth !== dims.current.scrollWidth;
  dims.current = { width, scrollWidth };
  if (blockOnce.current) {
    blockOnce.current = false;
    return;
  }
  if (force || changed) revealActiveTab(list);
}

/**
 * tab 栏落点底色 = dock / 终端落点同一 token(--md-drop-background,VSCode editorGroup.dropBackground;HC 深不铺底、HC 浅 50%);
 * HC 下另由 high-contrast.css 按 data-tab-bar-drop 画 2px dashed contrastActiveBorder 内嵌轮廓(同 dock 落点)。
 */
const TAB_BAR_DROP_CLASS_NAME = 'bg-drop';

/** 竖向滚轮在 tab 栏上横向滚动(VSCode 同款;触控板横向手势照常)。 */
function scrollTabsOnWheel(e: WheelEvent<HTMLDivElement>): void {
  if (e.deltaX !== 0 || e.deltaY === 0) return;
  const list = e.currentTarget.querySelector<HTMLElement>('[role=tablist]');
  if (list && list.scrollWidth > list.clientWidth) list.scrollLeft += e.deltaY;
}

/** 编辑器组所在的 dock 组(dock 未就绪 / 面板不在 → undefined)。 */
function dockGroupOfEditorGroup(groupId: string) {
  const api = getDockApi();
  const group = api?.getPanel(groupId)?.group;
  return api && group ? { api, group } : undefined;
}

/** 双击常驻 tab:展开该编辑器组 / 再次全部等分(同 dock tab 双击)。 */
function toggleEditorGroupExpand(groupId: string): void {
  const target = dockGroupOfEditorGroup(groupId);
  if (target) toggleExpandGroup(target.api, target.group);
}

function dockGroupSizeMenuEntries(groupId: string, t: Parameters<typeof groupSizeMenuEntries>[2]): TabMenuEntry[] {
  const target = dockGroupOfEditorGroup(groupId);
  return target ? groupSizeMenuEntries(target.api, target.group, t) : [];
}

/** 编辑器 tab 的读屏名称:标题[ 已删除][ 描述][后缀](后缀如预览 tab 的「，预览」,VSCode computeEditorAriaLabel)。 */
export function editorTabAriaLabel(
  title: string,
  deleted: string | null,
  description: string | null,
  suffix: string,
): string {
  let label = title;
  if (deleted !== null) label += ` ${deleted}`;
  if (description !== null) label += ` ${description}`;
  return label + suffix;
}

export function buildEditorTabChrome(
  tabs: readonly EditorTab[],
  previewTabId?: string,
  stickyIds: readonly string[] = EMPTY_STICKY_IDS,
): TabChrome[] {
  if (tabs.length === 0) return EMPTY_TAB_CHROME;
  const out = new Array<TabChrome>(tabs.length);
  for (let i = 0; i < tabs.length; i++) {
    const tab = tabs[i]!;
    out[i] = {
      id: tab.id,
      filePath: tab.filePath,
      dirty: tab.dirty,
      ...(tab.orphaned ? { orphaned: true } : {}),
      ...(tab.id === previewTabId ? { preview: true } : {}),
      ...(stickyIds.includes(tab.id) ? { sticky: true } : {}),
    };
  }
  return out;
}

// svg 视图切换按钮图标(VSCode codicon go-to-file / preview 的意象:带 `<>` 的文件、带放大镜的方框)
const SOURCE_TEXT_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 1.5H4A1.5 1.5 0 0 0 2.5 3v10A1.5 1.5 0 0 0 4 14.5h8a1.5 1.5 0 0 0 1.5-1.5V6L9 1.5Z" />
    <path d="M9 1.5V6h4.5" />
    <path d="M6.5 8.5 5 10l1.5 1.5M9.5 8.5 11 10l-1.5 1.5" />
  </svg>
);

const PREVIEW_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
    <path d="M1.5 5.5h13" />
    <circle cx="7.5" cy="9.5" r="2" />
    <path d="m9 11 1.5 1.5" />
  </svg>
);

/**
 * 抽出 actions 段为 memo 子组件:plugin 启停 actions 变化时,只本子组件
 * 重渲,父 EditorHeader 的 tabs 列表那段不动。
 *
 * memo 比较入参三个 primitive(filePath / dirty / mode)— 文件 / 脏态 /
 * 模式没变 + 子组件内订阅的 editorActions snapshot 也没变 → 跳过 reconcile。
 *
 * (filterVisible 仍每次 props 或 actions 变化时跑;空数组也安然 memo。)
 */
interface EditorActionsAreaProps {
  readonly filePath: string | null;
  readonly dirty: boolean;
  readonly mode: EditorMode;
}

const EditorActionsArea = memo(function EditorActionsArea({
  filePath,
  dirty,
  mode,
}: EditorActionsAreaProps) {
  // 订阅 editorActions registry,渲染时按 ctx 过滤。
  const allActions = useRegistry(coApp.editorActions);
  // race(R53,R51/R52 同族):点击时按 id 从 live registry 重查 + 按当前 ctx 重检 when 再执行,
  // 而非调渲染时捕获的 a.fn。插件 disable/reload unregister 后、到重渲移除按钮前旧 handler 仍可
  // 触发;重查使死 action / 当前 ctx 下不可见的 action 静默忽略,不执行已卸载插件代码。
  const runAction = useCallback(
    (a: EditorActionSpec) => {
      runContributedAction(a.label, () => {
        const live = coApp.editorActions.get(a.id);
        if (!live) return;
        if (!isEditorActionVisible(live, { filePath, dirty, mode })) return;
        return live.fn();
      });
    },
    [filePath, dirty, mode],
  );
  const visibleActions = useMemo(
    () => filterVisible(allActions, { filePath, dirty, mode }),
    [allActions, filePath, dirty, mode],
  );
  return (
    <>
      {visibleActions.map((a) =>
        a.icon ? (
          <IconButton
            key={a.id}
            size="xs"
            // 插件贡献的编辑器 action,抛错经 runContributedAction 弹 error toast,不再
            // 静默吞(旧 `void a.fn()` 连 console 都没有)。见第二十一轮 P1-AX。
            onClick={() => runAction(a)}
            title={a.label}
            aria-label={a.label}
          >
            {/* 插件图标渲染抛错只替换成错误图标(BDD: plugin-render-isolation)。 */}
            <PluginRenderBoundary owner={a} variant="inline">
              {a.icon}
            </PluginRenderBoundary>
          </IconButton>
        ) : (
          <Button
            key={a.id}
            variant="ghost"
            size="sm"
            onClick={() => runAction(a)}
            title={a.label}
          >
            {a.label}
          </Button>
        ),
      )}
    </>
  );
});

interface EditorTabItemProps {
  readonly id: string;
  readonly filePath: string;
  /** editorTabTitle(filePath):由父组件算(无标题搜索编辑器的标题取自 tab 内容,不在 props 里,父组件随 chromeVersion 重算)。 */
  readonly tabTitle: string;
  readonly dirty: boolean;
  readonly orphaned: boolean;
  readonly preview: boolean;
  readonly sticky: boolean;
  readonly active: boolean;
  readonly description: string | null;
  readonly gitKind: GitStatusKind | null;
  readonly gitLetter: string;
  readonly gitColors: boolean;
  readonly gitBadges: boolean;
  readonly groupId: string;
  readonly t: ReturnType<typeof useT>;
  /** 只作 memo 失效键:t 跨语言是同一个函数,切换语言时 tab 文案须重算。 */
  readonly locale: string;
  readonly closeTitle: string;
  readonly unpinTitle: string;
  readonly switchTab: (id: string) => void;
  readonly focusEditorContent: () => void;
  readonly onCloseRequest: EditorHeaderProps['onCloseRequest'];
  readonly blockRevealOnce: { current: boolean };
  readonly unpinEditor: (id: string, groupId: string) => void;
  readonly keepTab: (id: string, groupId: string) => void;
  /** null → tab 无右键菜单(未提供批量关闭)。 */
  readonly menuEntriesFor: ((tab: TabChrome) => () => TabMenuEntry[]) | null;
  readonly focusGroupEditor: () => boolean;
}

/**
 * 单个编辑器 tab(perf:memo,props 都是原始值或稳定回调)。拖入几百个文件逐个打开时每开一个 tab 都重渲 tab 栏,
 * 不 memo 时每次重建全部 tab 与各自的右键菜单 → 总代价随 tab 数平方增长(VSCode 标签控件只为新增标签增量绘制)。
 */
const EditorTabItem = memo(function EditorTabItem({
  id,
  filePath,
  tabTitle,
  dirty,
  orphaned,
  preview,
  sticky,
  active,
  description,
  gitKind,
  gitLetter,
  gitColors,
  gitBadges,
  groupId,
  t,
  closeTitle,
  unpinTitle,
  switchTab,
  focusEditorContent,
  onCloseRequest,
  blockRevealOnce,
  unpinEditor,
  keepTab,
  menuEntriesFor,
  focusGroupEditor,
}: EditorTabItemProps) {
  const tab = useMemo<TabChrome>(
    () => ({
      id,
      filePath,
      dirty,
      ...(orphaned ? { orphaned: true } : {}),
      ...(preview ? { preview: true } : {}),
      ...(sticky ? { sticky: true } : {}),
    }),
    [id, filePath, dirty, orphaned, preview, sticky],
  );
  // 右键菜单开着时订阅 tab 列表版本:菜单项(「关闭右侧」是否可用、「关闭其他」的目标)按当前 tab 列表重建;关着时不订阅,
  // tab 增删不重渲本项
  const [menuOpen, setMenuOpen] = useState(false);
  useEditorStore((s) => (menuOpen ? s.chromeVersion : -1));
    // git 装饰:标题颜色(激活 / 非激活 tab 都显示,VSCode 同)、标题后字母(与标题同色,aria-hidden)、悬浮提示追加
    // 状态(VSCode ResourceLabel 把 decoration.tooltip 拼到 title)。可访问名称不加状态(VSCode computeEditorAriaLabel)。
    const gitClass = gitKind !== null && gitColors ? GIT_KIND_TEXT_CLASS[gitKind] : '';
    const badge = gitKind !== null && gitBadges ? gitLetter : '';
    const gitLabel = gitKind !== null && gitKind !== 'ignored' ? t(GIT_KIND_LABEL_KEY[gitKind]) : null;
    const hoverPath = isUntitledPath(filePath) ? tabTitle : filePath;
    const hoverTitle = preview ? t('panels.editor.tab_preview_tooltip', { title: hoverPath }) : hoverPath;
    const withGit = (s: string): string =>
      isUntitledPath(filePath) || gitLabel === null ? s : `${s} · ${gitLabel}`;
    // whitespace-pre:文件名开头 / 结尾 / 连续空格照原样显示(VSCode iconlabel.css `.label-name` white-space: pre)
    const nameClass = `whitespace-pre${orphaned ? ' line-through' : ''}${gitClass ? ` ${gitClass}` : ''}`;
    const name = (
      <span className={nameClass} data-git-title={gitClass ? gitKind! : undefined}>
        {tabTitle}
      </span>
    );
    const title = orphaned ? (
      <>
        {name}
        <span className="ml-1.5">{t('panels.editor.tab_deleted')}</span>
      </>
    ) : (
      name
    );
    const item = (
      <TabNavItem
        active={active}
        dirty={dirty}
        // a11y(A35):未保存状态文本传给 design TabNavItem(design 层无 i18n),AT 聚焦读出。
        dirtyLabel={t('panels.editor.unsaved_indicator')}
        // a11y(A106):icon-only 关闭按钮可访问名本地化(design 层无 i18n,调用点注入)。
        closeLabel={t('shell.tab.close', { title: tabTitle })}
        // 悬停提示「关闭 (⌘W)」(VSCode tab 关闭按钮:动作名 + 当前生效键位)
        closeTitle={closeTitle}
        // 预览 tab 附「(预览)」(VSCode getHoverTitle:非固定编辑器 title + ' (preview)'),在 git 状态段之前
        title={withGit(hoverTitle)}
        // 读屏描述用不带「(预览)」的悬停文本:名称已含「，预览」,title 作描述会重复播报(VSCode tab 悬停是自定义 hover,
        // 不进描述)。脏 tab 的未保存描述(aria-describedby)仍优先。无标题 tab 没有路径,悬停就是名称 → 描述显式为空
        //(否则标题读两遍;空 aria-description 也挡住 Chromium 拿 title 作描述;VSCode 无标题 tab 无描述)。
        ariaDescription={isUntitledPath(filePath) ? '' : withGit(hoverPath)}
        onSelect={() => switchTab(id)}
        onMouseSelect={focusEditorContent}
        // 固定的 tab:图钉代替 ×(点它取消固定),中键 / Delete 不关它(VSCode preventPinnedEditorClose 默认 keyboardAndMouse);
        // 右键「关闭」照常关。BDD: src/__tests__/editor-tab-management/
        // 点 × / 中键(source = pointer)关闭:下一次滚入跳过,连续点关时 tab 栏不跳回活动 tab(VSCode tab 关闭按钮
        // onWillRun / AUXCLICK 先 blockRevealActiveTabOnce);Delete 键照常滚入。
        onClose={
          sticky
            ? undefined
            : (source) => {
                if (source === 'pointer') blockRevealOnce.current = true;
                onCloseRequest(tab, source);
              }
        }
        pinned={sticky}
        onUnpin={() => unpinEditor(id, groupId)}
        unpinLabel={t('shell.tab.unpin', { title: tabTitle })}
        unpinTitle={unpinTitle}
        // 双击预览 tab → 常驻;双击常驻 tab → 切换组大小(VSCode doubleClickTabToToggleEditorGroupSizes 默认 expand;
        // BDD: src/__tests__/dock-group-sizes/)
        onDoubleClick={preview ? () => keepTab(id, groupId) : () => toggleEditorGroupExpand(groupId)}
        // git 字母放 trailing 槽位:长标题截断时字母仍可见(VSCode tab 装饰徽标)
        trailing={
          badge !== '' ? (
            <span aria-hidden="true" data-git-letter="" className={`ml-1.5 font-medium ${GIT_KIND_TEXT_CLASS[gitKind!]}`}>
              {badge}
            </span>
          ) : undefined
        }
        // 各 tab 都显式给名称:标签内容里文件名、「已删除」、区分描述是相邻 span,按内容算名会粘成一词(`index.tsa`)
        ariaLabel={editorTabAriaLabel(
          tabTitle,
          orphaned ? t('panels.editor.tab_deleted') : null,
          description ?? null,
          // 预览 tab 追加「，预览」、固定的 tab 追加「，已固定」(VSCode computeEditorAriaLabel「{0}, preview」/「{0}, pinned」)
          preview
            ? t('panels.editor.tab_preview_suffix')
            : sticky
              ? t('panels.editor.tab_pinned_suffix')
              : '',
        )}
      >
        {/* 预览 tab 标题与同名区分描述都斜体(VSCode .monaco-icon-label.italic) */}
        {preview ? (
          <span className="italic" data-preview="true">
            {title}
          </span>
        ) : (
          title
        )}
        {description != null && (
          <span data-testid="tab-description" className={`ml-1.5 whitespace-pre text-fg-dim${preview ? ' italic' : ''}`}>
            {revealInvisibleChars(description)}
          </span>
        )}
      </TabNavItem>
    );
  if (!menuEntriesFor) return item;
  return (
    // display:contents 包装:design TabNavItem 不转发 ref / 事件,右键与 Shift+F10 从 tab 冒泡到这里。
    <TabContextMenu entries={menuEntriesFor(tab)} focusOnClose={focusGroupEditor} onOpenChange={setMenuOpen}>
      <div className="contents">{item}</div>
    </TabContextMenu>
  );
});

// perf E3:memo —— EditorPanel 每按键(active tab 正文变)都重渲;本组件唯一 prop onCloseRequest
// 是父级稳定 useCallback,所需 store 状态全走自身窄订阅(chromeVersion/activeTabId/mode/locale),
// 父级重渲时跳过,不再每键重建全部 TabNavItem 与闭包。
export const EditorHeader = memo(function EditorHeader({
  onCloseRequest,
  onCloseTabsRequest,
  hostWindow,
}: EditorHeaderProps) {
  const t = useT(); // 订阅 locale 让 basename 改语言时 re-render
  const locale = useLocale();
  // 只订阅派生的 tab chrome(打磨 R23 + 性能 P12)。旧实现每次 store 更新都在 selector 里
  // `tabs.map(...)+JSON.stringify`(O(tab 数) 分配+序列化),虽阻止重渲但不阻止每按键计算。
  // 现订阅 store 维护的 chromeVersion(number):仅 chrome 真变化(增删/改名/dirty 翻转)
  // 才递增,用户编辑正文(dirty 不变)时不变 → selector 返同一 number → O(1) 跳过;再用
  // useMemo 仅在 version 变化时从 getState() 重建 chrome 对象数组。
  // 本面板所在的编辑器组:只显示本组的 tab(BDD: src/__tests__/editor-groups/)。组变更同样 bump chromeVersion。
  const groupId = useEditorGroupId();
  const chromeVersion = useEditorStore((s) => s.chromeVersion);
  const tabsChrome = useMemo<readonly TabChrome[]>(
    () => {
      const s = useEditorStore.getState();
      return buildEditorTabChrome(groupTabsOf(s, groupId), groupPreviewTabIdOf(s, groupId), groupStickyTabsOf(s, groupId));
    },
    // chromeVersion 作"失效键":body 用 getState() 读最新 tabs,version 变(chrome 真
    // 变)才重建对象数组。lint 看不到 body 引用 chromeVersion 故误判 unnecessary。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chromeVersion, groupId],
  );
  const activeTabId = useEditorStore((s) => groupActiveTabIdOf(s, groupId));
  // 本组不是本窗口的活动编辑器组 → 活动 tab 用 unfocused 样式(VSCode tab.unfocusedActive*;单组时恒为活动组)。按窗口判定:
  // 子窗获焦时主窗自己的活动组不变暗(VSCode 各窗口 EditorPart 各自的 activeGroup)。BDD: src/__tests__/editor-groups/
  const unfocused = !useIsWindowActiveEditorGroup(groupId);
  // 多个编辑器组时 tab 列表名称带组号(与编辑区名称、dock 标题同一来源;VSCode「…, Editor Group N」)。
  const groupNumber = useEditorGroupNumber(groupId);
  const storeSwitchTab = useEditorStore((s) => s.switchTab);
  const switchTab = useCallback((id: string) => storeSwitchTab(id, { groupId }), [storeSwitchTab, groupId]);
  const keepTab = useEditorStore((s) => s.keepTab);
  const pinEditor = useEditorStore((s) => s.pinEditor);
  const unpinEditor = useEditorStore((s) => s.unpinEditor);
  // active tab 的派生 primitive,供右侧 action 区(打磨 R23/R45 + 性能 P14)。旧实现每次
  // store 更新都 `tabs.find(...) + JSON.stringify([filePath, dirty, effectiveMode])`
  // (O(tab 数) find + 小分配/序列化)。现复用 chromeVersion(P12 已扩展为也在
  // milkdownUnsafe 翻转时 bump)+ mode:订阅 activeTabId + chromeVersion + mode(均 O(1)),
  // 仅 active 切换 / chrome 真变化 / mode 变化时从 getState() 读 active tab 派生
  // [filePath, dirty, effectiveMode]。持续输入已脏 tab → 三者不变 → O(1) 跳过。
  const requestedMode = useEditorStore((s) => s.mode);
  const { activeFilePath, dirty, effectiveMode, svgAsText } = useMemo(() => {
    const st = useEditorStore.getState();
    const found = findEditorFileTabById(st.tabs, activeTabId);
    return {
      activeFilePath: found?.filePath ?? null,
      dirty: found?.dirty ?? false,
      effectiveMode: getEffectiveMode(found),
      svgAsText: isSvgShownAsText(st, groupId, found?.id),
    };
    // chromeVersion/requestedMode/activeTabId 作失效键:覆盖 filePath/dirty/milkdownUnsafe
    // (经 chromeVersion)+ mode + active 切换。eslint 看不到 body 引用故误判 unnecessary。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId, chromeVersion, requestedMode, groupId]);

  const headerRef = useRef<HTMLDivElement>(null);
  const focusEditorContent = useCallback(() => focusEditorContentNextFrame(headerRef.current), []);
  const workspaceRoot = useWorkspaceStore((s) => s.root);
  // 同名文件 tab 的区分描述(VSCode shortenTabLabels:重名时文件名后弱化显示相对父目录经 shorten 缩短的片段)。
  const descriptions = useMemo(
    () => tabLabelDescriptions(tabsChrome.map((c) => c.filePath), workspaceRoot),
    [tabsChrome, workspaceRoot],
  );
  const [tabsWrapper, setTabsWrapper] = useState<HTMLDivElement | null>(null);
  // tab 集合 / 顺序 / 固定状态(不含脏标记等只重绘的状态):变了才重建尺寸观察、强制滚入(固定 / 取消固定顺序不变时也滚入,
  // VSCode doHandleStickyEditorChange 强制 layout)
  const tabIdsKey = useMemo(() => tabsChrome.map((c) => (c.sticky ? `${c.id}\n*` : c.id)).join('\n'), [tabsChrome]);
  const fades = useTabOverflowFades(tabsWrapper, tabIdsKey, hostWindow);
  const blockRevealOnce = useRef(false);
  // 「打开编辑器」请求(含再次打开已活动的文件;会话恢复不计,见 editorFocusPulse):pulse 递增时本组是全局活动组(打开落在
  // 本组)才计一次、强制滚入(VSCode handleOpenedEditors)。组激活 / 失活本身不计 —— 激活的滚入按窗口口径只看 unfocused
  //(VSCode setActive;每窗口 EditorPart 各自 _activeGroup,子窗的组获焦不让主窗的组滚动)。
  const focusPulse = useEditorStore((s) => s.editorFocusPulse);
  const openTarget = useEditorStore((s) => s.groups.length <= 1 || s.activeGroupId === groupId);
  const [opens, setOpens] = useState({ pulse: focusPulse, count: 0 });
  if (opens.pulse !== focusPulse) setOpens({ pulse: focusPulse, count: opens.count + (openTarget ? 1 : 0) });
  // svg「以文本重新打开」/ 回到预览换掉编辑器但 tab 不变:同打开编辑器滚入
  const revealKey = `${activeTabId ?? ''}\n${opens.count}\n${unfocused}\n${svgAsText}`;
  useRevealActiveTab(tabsWrapper, revealKey, tabIdsKey, hostWindow, blockRevealOnce);
  // 本组不是本窗口的活动组时在 tab 上按下指针(× / 图钉不取焦点,除外):焦点进组激活它,这次激活不滚入 —— 否则同一按下事件里
  // tab 栏在指针下滚走,松开落到别的 tab、click 落空。随后选中被点的 tab 照常滚入(它本就可见)。松开 / 取消时未被激活消耗的
  // 跳过撤销。触摸点按的兼容 mousedown(焦点激活组)与 click 排在 pointerup 之后:撑到 click(没有 click 时兜底超时)再撤销;
  // 横滑 tab 栏(pointercancel)照常立即撤销。VSCode:tab mousedown / TouchEventType.Tap 直接打开该编辑器,标题区焦点不激活组,
  // 不会先把旧活动 tab 滚入。
  const skipPointerActivationReveal = (e: { target: EventTarget; currentTarget: HTMLElement }) => {
    const target = e.target as Element;
    if (!unfocused || !target.closest?.('[role=tab]') || target.closest('[role=button]')) return;
    blockRevealOnce.current = true;
    const doc = e.currentTarget.ownerDocument;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const release = () => {
      blockRevealOnce.current = false;
      clearTimeout(timer);
      doc.removeEventListener('pointerup', onUp, true);
      doc.removeEventListener('pointercancel', release, true);
      doc.removeEventListener('click', release, true);
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerType !== 'touch') return release();
      doc.removeEventListener('pointerup', onUp, true);
      doc.removeEventListener('pointercancel', release, true);
      doc.addEventListener('click', release, true);
      timer = setTimeout(release, 500);
    };
    doc.addEventListener('pointerup', onUp, true);
    doc.addEventListener('pointercancel', release, true);
  };

  // tab 右键菜单(VSCode 编辑器标签右键):关闭类 + 复制路径 / 复制相对路径 + 在系统文件管理器中显示。打开时才构建
  //(读打开那一刻的 tab 列表:经 ref,菜单构建函数不随 tab 增删换新,各 tab 项 memo 才不因它重渲)。
  const tabsChromeRef = useRef(tabsChrome);
  tabsChromeRef.current = tabsChrome;
  // BDD: src/__tests__/tab-context-menu/
  const menuEntriesFor = useCallback(
    (tab: TabChrome) => (): TabMenuEntry[] => {
      if (!onCloseTabsRequest) return [];
      const tabsChrome = tabsChromeRef.current;
      const index = tabsChrome.findIndex((c) => c.id === tab.id);
      const close = (kind: TabCloseKind) => () => {
        // 留下的预览 tab 转常驻(VSCode closeOtherEditors 先 pinEditor 留下的编辑器、closeEditorsToTheRight 先 pinEditor 组的活动编辑器;
        // 确认框取消也不回退)。BDD: src/__tests__/editor-preview-tab/
        const keep = kind === 'others' ? tab.id : kind === 'right' ? groupActiveTabIdOf(useEditorStore.getState(), groupId) : null;
        if (keep !== null) keepTab(keep, groupId);
        onCloseTabsRequest(tabCloseTargets(kind === 'saved' ? withFlushedDirty(tabsChrome) : tabsChrome, tab.id, kind));
      };
      const copyFailed = t('panels.explorer.copy_path_failed');
      // 无标题文件没有磁盘路径:复制路径 / 在 Finder 中显示不可用(BDD: src/__tests__/editor-save-as/)
      const untitled = isUntitledPath(tab.filePath);
      return [
        // 右侧键位取当前生效绑定(菜单打开时构建,改键后下次打开即跟随;VSCode 标签右键「关闭 ⌘W」「向右拆分 ⌘\」)
        // 关闭类项可能弹未保存确认框(菜单项都在焦点先回 tab 后执行,确认框拿到初始焦点,见 TabContextMenu)
        {
          label: t('shell.tab.ctx.close'),
          onSelect: close('close'),
          shortcut: commandHotkeyText(coApp.commands.get(CLOSE_ACTIVE_EDITOR_COMMAND.id) ?? CLOSE_ACTIVE_EDITOR_COMMAND),
        },
        {
          label: t('shell.tab.ctx.close_others'),
          onSelect: close('others'),
          disabled: tabsChrome.length <= 1,
          shortcut: commandHotkeyText(coApp.commands.get(CLOSE_OTHER_EDITORS_COMMAND_ID)),
        },
        { label: t('shell.tab.ctx.close_right'), onSelect: close('right'), disabled: index >= tabsChrome.length - 1 },
        { label: t('shell.tab.ctx.close_saved'), onSelect: close('saved') },
        { label: t('shell.tab.ctx.close_all'), onSelect: close('all') },
        'separator',
        {
          label: t('panels.explorer.ctx.copy_path'),
          onSelect: () => void copyToClipboardOrNotify(tab.filePath, copyFailed),
          disabled: untitled,
          shortcut: commandHotkeyText(coApp.commands.get(COPY_FILE_PATH_COMMAND_ID)),
        },
        {
          label: t('panels.explorer.ctx.copy_relative_path'),
          onSelect: () => {
            const root = useWorkspaceStore.getState().root;
            void copyToClipboardOrNotify(root === null ? tab.filePath : stripRootPrefix(root, tab.filePath), copyFailed);
          },
          disabled: untitled,
          shortcut: commandHotkeyText(coApp.commands.get(COPY_RELATIVE_FILE_PATH_COMMAND_ID)),
        },
        'separator',
        // svg:以源文本 / 图片预览重新打开(VSCode tab 右键是通用的「重新打开编辑器的方式…」,EditorTitleContext 1_open 组,排在复制路径
        // 之后、2_files「在 Finder 中显示」之前;Continuo 只有这两种视图,直接给出)。BDD: src/__tests__/tab-context-menu/
        ...(isSvgPath(tab.filePath)
          ? ([
              isSvgShownAsText(useEditorStore.getState(), groupId, tab.id)
                ? {
                    label: t('commands.image_preview.reopen_as_preview.title'),
                    onSelect: () => reopenSvgAs(false, { tabId: tab.id, groupId }),
                  }
                : {
                    label: t('commands.image_preview.reopen_as_text.title'),
                    onSelect: () => reopenSvgAs(true, { tabId: tab.id, groupId }),
                  },
              'separator',
            ] satisfies TabMenuEntry[])
          : []),
        // 文件已删除(orphaned)无处可显示。
        {
          label: t(osVariantKey('panels.explorer.ctx.reveal_in_finder')),
          onSelect: () => void revealPathOrNotify(tab.filePath),
          disabled: tab.orphaned === true || untitled,
        },
        // VSCode EditorTitleContext 2_files:「在 Finder 中显示」(order 0)之后的「在资源管理器视图中显示」(order 1),只对工作区内的
        // 文件显示(VSCode revealInExplorer 对工作区外的资源转去「打开的编辑器」视图,Continuo 没有该视图)。BDD: src/__tests__/tab-context-menu/
        ...(revealableInExplorer(tab.filePath) && !tab.orphaned && !untitled
          ? ([{ label: t('shell.tab.ctx.reveal_in_explorer'), onSelect: () => revealInExplorerView(tab.filePath) }] satisfies TabMenuEntry[])
          : []),
        'separator',
        // 预览 tab:「保持打开」(VSCode EditorTitleContext 3_preview keepEditor,排在 2_files「在 Finder 中显示」之后;⌘K Enter 是和弦,
        // 不显示键位);「固定 / 取消固定」同组(3_preview order 20;⌘K ⇧Enter 是和弦,不显示键位)。BDD: src/__tests__/editor-tab-management/
        ...(tab.preview ? ([{ label: t('shell.tab.ctx.keep_open'), onSelect: () => keepTab(tab.id, groupId) }] satisfies TabMenuEntry[]) : []),
        tab.sticky
          ? { label: t('shell.tab.ctx.unpin'), onSelect: () => unpinEditor(tab.id, groupId) }
          : { label: t('shell.tab.ctx.pin'), onSelect: () => pinEditor(tab.id, groupId) },
        'separator',
        // VSCode 编辑器 tab 右键「向右拆分 / 向下拆分」:以该 tab 的文件拆出新组(BDD: src/__tests__/editor-groups/)
        {
          label: t('shell.tab.ctx.split_right'),
          onSelect: () => void splitEditor('right', { groupId, tabId: tab.id }),
          shortcut: commandHotkeyText(SPLIT_EDITOR_COMMAND),
        },
        { label: t('shell.tab.ctx.split_down'), onSelect: () => void splitEditor('down', { groupId, tabId: tab.id }) },
        // 移到上一组 / 下一组(VSCode 在「拆分并移动 ▸」里按方向移动;这里按组的空间顺序,没有则拆出新组 —— 同命令
        // moveEditorToPrevious/NextGroup;编辑器 tab 不能拖到别的组,菜单是鼠标入口)
        {
          label: t('shell.tab.ctx.move_previous_group'),
          onSelect: () => void moveEditor('previous', { groupId, tabId: tab.id }),
          shortcut: commandHotkeyText(MOVE_PREVIOUS_GROUP_COMMAND),
        },
        {
          label: t('shell.tab.ctx.move_next_group'),
          onSelect: () => void moveEditor('next', { groupId, tabId: tab.id }),
          shortcut: commandHotkeyText(MOVE_NEXT_GROUP_COMMAND),
        },
        // 「最大化组 / 取消最大化组」(VSCode toggleMaximizeEditorGroup,dock tab 菜单同一项;BDD: src/__tests__/dock-group-sizes/)
        ...dockGroupSizeMenuEntries(groupId, t),
        // 查找文件引用(VSCode editor/title/context markdown.findAllFileReferences 无 group → 菜单最后一组;Markdown / 图片;
        // BDD: src/__tests__/markdown-file-references/)
        ...(supportsFileReferences(tab.filePath)
          ? ([
              'separator',
              {
                label: t('panels.explorer.ctx.find_file_references'),
                onSelect: () => void findFileReferences(tab.filePath),
              },
            ] satisfies TabMenuEntry[])
          : []),
      ];
    },
    [onCloseTabsRequest, t, groupId, keepTab, pinEditor, unpinEditor],
  );
  // 菜单关闭后焦点回本组活动编辑器(VSCode onTabContextMenu `onHide: () => this.groupsView.activeGroup.focus()`;右键按下已让
  // 本组成为活动组)。同步聚焦:随后执行的菜单项(如关闭)看到的焦点已在编辑器。BDD: src/__tests__/tab-context-menu/
  const focusGroupEditor = useCallback((): boolean => {
    const id = groupActiveTabIdOf(useEditorStore.getState(), groupId);
    return id !== null && focusEditorNow(id, groupId);
  }, [groupId]);
  const closeTitle = withHotkey(t('shell.tab.close_tooltip'), useRegisteredCommandHotkeyText(coApp.commands, CLOSE_ACTIVE_EDITOR_COMMAND.id));
  // 图钉(取消固定)同关闭按钮:「取消固定 (键位)」,键位取 workbench.action.unpinEditor 当前生效绑定(默认无键)
  const unpinTitle = withHotkey(t('shell.tab.unpin_tooltip'), useRegisteredCommandHotkeyText(coApp.commands, UNPIN_EDITOR_COMMAND_ID));

  const tabBarDrop = useEditorTabBarDrop(groupId);

  // tab 标题的 git 状态装饰(VSCode workbench.editor.decorations.colors / badges,默认都开;两项都关或无 tab 时不查询)。
  // 与资源管理器 / 搜索共用窗口级数据源(每个编辑器组一个使用方,不是每个 tab 一个),侧栏隐藏时 tab 仍随之刷新。
  // BDD: src/__tests__/editor-search-git-decorations/
  const gitColors = useSettingValue(EDITOR_DECORATIONS_COLORS.id, EDITOR_DECORATIONS_COLORS.default);
  const gitBadges = useSettingValue(EDITOR_DECORATIONS_BADGES.id, EDITOR_DECORATIONS_BADGES.default);
  const showTabs = useSettingValue(WORKBENCH_EDITOR_SHOW_TABS.id, WORKBENCH_EDITOR_SHOW_TABS.default);
  const gitIndex = useGitStatus(
    workspaceRoot ?? '',
    (gitColors || gitBadges) && workspaceRoot !== null && tabsChrome.length > 0,
    true,
  );

  // 查看 › 外观 › 标签栏 › 隐藏(workbench.editor.showTabs = none):不渲染文件 tab 行,连同编辑器操作(VSCode NoEditorTabsControl
  // 高度为 0;Markdown 模式切换行照常)。切换文件走快速打开 / ⌃Tab / 资源管理器。BDD: src/__tests__/workbench-layout-visibility/
  if (tabsChrome.length === 0 || showTabs === 'none') return null;

  return (
    <div
      ref={headerRef}
      // 从资源管理器 / Finder 拖文件到 tab 栏 → 按落点放进本组(高亮同 dock 落点,落点画竖线)
      className={`relative flex h-9 shrink-0 items-stretch ${tabBarDrop.isOver ? TAB_BAR_DROP_CLASS_NAME : 'bg-canvas'}`}
      data-tab-bar-drop={tabBarDrop.isOver ? '' : undefined}
      {...tabBarDrop.props}
    >
      {tabBarDrop.indicatorLeft !== null && (
        // 落点指示线(VSCode tab drop-target-left / right:落点两侧 tab 的边线,tab.dragAndDropBorder 缺省 = 活动 tab 前景色)
        <div
          aria-hidden="true"
          data-testid="tab-drop-indicator"
          className="pointer-events-none absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-fg"
          style={{ left: tabBarDrop.indicatorLeft }}
        />
      )}
      {/* 溢出:tab 栏横向滚动(不显示滚动条,竖向滚轮也可滚),两侧渐隐遮罩提示还有被遮住的 tab。 */}
      <div
        ref={setTabsWrapper}
        className="relative flex min-w-0 flex-1"
        onWheel={scrollTabsOnWheel}
        onPointerDownCapture={skipPointerActivationReveal}
        // 主键按下空白处 → 聚焦本组活动编辑器(VSCode editorGroupView handleTitleClickOrTouch:标题区主键 mousedown,mac ⌃ 单击与
        // 操作按钮除外,setTimeout 后 group.focus())。否则焦点停在组面板根,接着打的字丢失。tab 自身点击另有处理(onMouseSelect)。
        // BDD: src/__tests__/editor-header/
        onMouseDown={(e) => {
          if (e.button !== 0 || (e.ctrlKey && detectPlatform() === 'mac')) return;
          if (isTabBarBlankTarget(e.target, e.currentTarget)) focusEditorContent();
        }}
        // 双击空白处 → 在本组新建无标题文件(VSCode 同;BDD: src/__tests__/editor-tabbar-new-untitled/)
        onDoubleClick={(e) => {
          if (!isTabBarBlankTarget(e.target, e.currentTarget)) return;
          e.preventDefault();
          newUntitledFile(groupId);
        }}
      >
      {/* a11y(A107):给 tablist 注入本地化组名(design 层无 i18n)。 */}
      <TabNav
        className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]"
        ariaLabel={
          groupNumber === undefined
            ? t('shell.tab.editor_tablist')
            : t('shell.tab.editor_tablist_group', { n: groupNumber })
        }
        unfocused={unfocused}
      >
        {tabsChrome.map((tab, i) => {
          const git = fileGitDecoration(gitIndex, workspaceRoot, tab.filePath);
          const tabTitle = editorTabTitle(tab.filePath);
          return (
            <EditorTabItem
              key={tab.id}
              id={tab.id}
              filePath={tab.filePath}
              tabTitle={tabTitle}
              dirty={tab.dirty}
              orphaned={tab.orphaned === true}
              preview={tab.preview === true}
              sticky={tab.sticky === true}
              active={tab.id === activeTabId}
              description={descriptions[i] ?? null}
              gitKind={git?.kind ?? null}
              gitLetter={git?.letter ?? ''}
              gitColors={gitColors}
              gitBadges={gitBadges}
              groupId={groupId}
              t={t}
              locale={locale}
              closeTitle={closeTitle}
              unpinTitle={unpinTitle}
              switchTab={switchTab}
              focusEditorContent={focusEditorContent}
              onCloseRequest={onCloseRequest}
              blockRevealOnce={blockRevealOnce}
              unpinEditor={unpinEditor}
              keepTab={keepTab}
              menuEntriesFor={onCloseTabsRequest ? menuEntriesFor : null}
              focusGroupEditor={focusGroupEditor}
            />
          );
        })}
      </TabNav>
      <div
        aria-hidden="true"
        data-testid="tab-overflow-fade-start"
        className={`${TAB_FADE_BASE_CLASS_NAME} left-0 bg-linear-to-r ${fades.start ? '' : 'opacity-0'}`}
      />
      <div
        aria-hidden="true"
        data-testid="tab-overflow-fade-end"
        className={`${TAB_FADE_BASE_CLASS_NAME} right-0 bg-linear-to-l ${fades.end ? '' : 'opacity-0'}`}
      />
      </div>

      {/* empty:hidden — 当无可见插件 action 时,本 div 的 children 全是 falsy
          /空 fragment,DOM 上是 :empty。隐藏避免空边框 + padding 在 tab 右侧
          形成"奇怪小矩形"。 */}
      <div className="flex shrink-0 items-center gap-2 border-l border-line px-3 text-xs empty:hidden">
        {/* 与 VSCode 对齐:不显「保存」按钮,dirty 走 TabNavItem 自带 ● + ⌘S */}

        {/* svg:以源文本 / 图片预览重新打开(VSCode 编辑器标题栏 imagePreview.reopenAsText / reopenAsPreview;BDD: src/__tests__/svg-preview/) */}
        {activeFilePath !== null && activeTabId !== null && isSvgPath(activeFilePath) && (
          <IconButton
            size="xs"
            onClick={() => reopenSvgAs(!svgAsText, { tabId: activeTabId, groupId })}
            title={t(svgAsText ? 'commands.image_preview.reopen_as_preview.title' : 'commands.image_preview.reopen_as_text.title')}
            aria-label={t(svgAsText ? 'commands.image_preview.reopen_as_preview.title' : 'commands.image_preview.reopen_as_text.title')}
          >
            {svgAsText ? PREVIEW_ICON : SOURCE_TEXT_ICON}
          </IconButton>
        )}

        {/* 插件贡献的 editor action(memo 子组件,plugin 启停时只本段重渲) */}
        <EditorActionsArea
          filePath={activeFilePath}
          dirty={dirty}
          mode={effectiveMode}
        />
      </div>
    </div>
  );
});
