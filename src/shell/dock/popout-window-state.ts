// popout 子窗最大化 / 全屏重启恢复(renderer 侧)。main 在子窗状态变化时推 window:popout-state(子窗名 + 状态 + 普通矩形,
// 见 electron/main/popout-window-state.ts);写布局时,最大化 / 全屏的子窗 position 改用普通矩形(dockview 存的是子窗当时的
// 铺满屏幕的尺寸),并在 popout 组上标 windowMode(layout:write 摘出存旁挂文件,重启按它恢复)。普通状态同样用 main 推来的
// DIP 矩形(dockview 存的宽高是 CSS px,缩放非 0 时每次重启缩小)。VSCode 辅助窗口 createState() 同样按 getBounds() 存
// bounds + mode。BDD: src/__tests__/window-state-restore/popout-window-mode.spec.ts

import { isPopoutWindowStatePayload, type PopoutWindowState } from '@shared/window-channels';
import { coApi } from '@/lib/co-api';

const states = new Map<string, PopoutWindowState>();
const listeners = new Set<() => void>();

/** 主窗 renderer 启动时装上(dockview 建 popout 前)。返回退订。 */
export function installPopoutWindowStateTracking(): () => void {
  return coApi.window.onPopoutState((payload) => {
    if (!isPopoutWindowStatePayload(payload)) return;
    const prev = states.get(payload.name);
    states.set(payload.name, payload.state);
    // 普通 → 普通(移动 / 改尺寸)不单独标脏:dockview 自己会触发布局变更,写出时取这里的最新矩形。
    if ((prev?.mode ?? 'normal') !== payload.state.mode || payload.state.mode !== 'normal') {
      for (const l of [...listeners]) l();
    }
  });
}

/** 子窗状态变了、写出的布局随之变化(DockShell 据此标脏并防抖落盘)。返回退订。 */
export function onPopoutWindowStateChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** DockviewApi 用到的最小面。 */
interface StateApi {
  getGroup(id: string):
    | { readonly api: { readonly location: { readonly type: string; readonly getWindow?: () => Window } } }
    | undefined;
}

/** dockview position 的宽高(子窗 innerWidth / innerHeight,CSS px)按缩放倍率换回 DIP;倍率 1 / 非法 / 畸形 → 原样。 */
function cssSizeToDip(g: unknown, zoomFactor: number): unknown {
  const position = (g as { position?: unknown } | null)?.position as Record<string, unknown> | undefined;
  if (zoomFactor === 1 || !(zoomFactor > 0) || !Number.isFinite(zoomFactor)) return g;
  if (typeof position?.['width'] !== 'number' || typeof position['height'] !== 'number') return g;
  return {
    ...(g as object),
    position: {
      ...position,
      width: Math.round(position['width'] * zoomFactor),
      height: Math.round(position['height'] * zoomFactor),
    },
  };
}

/**
 * 写布局前:popout 组 position 统一成 DIP(同 VSCode 辅助窗口按主进程 getBounds() 记)。dockview 存的宽高是子窗
 * innerWidth / innerHeight(CSS px,缩放非 0 时被缩放倍率除掉),恢复时主进程按 DIP 建窗 → 每次重启按倍率缩小(第 145 轮)。
 * - 有 main 推来的状态:position 换成其普通矩形(DIP);最大化 / 全屏再标 windowMode。
 * - 还没有状态(推送未到):宽高按 zoomFactor(所有窗口统一的缩放倍率)换回 DIP。
 * 没有需要改的 → 原对象返回。popout 组在 toJSON 里按组 id(data.id)对应 api 里的组,组 → 子窗 → 子窗名 → main 推来的状态。
 */
export function withPopoutWindowStates<T>(layout: T, api: StateApi, zoomFactor = 1): T {
  const groups = (layout as { popoutGroups?: unknown }).popoutGroups;
  if (!Array.isArray(groups) || groups.length === 0) return layout;
  let changed = false;
  const next = groups.map((g: unknown) => {
    const id = (g as { data?: { id?: unknown } } | null)?.data?.id;
    if (typeof id !== 'string') return g;
    const location = api.getGroup(id)?.api.location;
    let name: string | undefined;
    try {
      name = location?.type === 'popout' ? location.getWindow?.().name : undefined;
    } catch {
      name = undefined; // 子窗已关
    }
    const state = name === undefined ? undefined : states.get(name);
    if (!state) {
      const next = cssSizeToDip(g, zoomFactor);
      if (next !== g) changed = true;
      return next;
    }
    changed = true;
    return state.mode === 'normal'
      ? { ...(g as object), position: { ...state.bounds } }
      : { ...(g as object), position: { ...state.bounds }, windowMode: state.mode };
  });
  return changed ? { ...layout, popoutGroups: next } : layout;
}

/** 测试用。 */
export function _resetPopoutWindowStates(): void {
  states.clear();
  listeners.clear();
}
