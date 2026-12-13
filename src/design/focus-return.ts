/**
 * 浮层(对话框 / 菜单)关闭后的焦点还原目标。打开时记下焦点元素及其祖先链;关闭时它仍在文档里 → 还给它;已被移除
 *(如资源管理器重命名输入框:命令面板打开时输入框失焦即提交重命名并卸载)→ 沿记下的祖先链找第一个仍在文档里的祖先,
 * 取其中的 roving 焦点项(`tabindex="0"`,如树 / 列表的当前行),没有则取它自身(带 tabindex 时)。
 * 对齐 VSCode QuickInputController.hide:原焦点元素不可见时沿父链找可见的元素聚焦。祖先链在打开时记:元素被移除后
 * parentElement 链已断,关闭时再找就找不回原来所在的面板。不越过 body(那里随便一个 tabindex=0 都不是原来的位置)。
 */
export interface FocusReturn {
  readonly element: HTMLElement;
  readonly ancestors: readonly HTMLElement[];
}

export function captureFocusReturn(element: HTMLElement | null): FocusReturn | null {
  if (element === null || typeof element.focus !== 'function') return null;
  const body = element.ownerDocument.body;
  if (element === body) return null;
  const ancestors: HTMLElement[] = [];
  for (let el = element.parentElement; el !== null && el !== body; el = el.parentElement) ancestors.push(el);
  return { element, ancestors };
}

export function focusReturnTarget(ret: FocusReturn): HTMLElement | null {
  if (ret.element.isConnected) return ret.element;
  for (const el of ret.ancestors) {
    if (!el.isConnected) continue;
    const roving = el.querySelector<HTMLElement>('[tabindex="0"]');
    if (roving !== null) return roving;
    if (el.hasAttribute('tabindex')) return el;
  }
  return null;
}
