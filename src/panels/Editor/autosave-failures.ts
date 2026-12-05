// 关窗脏文件确认(dirty-close-confirm):活动 tab 的 autosave 能否由关窗 flush 落盘。
//
// 关窗计数豁免「活动 tab(持有 autosave scheduler)」的脏 .md:其 scheduler 有 pending / 在途保存,
// 关窗 flush 经 flushPendingAutoSave 落盘。非活动的脏 tab 由关窗 flush 以自动保存直接保存(useAutoSave
// saveAutoSaveTabsForClose,VSCode 关窗 / 退出前先自动保存生效模式非 off 的脏文件),有失败记录的(见下方 tabFailures)计入。
// 活动 tab 的 autosave 失败(ENOSPC/EACCES/EDITOR_DISK_CHANGED)后无 pending timer,flush 不会重试 → 同样计入。
//
// 状态绑定 scheduler 实例(useAutoSave 按 tabId 建):切 tab / 重命名 / 关闭重开都会换实例,新实例从「未失败」
// 开始,tab 仍脏时立即重新 schedule(关窗 flush 会重试)—— 该 tab 有失败记录且内容自失败后未变时不 schedule、补标失败;
// 旧实例的迟到结果因实例不匹配被丢弃。
// 再次 schedule(继续编辑 / 显式保存后再编辑)即清除失败态 —— 有 pending,flush 会落盘。
// DockShell 订阅版本号,状态变化时重新上报。
//
// 持有者同时带着自己的立即落盘句柄(flush):关窗 flush 握手经 autosave-flush-registry 的 flushPendingAutoSave
// 调它。持有关系只此一份 —— 此前 flush 句柄另存在 autosave-flush-registry,由 useAutoSave 同一个 effect 成对注册 / 注销。

let owner: {
  readonly tabId: string;
  readonly token: object;
  readonly flush: () => Promise<void>;
} | null = null;
let failed = false;
const listeners = new Set<() => void>();
let version = 0;

function notify(): void {
  version += 1;
  for (const cb of listeners) cb();
}

/** useAutoSave:token(scheduler 实例)成为活动 tab 的 autosave 持有者;flush = 它的立即落盘句柄。 */
export function claimAutoSave(tabId: string, token: object, flush: () => Promise<void>): void {
  owner = { tabId, token, flush };
  failed = false;
  notify();
}

/** useAutoSave:token 不再持有(切走 / 卸载)。非当前持有者 → no-op。 */
export function releaseAutoSave(token: object): void {
  if (owner?.token !== token) return;
  owner = null;
  failed = false;
  notify();
}

/** 记录持有者最近一次 autosave 结果(或 schedule 后清除失败态)。非当前持有者(旧实例迟到结果)→ 丢弃。 */
export function setAutoSaveFailed(token: object, value: boolean): void {
  if (owner?.token !== token || failed === value) return;
  failed = value;
  notify();
}

// 按 tab(文档)记录的最近一次自动保存失败(useAutoSave 写入;保存成功 / tab 变干净或关闭即清除):content = 发起该次保存时的
// 内容,sticky = 磁盘冲突 / 写保护。不随 scheduler 实例重置 —— 切 tab 回来内容未变不重试、不重新提示(VSCode textFileEditorModel
// doSave 在冲突 / 错误状态下忽略 AUTO / FOCUS_CHANGE / WINDOW_CHANGE 原因的保存);关窗计数据此不豁免它(见 dirty-close.ts)。
export interface AutoSaveFailure {
  readonly content: string | undefined;
  readonly sticky: boolean;
}
const tabFailures = new Map<string, AutoSaveFailure>();

/** 记下 tab 的自动保存失败;返回是否首次(该提示)。 */
export function recordAutoSaveFailure(tabId: string, failure: AutoSaveFailure): boolean {
  const first = !tabFailures.has(tabId);
  tabFailures.set(tabId, failure);
  if (first) notify();
  return first;
}

/** 清除 tab 的失败记录(保存成功 / 变干净 / 关闭)。 */
export function clearAutoSaveFailure(tabId: string): void {
  if (tabFailures.delete(tabId)) notify();
}

export function autoSaveFailureOf(tabId: string): AutoSaveFailure | undefined {
  return tabFailures.get(tabId);
}

/** 有失败记录的 tab id(快照)。 */
export function autoSaveFailedTabIds(): string[] {
  return [...tabFailures.keys()];
}

/** 活动 autosave 持有者的 tab id(无 → null)。 */
export function autoSaveOwnerTabId(): string | null {
  return owner?.tabId ?? null;
}

/** 当前持有者的立即落盘句柄(无持有者 → null)。 */
export function activeAutoSaveFlush(): (() => Promise<void>) | null {
  return owner?.flush ?? null;
}

/** 该 tab 的脏改动会被关窗 flush 落盘(活动 autosave 持有者且最近一次未失败)。 */
export function willAutoSaveOnClose(tabId: string): boolean {
  return owner !== null && owner.tabId === tabId && !failed;
}

/** 关窗是否自动保存某 tab 的其它条件变了(编辑器组暂停 / 恢复,见 useAutoSave closeSaveHost):通知订阅者重新上报。 */
export function notifyAutoSaveCloseStateChanged(): void {
  notify();
}

/** useSyncExternalStore 用:状态变化时通知。 */
export function subscribeAutoSaveFailures(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getAutoSaveFailureVersion(): number {
  return version;
}
