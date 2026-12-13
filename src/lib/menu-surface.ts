// 菜单浮层的共享外观(Explorer / 终端 / tab 与列表行右键菜单、DropdownMenu「⋯」):panel 底 + line 描边 + shadow-popover
//(两主题各有取值)。高度不超过可用空间,超出时菜单内纵向滚动(VSCode 上下文菜单同:窗口矮时菜单限高、出现滚动条);
// 键盘 ↓ / End 把焦点移到屏外的项时,focus() 自带滚动使其可见。BDD: src/__tests__/menu-overflow-scroll/
// 层级 z-modal(高于 toast 的 --z-toast):菜单盖在通知之上(VSCode 同),右下角 toast 不挡菜单项。菜单 portal 到 body 末尾,
// 在对话框里打开的菜单与对话框同层、DOM 序在后,仍在对话框之上。BDD: src/__tests__/unified-toast-notification/(T23)

import { useCallback } from 'react';

/** 浮层外观 + 层级 + 纵向滚动(不含最小宽 / 最大高:各菜单自定)。 */
export const MENU_SURFACE_CLASS_NAME =
  'z-modal overflow-x-hidden overflow-y-auto overscroll-contain rounded-md border border-line bg-panel py-1 shadow-popover outline-none';

/**
 * Radix ContextMenu.Content:最大高 = Radix 按视口与锚点算出的可用高度(`--radix-context-menu-content-available-height`,
 * 已扣除翻转 / 平移后的可用空间)。
 */
export const CONTEXT_MENU_CONTENT_CLASS_NAME = `min-w-[180px] max-h-[var(--radix-context-menu-content-available-height)] ${MENU_SURFACE_CLASS_NAME}`;

/**
 * 返回 Radix ContextMenu.Content 的 ref:菜单开着时外部拖入(Finder 等)进入该文档、或菜单所在窗口失焦,即调用 close 关闭菜单。
 *
 * 窗口失焦:VSCode contextMenuHandler.ts 在菜单所在窗口(targetWindow)BLUR 时 hideContextView(切到别的应用 / 别的窗口,
 * 含 popout 子窗与主窗之间切换);Radix DismissableLayer 不监听 window blur,菜单会留在失焦窗口上。
 * BDD: src/__tests__/hotkey-menu-suppression/
 *
 * 外部拖入:
 * Radix 模态菜单令 body pointer-events:none,拖放命中只剩 <html>,树 / 编辑器 / 终端都收不到 dragover / drop,
 * 落到窗口级 drop(文件在编辑器打开、文件夹换掉工作区);关掉后 body 指针事件恢复,之后的 dragover / drop 落到实际元素。
 * VSCode macOS 右键菜单是原生模态菜单,开始外部拖入之前菜单已关闭。菜单开着时应用内无法开始拖动,dragenter 只会来自外部。
 *
 * close 须稳定(useCallback),做法:调用方自己的 open 状态置 false、不再渲染 Portal / Content(Radix ContextMenu.Root 不支持
 * 受控 open,其内部 open 留作 true,下次右键照常回调 onOpenChange(true);触发区 data-state 由调用方按自己的 open 覆盖)。
 * 内容卸载走与按 Esc 关闭相同的路径(DismissableLayer 卸载还原 body 样式,FocusScope 卸载调 onCloseAutoFocus 还原焦点)。
 * 不派发合成 Esc:合成 keydown 会经 portal 冒泡到 React 祖先(资源管理器树容器 Esc 关掉查找条、记一次用户按键),
 * window 捕获阶段的录屏浮层也会显示一次 Escape。
 * 监听挂在菜单所在文档 / 窗口(popout 子窗的菜单画在子窗),菜单卸载即移除(React 19 ref 清理)。BDD: src/__tests__/os-file-drop/
 */
export function useDismissContextMenu(close: () => void): (content: HTMLElement | null) => (() => void) | undefined {
  return useCallback(
    (content: HTMLElement | null) => {
      if (content === null) return undefined;
      const doc = content.ownerDocument;
      const win = doc.defaultView;
      const onDragEnter = () => close();
      // 非捕获监听:元素的 blur 不冒泡,只有 window 自身失焦会到这里。
      const onBlur = () => close();
      doc.addEventListener('dragenter', onDragEnter, { capture: true, once: true });
      win?.addEventListener('blur', onBlur);
      return () => {
        doc.removeEventListener('dragenter', onDragEnter, { capture: true });
        win?.removeEventListener('blur', onBlur);
      };
    },
    [close],
  );
}

/**
 * 挂到上下文菜单触发区的 contextmenu(在 Radix 打开菜单之前):焦点已丢失(body / 已脱离文档)或还在另一个菜单里时,把焦点给
 * 右键处最近的可聚焦元素(须在触发区内)。菜单开着时右键别处:模态菜单令 body pointer-events:none,按下不移动焦点,打开前的
 * 焦点是旧菜单的项(随之卸载)或 body,新菜单关闭后的焦点还原会落到 body(键盘失灵)。VSCode:右键行 / tab 焦点移到该处,
 * 菜单关闭后回到它。焦点在别处(右键按下已决定)不动。BDD: src/__tests__/tab-context-menu/
 */
export function focusContextMenuTargetIfLost(e: { target: EventTarget; currentTarget: Element }): void {
  const doc = e.currentTarget.ownerDocument;
  const active = doc.activeElement;
  const lost = active == null || active === doc.body || !active.isConnected || active.closest('[role="menu"]') !== null;
  if (!lost) return;
  // 子窗元素属子窗 realm:不用 instanceof Element
  const target = (e.target as Partial<Element>).closest?.('[tabindex]') as HTMLElement | null | undefined;
  if (target && e.currentTarget.contains(target)) target.focus({ preventScroll: true });
}

/** 菜单离视口底边至少留的距离(px)。 */
export const MENU_VIEWPORT_MARGIN = 4;

/** 按锚点顶边(视口坐标)算 position:fixed 菜单的最大高度(视口高 - 顶边 - 边距,至少 0)。 */
export function menuMaxHeightBelow(top: number, viewportHeight: number): number {
  return Math.max(0, viewportHeight - top - MENU_VIEWPORT_MARGIN);
}
