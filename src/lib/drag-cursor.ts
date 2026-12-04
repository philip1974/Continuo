/**
 * 拖动分隔条期间全局强制光标(同 VSCode sash.ts onPointerStart:往文档注入 `* { cursor: X !important; }`,松开移除;
 * 修 microsoft/vscode#21675)。只设 body cursor 时,指针经过自带 cursor 的元素(cursor:pointer 按钮 / 链接等)会被它们覆盖;
 * dockview 拖动时视图 pointer-events:none,指针拖出分隔条后也变回箭头。返回释放函数(可重复调用)。
 * BDD: src/__tests__/dock-group-sizes/(sash-drag-cursor)、src/__tests__/use-column-resize/
 */
export function forceDragCursor(doc: Document, cursor: 'col-resize' | 'row-resize'): () => void {
  const style = doc.createElement('style');
  style.textContent = `* { cursor: ${cursor} !important; }`;
  doc.head.append(style);
  return () => style.remove();
}
