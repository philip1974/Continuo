// dock 面板动作:dock 标题栏「⋯」菜单 / 「弹出到独立窗口」按钮(HeaderActions)与命令共用。
// 命令:显示输出 / 显示调试(已有同类面板 → 激活;没有 → 新建)、把活动面板所在组移到新窗口(VSCode
// workbench.action.moveEditorGroupToNewWindow)、重置布局(workbench.action.resetViewLocations)。WindowPlugin 注册。BDD: src/__tests__/command-discoverability/

import type { DockviewApi, IDockviewPanel } from 'dockview-react';
import { popoutUrlFor } from '@/lib/popout-mode';
import { currentZoomFactor } from '@/lib/zoom-factor';
import { newPopoutPosition } from './popout-restore-position';
import { coApp } from '@/plugins/co-app';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { notify } from '@/notifications/notify';
import { t, tWithFallback } from '@/i18n';
import { addPanelAndFocus, getDockApi, revealDockPanel, runWhenDockLayoutReady } from './dock-api-ref';
import { activePanelInDocument, mainWindowAddPosition } from './group-mru';
import { getAnnouncingDocument, getCommandDocument } from './popout-documents';
import { focusDockPanelSoon } from './panel-focus';
import { resetDockLayout } from './layout.default';
import { isSidePanelType, sidePanelAddPosition } from './side-panel';
import { sidePanelInitialWidth } from './side-panel-width';
import { addPanelKeepingActive } from './wrap-panel-close';
import { focusActiveEditorGroupPart } from '@/panels/Editor/editor-groups-actions';

let panelCounter = 0;
/**
 * 下一个未被占用的面板 id。计数器是模块级、每次启动归零,而持久化布局会恢复 `output-1` 这类旧 id;
 * dockview 对重复 id 直接抛错,所以跳过已存在的。
 */
export function nextPanelId(key: string, isTaken: (id: string) => boolean): string {
  let id: string;
  do {
    id = `${key}-${++panelCounter}`;
  } while (isTaken(id));
  return id;
}

/** 弹出在途(子窗已开、尚未加载完)的面板 id → 它的子窗(还没开出来时为 null)。 */
const popoutsInFlight = new Map<string, Window | null>();

/** 把 panel 所在组弹出到独立窗口;失败(被拦截 / 抛错)给可见反馈,成功后焦点交给面板内容。 */
export function popoutPanel(api: DockviewApi, panel: IDockviewPanel): void {
  // a11y(A50,A46-A49 同族):addPopoutGroup 返回 Promise<boolean>,此前直接 void 丢弃异常 →
  // 弹出失败时按钮无响应、无 toast/live 反馈。catch 后 notify.error 给可见+可播报反馈。
  // 弹窗被拦截(window.open 返 null / 窗口立即被关)时 dockview resolve false 而非 reject → 同样反馈。
  const onFailed = (err: unknown): void => {
    console.warn('[dock] popout failed', err);
    notify.error(t('shell.dock.popout_failed'));
  };
  // 子窗已开、页面还没加载完时组仍留在主窗:再次触发(双击按钮 / 连按命令)会开出第二个子窗,其中一个是空的 → 在途时不重入
  const key = panel.id;
  // 子窗没加载完就没了(被关掉 / 加载失败):dockview 的 Promise 永不落定 → 那个子窗已关则放行,否则该面板再也弹不出
  if (popoutsInFlight.has(key) && popoutsInFlight.get(key)?.closed !== true) return;
  popoutsInFlight.set(key, null);
  let child: Window | null = null;
  const zoom = currentZoomFactor();
  void api
    .addPopoutGroup(panel, {
      onDidOpen: ({ window: opened }) => {
        child = opened;
        if (popoutsInFlight.has(key)) popoutsInFlight.set(key, opened);
      },
      popoutUrl: popoutUrlFor(window.location.href),
      // 缩放非 0:组矩形(CSS px)换成 DIP,否则子窗按缩放倍率缩小(见 newPopoutPosition);倍率 1 交给 dockview 默认
      position: zoom === 1 ? undefined : newPopoutPosition(panel.group.element.getBoundingClientRect(), zoom),
    })
    .then((opened) => {
      popoutsInFlight.delete(key);
      // 加载期间面板被关掉(⌘W / 终端退出):dockview 照样把一个空组挂进子窗并写进布局 → 关掉(VSCode 不留空的辅助窗口)
      for (const g of api.groups) {
        if (g.api.location.type === 'popout' && g.panels.length === 0) api.removeGroup(g);
      }
      if (opened === false) {
        // 没弹成(如加载期间面板被关:dockview 搬面板时抛错后自己吞掉)而子窗已经开出来 → 关掉,不留空白窗口
        if (child !== null && !child.closed) child.close();
        onFailed('addPopoutGroup resolved false');
        return;
      }
      // VSCode:移到新窗口的编辑器直接获焦。子窗打开后焦点在其 body;面板内容随组挪进子窗,交给它(仍是活动面板才交)。
      // BDD: src/__tests__/keyboard-focus-parity/
      focusDockPanelSoon(panel, () => panel.api.isActive);
    }, (err: unknown) => {
      popoutsInFlight.delete(key);
      onFailed(err);
    });
}

