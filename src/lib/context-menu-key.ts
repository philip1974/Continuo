// 键盘打开右键菜单:Shift+F10 / 菜单键(Windows / Linux 约定,mac 上同样可用;VSCode 同)。
// 终端(terminal-hotkeys)与 tab 右键菜单共用。

export interface ContextMenuKeyLike {
  readonly type: string;
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly isComposing?: boolean;
}

export function isContextMenuKey(event: ContextMenuKeyLike): boolean {
  if (event.type !== 'keydown' || event.isComposing === true) return false;
  if (event.key === 'ContextMenu') return true;
  return event.key === 'F10' && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
}

/**
 * 「正在录制按键」的元素标记(如快捷键页录制中的搜索框):焦点在其内时 ⇧F10 / 菜单键是要录下的组合,
 * mac 的编辑菜单键盘入口(edit-context-menu-key,文档捕获阶段、先于录制元素自己的 keydown)据此让行。
 */
export const RECORDING_KEYS_ATTR = 'data-recording-keys';

/** 最近的滚动容器祖先(overflow auto / scroll)。 */
function scrollContainerOf(el: HTMLElement): HTMLElement | null {
  const view = el.ownerDocument.defaultView;
  if (!view) return null;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const s = view.getComputedStyle(p);
    if (/auto|scroll/.test(`${s.overflow} ${s.overflowY} ${s.overflowX}`)) return p;
  }
  return null;
}

/**
 * 在元素左下角派发 contextmenu(Radix ContextMenu 按事件坐标定位菜单)。坐标夹到最近滚动容器的可视矩形内:元素被滚出视口
 *(虚拟列表常驻渲染的焦点行)时菜单贴在列表靠近它的一侧边缘,不画到窗口外(VSCode 锚在焦点元素、layout2d 把菜单夹进窗口;
 * 这里夹进列表)。不滚动列表(用户滚开的位置保持)。
 */
export function dispatchContextMenuAt(el: HTMLElement): void {
  const r = el.getBoundingClientRect();
  let x = r.left;
  let y = r.bottom;
  const box = scrollContainerOf(el)?.getBoundingClientRect();
  if (box) {
    x = Math.min(Math.max(x, box.left), box.right);
    y = Math.min(Math.max(y, box.top), box.bottom);
  }
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
}

/**
 * 事件目标是否可编辑文本控件(input / textarea / select / contenteditable):这类元素上右键 / Shift+F10 留给原生编辑菜单
 *(main edit-context-menu),外层列表行的自定义菜单不接管(VSCode 设置项输入框里右键同样是剪切 / 复制 / 粘贴)。
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}
