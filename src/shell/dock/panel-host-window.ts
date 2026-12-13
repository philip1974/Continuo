// dock 面板所在窗口:popout 弹出 / 收回(含面板换到另一组)只移动面板 DOM、不重挂组件,挂载时取到的窗口会过期。
// 挂载后取根元素所在文档的窗口;面板 onDidLocationChange 后等移动落定(同终端拖放 topic-25 的 microtask)重新取。
// 用途:按所在窗口建立的观察(ResizeObserver 等)放进 effect 依赖,换窗口后用新窗口重建 —— 主窗的 ResizeObserver
// 观察子窗里的元素要等主窗下一次渲染才派发。
import { useEffect, useState, type RefObject } from 'react';
import type { DockviewPanelApi } from 'dockview-react';

export type PanelLocationApi = Pick<DockviewPanelApi, 'onDidLocationChange'>;

/** onMoved:移动落定后、更新窗口前调用(须引用稳定;EditorPanel 借此重绑编辑器 root,共用同一个订阅)。 */
export function usePanelHostWindow(
  api: PanelLocationApi | undefined,
  rootRef: RefObject<Element | null>,
  onMoved?: () => void,
): Window | null {
  const [hostWindow, setHostWindow] = useState<Window | null>(null);
  useEffect(() => setHostWindow(rootRef.current?.ownerDocument.defaultView ?? null), [rootRef]);
  useEffect(() => {
    if (!api) return;
    const sub = api.onDidLocationChange(() =>
      queueMicrotask(() => {
        onMoved?.();
        setHostWindow(rootRef.current?.ownerDocument.defaultView ?? null);
      }),
    );
    return () => sub.dispose();
  }, [api, rootRef, onMoved]);
  return hostWindow;
}