/**
 * 显示某类面板:已有 → 在其所在窗口激活;没有 → 新建(主窗落点,同 ⌘, / app.dock.openPanel)。两者都把焦点交给面板内容
 *(VSCode openView(id, focus=true);BDD: open-panel-focus)。类型未注册 → 无操作。
 * `focusEditorIfFocused`(侧栏视图容器命令 ⇧⌘D,VSCode registerOpenViewContainerAction):该面板正显示且焦点在它所在的 dock 组
 * 里(触发命令的窗口)→ 焦点回活动编辑器组,连按在视图与编辑器间切换。
 */
export function showPanelOfType(type: string, opts?: { readonly focusEditorIfFocused?: boolean }): void {
  const doc = getCommandDocument();
  runWhenDockLayoutReady((api) => {
    const existing = api.panels.find((p) => p.view.contentComponent === type);
    // 多实例(第二个调试面板获焦)时看任一同类面板,不只第一个(第 271 轮)
    const focusedOfType =
      opts?.focusEditorIfFocused === true &&
      api.panels.some(
        (p) =>
          p.view.contentComponent === type &&
          p.api.isVisible &&
          p.group.element.ownerDocument === doc &&
          p.group.element.contains(doc.activeElement),
      );
    if (focusedOfType) {
      focusActiveEditorGroupPart(doc);
      return;
    }
    if (existing) {
      revealDockPanel(api, existing);
      return;
    }
    const options = newPanelOptions(api, type);
    if (!options) return;
    try {
      addPanelAndFocus(api, options);
    } catch (err) {
      console.warn('[dock] add panel failed', err);
      notify.error(t('shell.dock.add_panel_failed'));
    }
  });
}

/** 新建某类面板的 addPanel 参数:侧栏型面板(搜索 / 调试)落在侧栏组,其余按主窗落点。类型未注册 → null。 */
function newPanelOptions(api: DockviewApi, type: string): Parameters<DockviewApi['addPanel']>[0] | null {
  const spec = coApp.panels.get(type);
  if (!spec) return null;
  const side = isSidePanelType(type);
  const position = side ? sidePanelAddPosition(api) : mainWindowAddPosition(api);
  return {
    id: spec.multiInstance === true ? nextPanelId(type, (id) => api.getPanel(id) != null) : type,
    component: type,
    title: tWithFallback(spec.titleKey, spec.title),
    ...(position ? { position } : {}),
    ...(side && !('referenceGroup' in (position ?? {})) ? { initialWidth: sidePanelInitialWidth(api) } : {}),
    ...(spec.titleKey ? { params: { titleKey: spec.titleKey } } : {}),
  };
}

/** 内容 DOM 里含 el 的 dock 面板(el 为 null / body / 不在任何面板里 → undefined)。 */
export function dockPanelContaining(
  api: Pick<DockviewApi, 'panels'>,
  el: Element | null,
): IDockviewPanel | undefined {
  if (el === null || el === el.ownerDocument.body) return undefined;
  return api.panels.find((p) => p.view.content.element.contains(el));
}

