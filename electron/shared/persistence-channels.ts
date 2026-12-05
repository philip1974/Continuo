// layout / explorer 持久化与窗口 id 的 IPC 通道名。main / preload 两侧 import 同一份
// (此前两侧各写字符串字面量,是唯一没有共享常量的通道族)。

export const LAYOUT_CHANNELS = {
  // invoke(renderer → main)
  READ: 'layout:read',
  WRITE: 'layout:write',
  // 关窗 / 退出握手:main → renderer 请求落盘,renderer → main 回执
  FLUSH_REQUEST: 'layout:flush-request',
  FLUSH_ACK: 'layout:flush-ack',
  // renderer → main:已订阅 flush 请求(DockShell 挂载完成)。main 只对上报过的窗口发请求并等回执。
  FLUSH_READY: 'layout:flush-ready',
  // renderer → main:本窗口关窗会丢的脏 tab 状态 `{ dirty, ids }`(变化时上报;形态见 parseDirtyState)。main 据此在关窗 /
  // 退出前弹「是否保存」确认;选保存时 FLUSH_REQUEST 带 `save: true`(不保存带 `discard: true`),FLUSH_ACK
  // 第二参带 `{ requestId, saveFailed, remaining?, state? }`(缺 requestId 的回执不结算;remaining:全部 flush 后仍有未保存改动,main 中止关闭)。
  DIRTY_STATE: 'layout:dirty-state',
} as const;

/**
 * 关窗脏态(renderer 经 DIRTY_STATE 上报、FLUSH_ACK 回执里的 remaining / state;main 经 parseDirtyState 运行时校验)。
 * main / preload / renderer 三处共用这一份形态。
 */
export interface DirtyState {
  /** 关窗会丢的脏 tab 数。 */
  readonly dirty: number;
  /**
   * 脏 tab 的身份 `${tabId}#${变脏代际}`(tabId = 文件路径)。main 按身份比较「本轮已接受」
   * 的范围(复审:只比数量会被同数量替换绕过;只比 tab id 会被「保存后再编辑同一文件」绕过)。
   */
  readonly ids: readonly string[];
  /**
   * 未计入 ids、依赖关窗 flush 才能落盘的脏 .md(autosave 开启的活动 tab;非空才有)。终审 P1:读盘挂起的网络卷上
   * flush 可能超时,未弹框的关闭此时不能放行(否则丢编辑);为空时超时照常放行(renderer 卡死也能关窗)。
   */
  readonly pendingAutoSave?: readonly string[];
  /**
   * pendingAutoSave 中按短延迟 afterDelay(≤ 1000ms)自动保存的子集(非空才有)。macOS 关闭按钮圆点不计它们
   *(VSCode window.ts hasShortAutoSaveDelay);崩溃 / 无响应框照样列出(renderer 卡死 / 崩溃时自动保存跑不了)。
   */
  readonly shortAutoSaveDelay?: readonly string[];
}

/** FLUSH_REQUEST(main → renderer)的 payload。 */
export interface FlushRequestPayload {
  readonly windowId: number;
  readonly save?: boolean;
  readonly discard?: boolean;
  /** discard 时:确认时未列入框的待 autosave .md 身份(flush 后仍脏 → renderer 回执 remaining)。 */
  readonly pendingAutoSave?: string[];
  /**
   * discard 时:确认框列出、用户选了「不保存」的脏 tab 身份。renderer 关窗 flush 不自动保存它们(确认后删除确认 / 组暂停
   * 解除使其此刻又符合自动保存条件时,也不能把用户放弃的改动写盘)。
   */
  readonly discarded?: string[];
  /** renderer 回执原样带回,main 只结算对应请求。 */
  readonly requestId?: number;
}

/**
 * FLUSH_ACK 第二参(renderer → main;main 经 parseFlushAck 运行时校验并归一化)。
 * remaining:全部 flush 后仍有未保存改动(未选「不保存」时)的计数,main 据此中止关闭 / 退出。
 * state:flush 后的最终脏态(始终携带,含空集合),main 以其更新脏态记账。
 */
export interface FlushAckPayload {
  readonly saveFailed?: boolean;
  /** FlushRequestPayload.requestId 原样带回。 */
  readonly requestId?: number;
  readonly remaining?: DirtyState;
  readonly state?: DirtyState;
}

export const EXPLORER_CHANNELS = {
  READ: 'explorer:read',
  WRITE: 'explorer:write',
  // invoke(renderer → main){ path }:把一项置顶到全局「最近打开」(main 锁内与盘上合并,不整表覆盖)。
  TOUCH_RECENT: 'explorer:touch-recent',
  // invoke(renderer → main){ path }:从全局「最近打开」移除一项(锁内重读盘 → 移除 → 写盘 → 广播)。
  REMOVE_RECENT: 'explorer:remove-recent',
  // invoke(renderer → main)无参:清空全局「最近打开」(锁内写盘 → 广播;「清除最近打开…」)。
  CLEAR_RECENT: 'explorer:clear-recent',
  // invoke(renderer → main){ save, open }:同一窗口切换 root —— 把切走前的状态存为旧 root 的快照,返回 open 的快照或 null。
  SWITCH_WORKSPACE: 'explorer:switch-workspace',
  // main → renderer push { recentRoots }:touch / remove / clear 写盘后广播给所有窗口(含发起者)。
  RECENT_CHANGED: 'explorer:recent-changed',
} as const;

/** explorer:recent-changed push payload 守卫(preload 用,畸形 warn+drop;纯函数无 zod)。 */
export function isRecentRootsChangedPayload(p: unknown): p is { recentRoots: string[] } {
  if (p === null || typeof p !== 'object') return false;
  const list = (p as { recentRoots?: unknown }).recentRoots;
  // 上限对齐 explorer-persistence-schema 的 RECENT_ROOTS_MAX / PATH_STR_MAX(main 实际只发 ≤ WORKSPACE_RECENT_LIMIT = 6 项)。
  return (
    Array.isArray(list) &&
    list.length <= 1000 &&
    list.every((x) => typeof x === 'string' && x.length <= 8192)
  );
}

/** preload 启动时 sendSync 取本窗口 id。 */
export const WINDOW_ID_CHANNEL = 'window:id';
