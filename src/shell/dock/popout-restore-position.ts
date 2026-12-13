// popout 组恢复前的改写(fromJSON 之前):
// - 位置重启不漂移。dockview 6 序列化 popout 用 PopoutWindow.dimensions() —— 屏幕绝对坐标(screenX / screenY);
//   但 fromJSON 恢复走 addPopoutGroup,把 position 当成相对主窗视口再加一次主窗原点(`window.screenX + box.left`)→ 每次
//   重启子窗往右下漂主窗原点的距离。fromJSON 前减去主窗原点,dockview 加回后即为保存时的屏幕坐标。
// - 子窗 url 用当前构建的 popout url。dockview 把建窗时的完整 url(`file:///…/index.html?popout=1`)存进布局并原样
//   window.open;应用路径一变(mac App Translocation / 移动 .app / Windows portable / dev 端口变化)主进程按「与当前
//   renderer 入口完全一致」拒绝打开,popout 恢复失败、组被并回主窗。对齐 VSCode:辅助窗口状态只存位置,不存 url。
// BDD: src/__tests__/window-state-restore/popout-restore-position.spec.ts

interface PopoutPosition {
  left: number;
  top: number;
}

function isPosition(v: unknown): v is PopoutPosition {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as PopoutPosition).left === 'number' &&
    typeof (v as PopoutPosition).top === 'number'
  );
}

/**
 * 新弹出子窗的 addPopoutGroup position:dockview 默认取组元素 getBoundingClientRect()(相对主窗视口,CSS px)当
 * `window.screenX + left` 与宽高交给 window.open,主进程按 DIP 建窗 → 缩放非 0 时子窗按缩放倍率缩小、位置偏向主窗原点
 *(第 145 轮)。按缩放倍率换成 DIP(取整);倍率 1 / 非法 → undefined(dockview 默认即正确)。
 */
export function newPopoutPosition(
  rect: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  zoomFactor: number,
): { left: number; top: number; width: number; height: number } | undefined {
  if (zoomFactor === 1 || !(zoomFactor > 0) || !Number.isFinite(zoomFactor)) return undefined;
  return {
    left: Math.round(rect.left * zoomFactor),
    top: Math.round(rect.top * zoomFactor),
    width: Math.round(rect.width * zoomFactor),
    height: Math.round(rect.height * zoomFactor),
  };
}

/**
 * 返回恢复用的布局副本:popout 位置换算成相对 (originX, originY),每个 popout 组的 url 换成 popoutUrl;
 * 没有 popout 组时原样返回。
 */
export function popoutsForRestore<T>(layout: T, originX: number, originY: number, popoutUrl: string): T {
  const groups = (layout as { popoutGroups?: unknown }).popoutGroups;
  if (!Array.isArray(groups) || groups.length === 0) return layout;
  const next = groups.map((g: unknown) => {
    if (typeof g !== 'object' || g === null) return g;
    const position = (g as { position?: unknown }).position;
    return {
      ...g,
      url: popoutUrl,
      ...(isPosition(position)
        ? { position: { ...position, left: position.left - originX, top: position.top - originY } }
        : {}),
    };
  });
  return { ...layout, popoutGroups: next };
}
