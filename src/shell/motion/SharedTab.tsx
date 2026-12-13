import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { m } from 'motion/react';
import type {
  DockviewApi,
  DockviewPanelApi,
  IDockviewPanelHeaderProps,
} from 'dockview-react';
import { useT } from '@/i18n';
import { focusPanelContent } from '@/shell/dock/panel-focus';
import { labelDockTablist } from '@/shell/dock/dock-tablist';
import { closePanelsInOrder } from '@/shell/dock/wrap-panel-close';
import { TabContextMenu, type TabMenuEntry } from '@/lib/TabContextMenu';
import { tabCloseTargets, type TabCloseKind } from '@/lib/tab-close-targets';
import { TERMINAL_PANEL_TYPE } from '@/panels/Terminal/constants';
import { requestTerminalRename } from '@/panels/Terminal/terminal-rename-request';
import { sessionIdFromPanel } from '@/shell/dock/terminal-panel-id';
import { groupSizeMenuEntries, toggleExpandGroup } from '@/shell/dock/group-sizes';
import { commandHotkeyText, useRegisteredCommandHotkeyText, withHotkey } from '@/lib/hotkey-label';
import { coApp } from '@/plugins/co-app';
import { useEditorStore } from '@/stores/editor.store';
import { isMacRuntime } from '@/lib/path-cross';
import { conflictDiffDirtyOf } from '@/panels/Editor/conflict-diff-constants';
import { scheduleSharedLayoutRelease } from './shared-layout-release';

/** ⌘W 关闭活动 tab 的命令(tab ✕ 悬停提示与右键「关闭」显示其当前生效键位)。 */
const CLOSE_ACTIVE_EDITOR_COMMAND_ID = 'workbench.action.closeActiveEditor';
import { tabIndicatorLayoutId, TAB_INDICATOR_SPRING } from './tokens';