/**
 * 显示某类面板但不动焦点、不换活动组(调试停下时自动打开调试视图,VSCode openDebug=openOnDebugBreak 打开视图而不聚焦):
 * 已有 → 在其所在组切到它(不激活该组);没有 → 在侧栏 / 主窗落点新建,激活还给原活动面板。
 * `keepFocusedVisible`:不得盖住焦点所在的面板(agent 引起的停下:用户正在那里打字)—— 要切到 / 新建进的组正是焦点所在面板
 * 的组 → 不做。
 */
export function revealPanelOfTypeWithoutFocus(type: string, opts?: { readonly keepFocusedVisible?: boolean }): void {
  runWhenDockLayoutReady((api) => {
    // 焦点按获焦窗口(主窗或 popout 子窗)判断,不读主窗残留的 activeElement
    const focused =
      opts?.keepFocusedVisible === true ? dockPanelContaining(api, getAnnouncingDocument().activeElement) : undefined;
    const existing = api.panels.find((p) => p.view.contentComponent === type);
    if (existing) {
      if (existing.group.activePanel === existing) return;
      if (focused !== undefined && focused.group === existing.group) return;
      existing.group.model.openPanel(existing, { skipSetGroupActive: true });
      return;
    }
    const options = newPanelOptions(api, type);
    if (!options) return;
    const position = options.position;
    if (
      focused !== undefined &&
      position !== undefined &&
      'referenceGroup' in position &&
      position.referenceGroup === focused.group
    ) {
      return;
    }
    try {
      // agent 引起的停下不退出用户的最大化(调试视图落在被藏起的组里);用户自己的调试操作引起的停下照旧(退出最大化,调试视图可见)。
      const panel = addPanelKeepingActive(api, options, { keepMaximized: opts?.keepFocusedVisible === true });
      // 原活动面板与它同组(侧栏组里的搜索 / 调试)→ 还原激活把新面板压到了后面:在组里切到它(同上方已有面板,不动焦点)
      if (panel.group.activePanel !== panel) panel.group.model.openPanel(panel, { skipSetGroupActive: true });
    } catch (err) {
      console.warn('[dock] add panel failed', err);
    }
  });
}

/** 弹出触发窗口的活动面板所在组(VSCode:命令作用于触发它的窗口);无活动面板 / 已在子窗 → 无操作。 */
function popoutActiveGroup(): void {
  const api = getDockApi();
  const panel = api && activePanelInDocument(api, getCommandDocument());
  if (!api || !panel || panel.group.api.location.type === 'popout') return;
  popoutPanel(api, panel);
}

export function dockCommandSpecs(): CommandSpec[] {
  return [
    {
      // 默认键对齐 VSCode(workbench.action.output.toggleOutput ⇧⌘U / Ctrl+Shift+U;Linux 为和弦 Ctrl+K Ctrl+H,项目不支持和弦、
      // 也不区分 Linux → 同 Windows)。BDD: src/__tests__/workbench-vscode-default-keys/
      id: 'workbench.view.output',
      hotkey: 'mod+shift+u',
      title: 'Show Output',
      titleKey: 'commands.view.show_output.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => showPanelOfType('output'),
    },
    {
      // VSCode「运行和调试」视图 ⇧⌘D / Ctrl+Shift+D
      id: 'workbench.view.debug',
      hotkey: 'mod+shift+d',
      title: 'Show Debug',
      titleKey: 'commands.view.show_debug.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => showPanelOfType('debug', { focusEditorIfFocused: true }),
    },
    {
      id: 'workbench.action.moveEditorGroupToNewWindow',
      title: 'Move Group into New Window',
      titleKey: 'commands.view.move_group_to_new_window.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: popoutActiveGroup,
    },
    {
      // VSCode workbench.action.resetViewLocations(View: Reset View Locations):有面板时也能把布局收回默认形态。
      // BDD: src/__tests__/dock-reset-layout/
      id: 'workbench.action.resetViewLocations',
      title: 'Reset Layout',
      titleKey: 'commands.view.reset_layout.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: () => runWhenDockLayoutReady(resetDockLayout),
    },
  ];
}
