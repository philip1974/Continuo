// 按键是否落在打开的菜单(role="menu":Radix 右键菜单 / 自研 DropdownMenu)里。菜单开着时焦点在菜单内,按键由菜单处理,
// 工作台快捷键不在背后执行(对齐 VSCode 上下文菜单)。BDD: src/__tests__/hotkey-menu-suppression/
// 不用 instanceof Element:popout 子窗的节点属于子窗 realm,主窗的 Element 构造器认不出。
export function isInsideMenu(target: EventTarget | null | undefined): boolean {
  const el = target as Partial<Element> | null | undefined;
  return typeof el?.closest === 'function' && el.closest('[role="menu"]') !== null;
}

/**
 * 行内输入框(资源管理器重命名 / 新建)出现时聚焦:同步聚焦(VSCode InlineEditInputBox 构造时同步 focus),F2 / 按钮 / 命令打开后
 * 紧跟的按键直接进输入框,不先落到树上(类型跳转挪走焦点行、Enter 打开文件)。例外:此刻焦点在打开的菜单里或已丢失(右键菜单
 * 刚选了一项)→ 下一帧再聚焦 —— Radix 关菜单后在定时器里把焦点还给触发元素,同步聚焦会被它抢走(输入框失焦即提交 / 放弃)。
 * 下一帧之前输入框已经获得过焦点(用户点进去了)→ 下一帧不再聚焦:焦点此后若已移走是用户的选择,抢回会让失焦提交 / 放弃落空
 * (也不重设重命名的预选)。不按「下一帧时焦点在哪」判断 —— 菜单还原后焦点在树行上,正是要从它那里拿过来的。
 * 返回取消函数。
 */
export function focusInlineInput(el: HTMLElement, focus: () => void): () => void {
  const doc = el.ownerDocument;
  const active = doc.activeElement;
  if (active !== null && active !== doc.body && !isInsideMenu(active)) {
    focus();
    return () => {};
  }
  const onFocus = () => cancel();
  const raf = requestAnimationFrame(() => {
    el.removeEventListener('focus', onFocus);
    focus();
  });
  const cancel = () => {
    cancelAnimationFrame(raf);
    el.removeEventListener('focus', onFocus);
  };
  el.addEventListener('focus', onFocus);
  return cancel;
}
