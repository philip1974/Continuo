// 触摸 / 笔长按打开右键菜单 = 在按下处右键(VSCode base/browser/touch.ts:长按派发 Contextmenu 手势,带 initialTarget,
// 由与右键相同的处理打开所按项的菜单)。
// Radix ContextMenuTrigger 的长按是触发区各自的 700ms 计时器,到时直接 onOpenChange(true),不派发 contextmenu:
// - 嵌套触发区(资源管理器空白处菜单包住行菜单)各启动一个计时器,右键时内层 preventDefault 让外层跳过的互斥不生效 → 两个菜单;
// - 触发区 / 行上 onContextMenu 里的目标登记(多选作用集、搜索活动行、tab 焦点还原 / popout 宿主、终端 popout 宿主)被跳过。
// 做法:触摸 / 笔按下时由最内层触发区记下按下的元素与坐标;计时器打开时不直接打开,改为在该元素上派发 contextmenu,
// 走右键同一路径(内层打开、外层跳过);外层计时器的打开忽略。之后系统若再派发 contextmenu(Windows 抬手)= 再右键同一处。
// BDD: src/__tests__/tab-context-menu/(long-press-context-menu.spec.tsx)

import { useState, type PointerEvent as ReactPointerEvent } from 'react';

/** 已被某个(最内层)触发区认领的触摸 / 笔按下(React 冒泡由内向外,先到者最内层)。 */
const claimedPresses = new WeakSet<Event>();

export interface LongPressContextMenu {
  /** 挂到 Menu.Trigger 的 onPointerDown(在 Radix 启动长按计时器之前)。 */
  readonly onPointerDown: (e: ReactPointerEvent) => void;
  /** 在 Menu.Trigger 的 onContextMenu 里调用(Radix 由 contextmenu 打开之前)。 */
  readonly onContextMenu: (e: { readonly nativeEvent: Event }) => void;
  /**
   * Menu.Root onOpenChange(true) 时调用:true = 由 contextmenu 打开,照常;false = Radix 长按计时器打开,
   * 本次不打开(最内层已改为派发 contextmenu 重新走打开路径,外层忽略)。
   */
  readonly acceptOpen: () => boolean;
}

function createLongPressContextMenu(): LongPressContextMenu {
  let press: { readonly target: Element; readonly clientX: number; readonly clientY: number } | null = null;
  let contextMenuEvent: Event | null = null;
  return {
    onPointerDown: (e) => {
      if (e.pointerType === 'mouse') return;
      const native = e.nativeEvent;
      if (claimedPresses.has(native)) {
        press = null;
        return;
      }
      claimedPresses.add(native);
      press = { target: e.target as Element, clientX: e.clientX, clientY: e.clientY };
    },
    onContextMenu: (e) => {
      contextMenuEvent = e.nativeEvent;
    },
    acceptOpen: () => {
      // Radix 在该 contextmenu 的同一次派发里同步打开;派发结束后 eventPhase 归 NONE,之后计时器的打开不算。
      if (contextMenuEvent !== null && contextMenuEvent.eventPhase !== 0) return true;
      const p = press;
      press = null;
      if (p?.target.isConnected) {
        // 子窗元素属子窗 realm:用元素所在窗口的 MouseEvent。
        const View = p.target.ownerDocument.defaultView?.MouseEvent ?? MouseEvent;
        p.target.dispatchEvent(new View('contextmenu', { bubbles: true, cancelable: true, clientX: p.clientX, clientY: p.clientY }));
      }
      return false;
    },
  };
}

/** 每个 Radix ContextMenu 触发区一份(稳定引用)。 */
export function useLongPressContextMenu(): LongPressContextMenu {
  return useState(createLongPressContextMenu)[0];
}
