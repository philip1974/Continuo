// 菜单浮层的共享外观(Explorer / 终端 / tab 与列表行右键菜单、DropdownMenu「⋯」):panel 底 + line 描边 + shadow-popover
//(两主题各有取值)。高度不超过可用空间,超出时菜单内纵向滚动(VSCode 上下文菜单同:窗口矮时菜单限高、出现滚动条);
// 键盘 ↓ / End 把焦点移到屏外的项时,focus() 自带滚动使其可见。BDD: src/__tests__/menu-overflow-scroll/
// 层级 z-modal(高于 toast 的 --z-toast):菜单盖在通知之上(VSCode 同),右下角 toast 不挡菜单项。菜单 portal 到 body 末尾,
// 在对话框里打开的菜单与对话框同层、DOM 序在后,仍在对话框之上。BDD: src/__tests__/unified-toast-notification/(T23)

/** 浮层外观 + 层级 + 纵向滚动(不含最小宽 / 最大高:各菜单自定)。 */
export const MENU_SURFACE_CLASS_NAME =
  'z-modal overflow-x-hidden overflow-y-auto overscroll-contain rounded-md border border-line bg-panel py-1 shadow-popover outline-none';

/**
 * Radix ContextMenu.Content:最大高 = Radix 按视口与锚点算出的可用高度(`--radix-context-menu-content-available-height`,
 * 已扣除翻转 / 平移后的可用空间)。
 */
export const CONTEXT_MENU_CONTENT_CLASS_NAME = `min-w-[180px] max-h-[var(--radix-context-menu-content-available-height)] ${MENU_SURFACE_CLASS_NAME}`;

/**
 * Radix ContextMenu.Content 的 ref:菜单开着时外部拖入(Finder 等)进入该文档即关闭菜单(在菜单上派发 Esc,同按 Esc 关闭,
 * 焦点还原照旧)。Radix 模态菜单令 body pointer-events:none,拖放命中只剩 <html>,树 / 编辑器 / 终端都收不到 dragover / drop,
 * 落到窗口级 drop(文件在编辑器打开、文件夹换掉工作区);关掉后 body 指针事件恢复,之后的 dragover / drop 落到实际元素。
 * VSCode macOS 右键菜单是原生模态菜单,开始外部拖入之前菜单已关闭。菜单开着时应用内无法开始拖动,dragenter 只会来自外部。
 * 监听挂在菜单所在文档(popout 子窗的菜单画在子窗),菜单卸载即移除(React 19 ref 清理)。BDD: src/__tests__/os-file-drop/
 */
export function dismissMenuOnDragEnter(content: HTMLElement | null): (() => void) | undefined {
  if (content === null) return undefined;
  const doc = content.ownerDocument;
  const onDragEnter = () => {
    const KeyboardEventCtor = doc.defaultView?.KeyboardEvent ?? KeyboardEvent;
    content.dispatchEvent(new KeyboardEventCtor('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  };
  doc.addEventListener('dragenter', onDragEnter, { capture: true, once: true });
  return () => doc.removeEventListener('dragenter', onDragEnter, { capture: true });
}

/** 菜单离视口底边至少留的距离(px)。 */
export const MENU_VIEWPORT_MARGIN = 4;

/** 按锚点顶边(视口坐标)算 position:fixed 菜单的最大高度(视口高 - 顶边 - 边距,至少 0)。 */
export function menuMaxHeightBelow(top: number, viewportHeight: number): number {
  return Math.max(0, viewportHeight - top - MENU_VIEWPORT_MARGIN);
}
