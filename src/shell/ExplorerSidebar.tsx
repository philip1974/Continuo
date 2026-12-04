// Explorer 固定侧边栏(VSCode 风),挂在 IconSidebar 右侧、Dockview 左侧。
// 不参与 Dockview 拖拽。右边 4px 拖拽条改宽度,clamp 200-500;
// sidebarOpen / sidebarWidth 由 explorer.json 持久化(layoutUi 字段)。
// 窄窗口让位(同 VSCode):显示宽度另受窗口宽约束,给 dock 区留「一个编辑组 EDITOR_MIN_WIDTH + 其它组最小宽」,保存值不变;
// 缩到最小宽 dock 仍放不下(多组并排的窄窗口)→ 侧栏收起(同 VSCode 侧栏 snap)。
// 文件树下方是可折叠的「大纲」分区(VSCode 资源管理器视图容器里的 Outline 视图;BDD: src/__tests__/markdown-outline/)。

import { useLayoutEffect, useRef, useState } from 'react';
import { Explorer } from '@/panels/Explorer';
import { OutlineSection } from '@/panels/Outline/OutlineView';
import { ExplorerVisibleContext } from '@/panels/Explorer/visibility';
import {
  SIDEBAR_MIN_WIDTH,
  sidebarFitsBesideDock,
  sidebarMaxWidthFor,
  useLayoutUiStore,
} from '@/stores/layout-ui.store';
import { useDockMinimumWidth } from '@/shell/dock/dock-minimum-width';
import { toggleSidebarVisibility } from '@/panels/Explorer/explorer-commands';
import { noteSidebarFocus } from '@/shell/focus-parts';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useColumnResize, clampWidth } from '@/lib/use-column-resize';
import { observeLayout } from '@/lib/observe-layout';
import { useT } from '@/i18n';

// a11y(A14):键盘调宽步长。Arrow=±STEP,Home/End=min/max。
const RESIZE_STEP = 16;

/** keptRoot 哨兵:尚无「对用户显示过」的文件树可保活。 */
const NONE = Symbol('none');

/**
 * 轻量 shell(打磨 R50,仿 R32/R33/R49):外层只订阅 sidebarOpen 与 workspace root,不订阅 sidebarWidth。
 * 宽度订阅、resize handler、useT 都在仅打开时挂载的 ExplorerSidebarResizer 里。
 *
 * perf(保活):关闭时**保持**用户看过的文件树挂载,只把 aside 置 hidden(display:none)。此前关闭
 * 即卸载 → 每次显隐 toggle 都对每个展开目录 unwatchDir,重开时 useTree 新实例丢 asyncDataLoader
 * 缓存、根与每个展开目录各 listDir(带 stat)+ watchDir,滚动位置丢失。保活期间 watcher 仍在(树
 * 不会陈旧),FolderTree 经 ExplorerVisibleContext 得知隐藏,把 dir-changed 刷新延后到再次显示。
 *
 * 只保活「对用户显示过、且 root 未变」的那棵树(keptRoot):启动即关闭、hydrate 前首帧开而 hydrate
 * 后关(首帧 root 尚为 null)、隐藏期间换了 root —— 这些情况下隐藏态不挂载文件树,不做任何 IO,
 * 与原先关闭即不渲染一致。编辑器 tab 的外部修改同步不受影响:其 root watcher 由 MainApp 的
 * useExternalSyncRootWatch 独立持有。
 */
export function ExplorerSidebar() {
  const open = useLayoutUiStore((s) => s.sidebarOpen);
  const root = useWorkspaceStore((s) => s.root);
  const [keptRoot, setKeptRoot] = useState<string | null | typeof NONE>(() =>
    open ? root : NONE,
  );
  // render 期同步本组件 state(React 支持的派生模式):打开时记录当前显示的 root;关闭后 root 变了即放弃保活。
  if (open) {
    if (keptRoot !== root) setKeptRoot(root);
  } else if (keptRoot !== NONE && keptRoot !== root) {
    setKeptRoot(NONE);
  }
  const keepAlive = !open && keptRoot !== null && keptRoot === root;
  if (!open && !keepAlive) return null;

  return (
    // data-workbench-part:F6 / ⇧F6 区域切换的「侧栏」区域(src/shell/focus-parts.ts);hidden 时跳过。
    // role=none:不作 complementary 地标(VSCode workbench.ts 侧栏 part role=none,减少读屏啰嗦;地标只有 dock 区的 main)。
    <aside
      role="none"
      data-workbench-part="sidebar"
      hidden={!open}
      // 记下上次获焦的视图(data-sidebar-view):⌘0 / F6 进侧栏时回到它(focus-parts noteSidebarFocus)
      onFocus={(e) => noteSidebarFocus(e.target)}
      className="relative flex shrink-0 flex-col border-r border-line bg-canvas"
    >
      <ExplorerVisibleContext.Provider value={open}>
        {/* Explorer 是 memo 组件且无 props:shell 重渲(开关)不级联重渲文件树,只经 context 通知可见性。 */}
        <div data-sidebar-view="explorer" className="min-h-0 flex-1">
          <Explorer />
        </div>
        <OutlineSection />
      </ExplorerVisibleContext.Provider>
      {open && <ExplorerSidebarResizer />}
    </aside>
  );
}