const EXIT_ZOOM_ICON = (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
    {/* 两组对角线箭头朝中心,语义 "exit fullscreen / shrink"。
        取 VSCode codicon screen-normal 简化版。 */}
    <path
      d="M6 3v3H3M3 6h3V3M10 3v3h3M13 6h-3V3M6 13v-3H3M3 10h3v3M10 13v-3h3M13 10h-3v3"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  </svg>
);
const CLOSE_TAB_ICON = (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
    <path
      d="M4 4l8 8M12 4l-8 8"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

function useIsActive(api: DockviewPanelApi): boolean {
  const [active, setActive] = useState(api.isActive);
  useEffect(() => {
    const d = api.onDidActiveChange((e) => setActive(e.isActive));
    return () => d.dispose();
  }, [api]);
  return active;
}

/**
 * 面板是否是本组正显示的 tab(dockview api.isVisible:组的活动面板)。与 useIsActive(全局活动组的活动面板)不同:非活动组里
 * 正显示的 tab 也算 —— VSCode 每个编辑器组的活动 tab 都 aria-selected=true、在 Tab 顺序里。
 */
function useIsShownInGroup(api: DockviewPanelApi): boolean {
  const [visible, setVisible] = useState(api.isVisible);
  useEffect(() => {
    setVisible(api.isVisible);
    const d = api.onDidVisibilityChange((e) => setVisible(e.isVisible));
    return () => d.dispose();
  }, [api]);
  return visible;
}

function useGroupId(api: DockviewPanelApi): string {
  const [groupId, setGroupId] = useState(api.group.id);
  useEffect(() => {
    setGroupId(api.group.id);
    const d = api.onDidGroupChange(() => setGroupId(api.group.id));
    return () => d.dispose();
  }, [api]);
  return groupId;
}

function useTitle(api: DockviewPanelApi): string {
  const [title, setTitle] = useState(api.title ?? '');
  useEffect(() => {
    const d = api.onDidTitleChange((e) => setTitle(e.title ?? ''));
    return () => d.dispose();
  }, [api]);
  return title;
}

// topic-22 follow-up: iTerm2 风 maximize 指示:本 tab 当前所在的组是否最大化(VSCode:最大化状态只属于实际最大化的组)。
// 任一组最大化变化、或面板挪到别的组时都按**当前**所在组重新读 isMaximized()。面板挪组(弹出到子窗 / 拖到别组)时
// dockview 复用本组件不重挂载,且先挪面板、再对旧组派发「退出最大化」—— 只比对事件组会把该事件丢掉,子窗 tab 一直留着
// 退出缩放按钮。BDD: src/__tests__/22-pane-zoom-toggle/
function useIsThisGroupMaximized(
  api: DockviewPanelApi,
  containerApi: DockviewApi,
): boolean {
  const read = useCallback((): boolean => {
    try {
      return api.group.api.isMaximized();
    } catch {
      return false;
    }
  }, [api]);
  const [maxed, setMaxed] = useState<boolean>(read);
  useEffect(() => {
    const sync = () => setMaxed(read());
    sync();
    const subs = [containerApi.onDidMaximizedGroupChange(sync), api.onDidGroupChange(sync)];
    return () => {
      for (const d of subs) d.dispose();
    };
  }, [api, containerApi, read]);
  return maxed;
}

export function SharedTab(props: IDockviewPanelHeaderProps) {
  const { api, containerApi } = props;
  // a11y(A125):用 useT() 订阅 locale,使关闭/退出缩放/tablist 等可访问名随语言切换实时更新
  //(此前静态 t 在 locale 变化时不重渲,aria-label 停留旧语言)。
  const t = useT();
  const active = useIsActive(api);
  // a11y 选中态 / roving tabIndex 按「本组正显示」(每组一个);顶部强调条仍按全局活动。
  const selected = useIsShownInGroup(api);
  const title = useTitle(api);
  // a11y:tab 名称只取标题(aria-labelledby),不按内容把关闭 / 退出最大化按钮的名称拼进来(对齐 VSCode tab)。
  const titleId = useId();
  // 保存冲突差异 tab:比较的文档有未保存修改 → ●(同编辑器 tab;VSCode DiffEditorInput.isDirty 取修改侧)。其它 dock 面板恒 false
  const dirty = useEditorStore((s) => conflictDiffDirtyOf(s.tabs, api.id));
  const dirtyId = useId();
  const isMaximized = useIsThisGroupMaximized(api, containerApi);
  // ✕ 悬停提示「关闭 (⌘W)」(VSCode tab 关闭按钮:动作名 + 当前生效键位,改键跟随)
  const closeTooltip = withHotkey(
    t('shell.tab.close_tooltip'),
    useRegisteredCommandHotkeyText(coApp.commands, CLOSE_ACTIVE_EDITOR_COMMAND_ID),
  );
  // 所在组 id(强调条 layoutId 按组)。面板挪到别的组时 dockview 复用本组件与 DOM、不重挂载 → 订阅组变化,否则强调条
  // 还用旧组的 layoutId,在两组之间乱飞。BDD: src/__tests__/shared-tab/
  const groupId = useGroupId(api);
  // 换组(旧组)/ 卸载(关闭)后释放本 tab 用过的强调条共享布局条目,否则 sharedNodes 每个关掉的组留一份
  //(BDD: src/__tests__/long-session-accumulation/)
  useEffect(() => () => scheduleSharedLayoutRelease(tabIndicatorLayoutId(groupId)), [groupId]);
  const isMiddleDown = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // a11y(A121):SharedTab 子项是 role="tab",但 dockview 生成的父 tab-strip 容器
  // (.dv-tabs-container)没有 role="tablist"/名称 → role=tab 孤立,AT 不知这些 tab 同属一组,
  // 方向键 composite 模型也缺父语义。挂载时给最近的 tabs 容器补 role=tablist + 本地化 aria-label
  // (幂等:同容器多 tab 重复设无副作用;dockview 不控的 DOM 用 setAttribute 补语义)。
  useEffect(() => {
    // a11y(A125):每次(含 locale 变化 → useT 重渲)重写 aria-label,使组名随语言更新,不再用
    // 「仅缺失时设」守卫(否则切语言后停留旧语言)。组内已无 tab(如面板全弹出后主窗的空占位组)时由 HeaderActions 更新。
    labelDockTablist(rootRef.current?.closest('.dv-tabs-container'), t('shell.tab.dock_tablist'));
  });

  // dockview 的 Tab 构造时把外层 .dv-tab 写死 tabIndex=0:每个 tab 多一个无键盘行为的 Tab 停靠点,抵消下方内层
  // role=tab 的 roving。去掉 tabindex(鼠标仍可点):tab 条只剩活动 tab 一个停靠点(VSCode 同);外层也不再可聚焦,
  // tablist 下可聚焦的只有 role=tab(axe aria-required-children:tablist 里不能有可聚焦的非 tab 元素)。面板挪到别的组时
  // dockview 新建外层 tab、复用本组件的 DOM(不重挂载)→ 组变化后再设一次。BDD: src/__tests__/keyboard-focus-parity/
  // 同理,外层 .dv-tab(draggable)与 dockview-react 的 .dv-react-part 包裹层没有 role,Chromium 把它们暴露成 group,
  // tablist 的直接子节点就不是 tab(读屏不报「第几个标签,共几个」)→ 设 role=none 让 AX 树成为 tablist > tab
  //(VSCode tabsTitleControl:tab 元素直接是 tablist 的子节点)。只改语义,不动拖拽 / 点击(事件仍挂在外层)。
  useEffect(() => {
    const leaveTabOrder = (): void => {
      const root = rootRef.current;
      const outer = root?.closest<HTMLElement>('.dv-tab');
      if (outer?.hasAttribute('tabindex')) outer.removeAttribute('tabindex');
      const part = root?.parentElement;
      for (const wrapper of [outer, part?.classList.contains('dv-react-part') ? part : null]) {
        if (wrapper && wrapper.getAttribute('role') !== 'none') wrapper.setAttribute('role', 'none');
      }
    };
    leaveTabOrder();
    let disposed = false;
    const sub = api.onDidGroupChange(() => {
      queueMicrotask(() => {
        if (!disposed) leaveTabOrder();
      });
    });
    return () => {
      disposed = true;
      sub.dispose();
    };
  }, [api]);

  // topic-22 follow-up: 点击 icon = exitMaximizedGroup(整 group 退,与 zoom toggle
  // 命令对称)。stopPropagation 防止 tab pointerDown 把 drag 起来。
  const onExitMaximize = useCallback(
    (event: MouseEvent<HTMLSpanElement>) => {
      event.preventDefault();
      event.stopPropagation();
      try {
        containerApi.exitMaximizedGroup();
      } catch {
        /* ignore — group 不再处于 maximized */
      }
    },
    [containerApi],
  );

  // close 路径的"标记 + 延迟"逻辑统一在 wrap-panel-close.ts 拦在 api.close 上,
  // 这里直接调 api.close() 即可。
  const onClose = useCallback(
    (event: MouseEvent<HTMLSpanElement>) => {
      event.preventDefault();
      event.stopPropagation();
      api.close();
    },
    [api],
  );

  // 中键按下 preventDefault(VSCode 编辑器 tab 同):不把焦点移到被按的 tab 上(否则关闭别的组的 tab 时焦点先跳进那个组,
  // 关闭后交给那组的活动面板 / 随组移除掉到 body),也不触发中键自动滚动。mousedown 同样拦(焦点在 mousedown 默认动作里移动)。
  // BDD: src/__tests__/shared-tab/
  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      isMiddleDown.current = event.button === 1;
      if (event.button === 1) event.preventDefault();
    },
    [],
  );

  // macOS ⌃+左键 = 右键(弹 tab 菜单):不激活该 tab / 组、不移焦(VSCode multiEditorTabsControl `isMacintosh && e.ctrlKey`
  // 直接返回)。dockview 在外层 .dv-tab / tab 栏的原生 pointerdown 里激活(只认 defaultPrevented),早于 React 在根上的委托 →
  // 在本元素上挂原生监听取消。contextmenu 照常派发、照常开菜单。
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onPointerDown = (event: globalThis.PointerEvent): void => {
      if (event.button === 0 && event.ctrlKey && isMacRuntime()) event.preventDefault();
    };
    root.addEventListener('pointerdown', onPointerDown);
    return () => root.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const handleMouseDown = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (event.button === 1) event.preventDefault();
  }, []);

  const handlePointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (isMiddleDown.current && event.button === 1) {
        isMiddleDown.current = false;
        api.close();
      }
    },
    [api],
  );

  const handlePointerLeave = useCallback(() => {
    isMiddleDown.current = false;
  }, []);

  // 鼠标点 tab(含已激活的 tab):mousedown 默认把焦点放到可获焦的 tab 根上,用户接着打字时按键落在 tab 而非
  // 终端 / 编辑器。click 时把焦点交回面板内容(VSCode 同款)。detail=0 是键盘(Enter/Space)合成的 click:
  // 保持 tablist 键盘模型,焦点留在 tab。关闭 / 退出缩放按钮的 click 已 stopPropagation,不会到这里。
  const handleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (event.detail === 0 || event.button !== 0) return;
      focusPanelContent(api);
    },
    [api],
  );

  // 双击 tab 切换组大小(VSCode workbench.editor.doubleClickTabToToggleEditorGroupSizes 默认 expand:展开该组 / 再次全部等分;
  // dock 面板没有预览态,双击总是切换大小)。双击关闭 / 退出最大化按钮不算。BDD: src/__tests__/dock-group-sizes/
  const handleDoubleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      if ((event.target as Element).closest?.('[role="button"]')) return;
      event.preventDefault();
      event.stopPropagation();
      toggleExpandGroup(containerApi, api.group);
    },
    [api, containerApi],
  );

  // a11y(A119/A120):tab 根键盘模型。Enter/Space 激活当前 tab;A120 补完整 WAI-ARIA tablist
  // 方向键模型 —— ArrowLeft/Right 在同组 tab 间循环移动并激活,Home/End 到首尾,且焦点跟随到
  // 新 active tab(经 data-panel-id 定位)。否则键盘用户 Tab 只能落到 active tab,无法切其它。
  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        api.setActive();
        return;
      }
      // a11y(A123,A29 同族):tab 内关闭按钮移出 Tab 顺序(下方 tabIndex=-1)保 roving 复合控件
      // 模型;键盘关闭改由 tab 聚焦时 Delete 触发。不认 Backspace:焦点停在 tab 上时用户常以为还在终端 /
      // 编辑器里打字,退格即关 tab(终端 = 杀 PTY)。VSCode 的 tab 上也没有退格关闭。
      if (event.key === 'Delete') {
        event.preventDefault();
        api.close();
        return;
      }
      // a11y(A124,A123 后续):退出最大化按钮已移出 Tab 顺序(tabIndex=-1),须给键盘等价入口 —
      // 最大化状态下 Escape 退出缩放(覆盖任意 Dock group,非仅 terminal.zoom.toggle 的 terminal)。
      if (event.key === 'Escape' && isMaximized) {
        event.preventDefault();
        try {
          containerApi.exitMaximizedGroup();
        } catch {
          /* ignore — group 不再处于 maximized */
        }
        return;
      }
      const isArrow =
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight' ||
        event.key === 'Home' ||
        event.key === 'End';
      // 带 ⌘ / Ctrl / Alt 的方向键不归 tab 条(VSCode 列表 / tab 键位要求修饰键完全匹配):不处理也不 preventDefault,
      // 交给全局绑定(mac ⌥⌘← / ⌥⌘→ 上 / 下一个编辑器)。BDD: src/__tests__/keyboard-focus-parity/
      if (!isArrow || event.metaKey || event.ctrlKey || event.altKey) return;
      // 同组有序 panel 列表;每个 panel 暴露 id + api.setActive()。
      const panels = api.group.panels as ReadonlyArray<{
        id: string;
        api: { setActive: () => void };
      }>;
      if (panels.length <= 1) return;
      event.preventDefault();
      let idx = -1;
      for (let i = 0; i < panels.length; i += 1) {
        if (panels[i]?.id === api.id) {
          idx = i;
          break;
        }
      }
      if (idx < 0) return;
      let targetIdx: number;
      if (event.key === 'Home') targetIdx = 0;
      else if (event.key === 'End') targetIdx = panels.length - 1;
      else {
        const delta = event.key === 'ArrowRight' ? 1 : -1;
        targetIdx = (idx + delta + panels.length) % panels.length;
      }
      const target = panels[targetIdx];
      if (!target || target.id === api.id) return;
      target.api.setActive();
      // 焦点跟随到新 active tab(roving:WAI-ARIA tablist 焦点须随选中移动)。best-effort:
      // setActive 触发重渲后该 tab tabIndex 变 0,下一帧用 data-panel-id 定位并聚焦。
      const targetId = target.id;
      // 在 tab 所在文档里找(popout 子窗的 tab 条经 portal 渲染,全局 document 是主窗,找不到 → 焦点不跟随)。
      const doc = rootRef.current?.ownerDocument ?? document;
      requestAnimationFrame(() => {
        const el = doc.querySelector<HTMLElement>(
          `[role="tab"][data-panel-id="${targetId}"]`,
        );
        el?.focus();
      });
    },
    [api, isMaximized, containerApi],
  );

  // 右键菜单(VSCode 标签右键:关闭 / 关闭其他 / 关闭右侧 / 全部关闭)。dock 面板无「已保存」概念,不列「关闭已保存」。
  // 先逐个跑关闭确认(终端运行中程序),全部放行后再统一经 api.close() 关闭(含关闭动画);任一确认取消 → 整批不关。
  // BDD: src/__tests__/tab-context-menu/
  const menuEntries = useCallback((): TabMenuEntry[] => {
    const panels = api.group.panels;
    const close = (kind: TabCloseKind) => () => {
      const ids = new Set(tabCloseTargets(panels, api.id, kind));
      void closePanelsInOrder(panels.filter((p) => ids.has(p.id)));
    };
    const index = panels.findIndex((p) => p.id === api.id);
    // 终端 tab 另有「重命名…」(VSCode 终端 tab 右键):激活该面板(内容未挂载的 lazy 面板随之挂载),由面板显示重命名框。
    const self = panels[index];
    const terminalSessionId =
      self?.view?.contentComponent === TERMINAL_PANEL_TYPE ? sessionIdFromPanel(self) : null;
    const rename: TabMenuEntry[] =
      terminalSessionId === null
        ? []
        : [
            {
              label: t('panels.terminal.rename'),
              opensFocusedInput: true,
              onSelect: () => {
                api.setActive();
                requestTerminalRename(terminalSessionId);
              },
            },
            'separator',
          ];
    return [
      ...rename,
      // 关闭类项可能弹关闭确认(终端运行中程序;菜单项都在焦点先回 tab 后执行,确认框拿到初始焦点,见 TabContextMenu)
      // 右侧键位取当前生效绑定(菜单打开时构建;同编辑器 tab 右键「关闭 ⌘W」)
      {
        label: t('shell.tab.ctx.close'),
        onSelect: close('close'),
        shortcut: commandHotkeyText(coApp.commands.get(CLOSE_ACTIVE_EDITOR_COMMAND_ID)),
      },
      { label: t('shell.tab.ctx.close_others'), onSelect: close('others'), disabled: panels.length <= 1 },
      { label: t('shell.tab.ctx.close_right'), onSelect: close('right'), disabled: index >= panels.length - 1 },
      // 与「关闭右侧」同组、无分隔线(VSCode EditorTitleContext 1_close 组)
      { label: t('shell.tab.ctx.close_all'), onSelect: close('all') },
      ...groupSizeMenuEntries(containerApi, api.group, t),
    ];
  }, [api, containerApi, t]);

  // 菜单关闭后焦点回本组活动面板的内容(同编辑器 tab,VSCode onTabContextMenu onHide → activeGroup.focus();右键按下把焦点移到了
  // tab 上,还原到 tab 则之后键入不进面板)。按本 tab 所在组,不跨窗口(popout 子窗里的菜单不把焦点送回主窗)。
  const focusGroupContent = useCallback((): boolean => {
    const shown = api.group.activePanel;
    return shown ? focusPanelContent(shown.api) : false;
  }, [api]);

  return (
    <TabContextMenu entries={menuEntries} focusOnClose={focusGroupContent}>
    <div
      ref={rootRef}
      // a11y(A119):Dock tab 须有 tab 语义 + 键盘模型。role=tab + aria-selected 暴露选中态;
      // roving tabIndex(每组正显示的 tab 在 Tab 顺序,非活动组同样;VSCode 同);Enter/Space 激活(切到该 tab)。dockview 用
      // pointer 激活,这里补等价键盘入口。
      role="tab"
      aria-selected={selected}
      aria-labelledby={titleId}
      aria-describedby={dirty ? dirtyId : undefined}
      // 悬停显示完整标题(窄组里标题被截断;VSCode tab 悬停提示 = 编辑器标题)
      title={title}
      tabIndex={selected ? 0 : -1}
      // a11y(A120):data-panel-id 供方向键导航后焦点跟随定位新 active tab。
      data-panel-id={api.id}
      onKeyDown={handleKeyDown}
      className="group/tab relative flex h-full min-w-0 cursor-pointer items-center gap-2 pl-3 pr-2 text-sm text-fg"
      onPointerDown={handlePointerDown}
      onMouseDown={handleMouseDown}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
    >
      {/* 标题是普通 span(不挂 layoutId):dockview 换组复用同一 tab DOM,不会有「跨组飞行」;VSCode 也没有这类动效。
          active ↔ inactive 保持同一个 DOM 节点:点非活动 tab 的标题时 dockview 在 pointerdown 里就激活面板,若此时换掉
          按下的节点,Chromium 不再派发 click → 焦点进不了编辑区。BDD: src/__tests__/dock-panel-switch-keep-view/ */}
      <span id={titleId} className="min-w-0 truncate select-none">
        {title}
      </span>
      {/* tab 的子元素按 ARIA 是 presentational,不能有可聚焦控件(axe nested-interactive):退出缩放 / 关闭用不可聚焦的
          span[role=button] 套 design IconButton 的样式(wm-icon-button),只作鼠标点击目标;键盘走 tab 上的 Delete /
          Escape(最大化态)/ ⇧⌘Enter。按下 preventDefault:不抢焦点、不起拖拽。 */}
      {isMaximized && (
        // iTerm2-style maximize indicator. 只在 group maximized 时显示,放在 close 前。
        // 不靠 hover 隐藏 — 这是状态指示,需要始终可见。点击 = exit zoom。
        <span
          role="button"
          className="wm-icon-button text-fg-muted hover:text-fg"
          data-size="xs"
          aria-label={t('shell.tab.exit_zoom')}
          title={t('shell.tab.exit_zoom')}
          data-testid="tab-maximize-indicator"
          onPointerDown={(e) => e.preventDefault()}
          onClick={onExitMaximize}
        >
          {EXIT_ZOOM_ICON}
        </span>
      )}
      <span
        role="button"
        data-size="xs"
        // a11y(A105):icon-only 关闭按钮可访问名须本地化(原硬编码英文 `Close ${title}`,
        // zh/ko 界面 SR 读英文);含 title 区分多 tab。
        aria-label={t('shell.tab.close', { title })}
        title={closeTooltip}
        // 极窄组(dockview.css 容器查询)隐藏,让出宽度给标题;仍可 ⌘W / 中键 / Delete 关闭。
        data-tab-close=""
        onPointerDown={(e) => e.preventDefault()}
        onClick={onClose}
        // 激活 / 未保存的 tab 常显(同编辑器 tab,TabNav);其余悬停时显示。
        className={`wm-icon-button${active || dirty ? '' : ' opacity-0 group-hover/tab:opacity-100'}`}
      >
        {/* 未保存:● 与 ✕ 同一个控件,未悬停画 ●、悬停换 ✕(同 TabNav,dockview.css);读屏经 tab 的 aria-describedby 报未保存 */}
        {dirty && (
          <span className="wm-tab-nav-item__dirty-dot" id={dirtyId} aria-label={t('panels.editor.unsaved_indicator')} />
        )}
        {CLOSE_TAB_ICON}
      </span>
      {active && (
        // 顶部 accent line(VSCode workbench tab 风格)。放底部会与下一行
        // EditorHeader 的 TabNav active underline 视觉撞,形成"双下划线"。
        // key=组:换组后重挂载,登记到新组的 layoutId(同一节点改 layoutId,motion 仍留在旧组的栈里)
        <m.span
          key={groupId}
          layoutId={tabIndicatorLayoutId(groupId)}
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-accent"
          transition={TAB_INDICATOR_SPRING}
        />
      )}
    </div>
    </TabContextMenu>
  );
}