/**
 * 仅打开时挂载:订阅 sidebarWidth,命令式写 aside 宽度(layout effect,首帧绘制前生效),并渲染右边
 * 拖拽条。宽度变化只重渲本组件,不碰 aside 内的文件树。
 * 显示宽度 = clamp(MIN, sidebarWidth, sidebarMaxWidthFor(窗口宽 − 侧栏左边缘, dock 网格最小宽)):监听窗口 resize / 侧栏左边缘
 * 移动(活动栏显隐)/ dock 布局变化重算,保存的 sidebarWidth 不动(窗口放大后恢复);键盘 / 拖拽以显示宽度为起点、以有效上限为上限。
 * 侧栏缩到最小宽 dock 仍放不下 → 收起(sidebarOpen=false,同 VSCode 侧栏 snap;只在「放得下 → 放不下」的变化时收起,
 * 用户在窄窗口里再打开不会被立刻收回;布局恢复(启动 / dock 重建 / popout 恢复 / 切换 root 后的快照恢复)造成的变化不算)。
 * aside 经拖拽条的 parentElement 取得:挂载时父级 aside 的 ref 晚于子组件 layout effect 才挂上,
 * 而本组件自己 DOM 节点的 ref 在其 layout effect 前已就绪。
 */
function ExplorerSidebarResizer() {
  const t = useT();
  const width = useLayoutUiStore((s) => s.sidebarWidth);
  const setWidth = useLayoutUiStore((s) => s.setSidebarWidth);
  const resizeLabel = t('shell.aria.drag_resize');

  const handleRef = useRef<HTMLDivElement>(null);
  // 侧栏可用宽度(侧栏左边缘到窗口右边缘);null = 尚未按实际位置量过(首帧按窗口宽估,layout effect 里校正)。
  const [measured, setAvailable] = useState<number | null>(null);
  const available = measured ?? window.innerWidth;
  const { width: dockMin, settled: dockSettled } = useDockMinimumWidth();
  const switchingRoot = useWorkspaceStore((s) => s.rootSwitchesPending > 0);
  useLayoutEffect(() => {
    const aside = handleRef.current?.parentElement;
    const win = aside?.ownerDocument.defaultView;
    if (!aside || !win) return;
    const measure = () => setAvailable(win.innerWidth - aside.getBoundingClientRect().left);
    measure();
    // 窗口宽不变而侧栏左边缘移动(显示 / 隐藏活动栏,含启动时设置晚到)时右侧 dock 区随之伸缩:观察所在行与右侧 dock 区
    return observeLayout(win, [aside.parentElement, aside.nextElementSibling], measure);
  }, []);
  const max = sidebarMaxWidthFor(available, dockMin);
  const displayWidth = clampWidth(width, SIDEBAR_MIN_WIDTH, max);

  // 「放得下 → 放不下」时收起;首次量到的结果只记录(打开时已放不下 = 用户在窄窗口里主动打开,不收回)。
  // 布局在被恢复(dock 布局尚未恢复 / popout 恢复在途 —— 启动、dock 重建;同一窗口切换 root 后按文件夹快照恢复侧栏 / 编辑器组):
  // 网格最小宽是空网格的 0 或恢复途中的值,不记基准、并清掉旧基准,恢复完成后重新记 —— 否则启动时先记下「放得下」(0),布局恢复后
  // 变成「放不下」就把用户在窄窗口里打开的侧栏收起并写进持久化。
  const fits = measured === null || !dockSettled || switchingRoot ? null : sidebarFitsBesideDock(measured, dockMin);
  const fitsRef = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    if (fits === null) {
      fitsRef.current = null;
      return;
    }
    const prev = fitsRef.current;
    fitsRef.current = fits;
    // 同 ⌘B 隐藏:侧栏里有焦点 → 交给活动 dock 面板,不落 body
    if (prev === true && !fits && useLayoutUiStore.getState().sidebarOpen) {
      toggleSidebarVisibility(handleRef.current?.ownerDocument ?? document);
    }
  }, [fits]);

  useLayoutEffect(() => {
    const aside = handleRef.current?.parentElement;
    if (aside) aside.style.width = `${displayWidth}px`;
  }, [displayWidth]);

  const startResize = useColumnResize({
    getCurrent: () => displayWidth,
    setCurrent: setWidth,
    min: SIDEBAR_MIN_WIDTH,
    max,
  });

  return (
    // 拖拽条:右边 4px 透明带,hover 显示 sky 高光.
    <div
      ref={handleRef}
      role="separator"
      aria-orientation="vertical"
      aria-label={resizeLabel}
      // a11y(A14):separator 此前只 onMouseDown,键盘用户无法聚焦/调宽,AT 不知范围/值。
      // 加 tabIndex + aria-valuemin/max/now(window-splitter 模式)+ Arrow/Home/End 键盘调宽。
      tabIndex={0}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={max}
      aria-valuenow={displayWidth}
      // pointer 事件 + touch-none:触摸也能拖(只听 mouse 事件时触摸拖动无兼容 mousemove;同 dock 分隔条)
      onPointerDown={startResize}
      // 鼠标按下不把焦点抢到分隔条、不起文本选择(同 VSCode sash.ts 在 mousedown 上 EventHelper.stop);不取消 pointerdown,
      // 否则兼容 mouse 事件不派发,屏幕录制模式不显示鼠标圆圈
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        // 带 ⌘ / Ctrl / Alt 的方向键交给全局绑定(如 ⌥⌘← / ⌥⌘→ 切编辑器),不调宽
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        let next: number | null = null;
        if (e.key === 'ArrowLeft') next = displayWidth - RESIZE_STEP;
        else if (e.key === 'ArrowRight') next = displayWidth + RESIZE_STEP;
        else if (e.key === 'Home') next = SIDEBAR_MIN_WIDTH;
        else if (e.key === 'End') next = max;
        if (next !== null) {
          e.preventDefault();
          setWidth(clampWidth(next, SIDEBAR_MIN_WIDTH, max));
        }
      }}
      title={resizeLabel}
      className="absolute top-0 right-0 z-10 h-full w-1 cursor-col-resize touch-none bg-transparent transition-colors hover:bg-sash-hover focus-visible:bg-focus-ring/60 focus-visible:outline-none"
    />
  );
}
