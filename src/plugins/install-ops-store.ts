// 插件安装 / 更新操作的会话级状态(BDD: src/__tests__/marketplace-tab/、git-url-install-form/、plugins-tab-content/):进行中(按槽位)+ 同步单飞闸门 + 结果消息 +
//「覆盖并更新」待确认。
//
// 此前这些都是组件局部状态(市场卡片 install.busy / installBusyRef、两个「从 Git URL 安装」表单的 useSingleFlight 与消息);
// 设置面板只挂载当前页,安装进行中切到别的设置页再回来 → 进行中状态丢失、按钮可再点(第二次安装)、第一次的结果消息丢失。
// 对齐 VSCode:安装状态在 ExtensionsWorkbenchService(视图之外),视图重建后照样显示「正在安装」。不持久化(会话内)。
import { create } from 'zustand';
import type { ResultMsg } from '@/lib/result-message';
import { getUserPluginManager } from './PluginManager';
import { usePendingInstalls } from './pending-installs-store';

export type InstallOpKind = 'install' | 'update';

export interface InstallOpBusy {
  /** 操作对象(市场卡片为插件 id;Git URL 表单为槽位本身)。 */
  readonly target: string;
  readonly kind: InstallOpKind;
}

/**
 * 成功类结果消息对插件安装状态的断言;状态与之不符即失效、此后一直不显示(失败消息不带,照旧保留):
 * - installed「该插件此版本已安装」(安装 / 更新成功、已是最新):不再已安装(含其它窗口卸载)或版本变了即失效 ——
 *   否则卡片按钮已回到「安装」,文字仍「已安装 X vN」。from:写消息时列表里的版本(覆盖更新后 watcher 热重载登记新版本之前,
 *   列表仍是旧版本,不算变化);只在尚未观察到 version 之前有效(之后卸载再装回旧版本不再显示「已更新到 vN」)。
 * - uninstalled「已卸载」:该插件重新出现即失效。
 * - onDisk「已安装,重启后加载」(他窗装的、本窗尚未登记):登记后又不在列表(含其它窗口卸载)即失效。
 */
export type InstallOpAssertion =
  | { readonly kind: 'installed'; readonly id: string; readonly version: string; readonly from?: string }
  | { readonly kind: 'uninstalled'; readonly id: string }
  | { readonly kind: 'onDisk'; readonly id: string };

/** 结果消息;pluginId:安装 / 更新成功的插件(其后显示它的实时启用状态)。 */
export interface InstallOpMsg extends ResultMsg {
  readonly pluginId?: string;
  readonly asserts?: InstallOpAssertion;
}

/** 消息对象 → 观察记录(seen:已观察到 installed 的 version / onDisk 的插件出现;dead:已失效)。 */
const observed = new WeakMap<InstallOpMsg, { seen: boolean; dead: boolean }>();

/** 按插件当前版本(未安装为 undefined)推进消息的观察记录,返回消息是否仍有效。 */
function observe(msg: InstallOpMsg, a: InstallOpAssertion, now: string | undefined): boolean {
  let o = observed.get(msg);
  if (!o) observed.set(msg, (o = { seen: false, dead: false }));
  if (o.dead) return false;
  if (a.kind === 'uninstalled') o.dead = now !== undefined;
  else if (a.kind === 'onDisk') {
    if (now !== undefined) o.seen = true;
    else o.dead = o.seen;
  } else if (now !== undefined && now === a.version) o.seen = true;
  else o.dead = now === undefined || now !== a.from || o.seen;
  return !o.dead;
}

/** 按当前已装版本(列表或待重启记录;未安装为 undefined)过滤失效的结果消息;未失效原样返回(同一对象,ResultMessage 不重播)。 */
export function liveInstallOpMsg(
  msg: InstallOpMsg | null,
  installedVersion: (id: string) => string | undefined,
): InstallOpMsg | null {
  const a = msg?.asserts;
  if (!msg || !a) return msg;
  return observe(msg, a, installedVersion(a.id)) ? msg : null;
}

// 页面没挂着时(切到别的设置页)状态照样会变:订阅插件列表与待重启记录,随时推进各消息的观察记录。
type Manager = NonNullable<ReturnType<typeof getUserPluginManager>>;
let boundManager: Manager | null = null;
let unbindManager: (() => void) | null = null;
let unbindPending: (() => void) | null = null;

function observeAll(): void {
  const list = getUserPluginManager()?.listAll() ?? [];
  const pending = usePendingInstalls.getState().byId;
  for (const msg of useInstallOps.getState().msgs.values()) {
    const a = msg.asserts;
    if (a) observe(msg, a, list.find((p) => p.id === a.id)?.manifest.version ?? pending.get(a.id)?.version);
  }
}

function watchInstallState(): void {
  unbindPending ??= usePendingInstalls.subscribe(observeAll);
  const m = getUserPluginManager();
  if (!m || m === boundManager || typeof m.subscribe !== 'function') return;
  unbindManager?.();
  boundManager = m;
  unbindManager = m.subscribe(observeAll);
}

export interface UpdatePrompt {
  readonly name: string;
  readonly installed: string;
  readonly version: string;
}

interface InstallOpsState {
  /** 槽位 → 进行中的操作(每个槽位同时只允许一个)。 */
  readonly busy: ReadonlyMap<string, InstallOpBusy>;
  /** 消息键 → 最近一次结果。 */
  readonly msgs: ReadonlyMap<string, InstallOpMsg>;
  /** 槽位 → 等用户决定的「覆盖并更新」确认。 */
  readonly prompts: ReadonlyMap<string, UpdatePrompt>;
}

const EMPTY_BUSY: ReadonlyMap<string, InstallOpBusy> = new Map();
const EMPTY_MSGS: ReadonlyMap<string, InstallOpMsg> = new Map();
const EMPTY_PROMPTS: ReadonlyMap<string, UpdatePrompt> = new Map();

export const useInstallOps = create<InstallOpsState>(() => ({
  busy: EMPTY_BUSY,
  msgs: EMPTY_MSGS,
  prompts: EMPTY_PROMPTS,
}));

function withEntry<V>(map: ReadonlyMap<string, V>, key: string, value: V | null): ReadonlyMap<string, V> {
  const next = new Map(map);
  if (value === null) next.delete(key);
  else next.set(key, value);
  return next;
}

/**
 * 在槽位上执行一次操作:槽位已有操作在途 → 直接返回 undefined、不执行(race R8:同 tick 双击 / 切页重挂后再点都挡掉);
 * 否则同步占位,结束(含抛出)后释放。
 */
export async function runInstallOp<T>(slot: string, op: InstallOpBusy, task: () => Promise<T>): Promise<T | undefined> {
  if (useInstallOps.getState().busy.has(slot)) return undefined;
  useInstallOps.setState((s) => ({ busy: withEntry(s.busy, slot, op) }));
  try {
    return await task();
  } finally {
    useInstallOps.setState((s) => ({ busy: withEntry(s.busy, slot, null) }));
  }
}

/**
 * 「已安装插件」行的生命周期操作(插件页启用 / 禁用 / 重新启用 / 重载 / 卸载)。对齐 VSCode ExtensionState.Uninstalling:
 * 进行中该行按钮不可用、进行中的那个显示「…中」;状态在视图之外(切到别的设置页再回来仍显示进行中、仍不能再点)。
 */
export type PluginLifecycleKind = 'enable' | 'retry' | 'disable' | 'reload' | 'uninstall';

const EMPTY_LIFECYCLE: ReadonlyMap<string, PluginLifecycleKind> = new Map();

/** 插件 id → 进行中的生命周期操作。 */
export const usePluginLifecycleOps = create<{ readonly busy: ReadonlyMap<string, PluginLifecycleKind> }>(() => ({
  busy: EMPTY_LIFECYCLE,
}));

/**
 * 对插件执行一次生命周期操作:该插件已有操作在途 → 返回 false、不执行(同步闸门:同一 tick 双击 / 重挂后再点都挡掉);
 * 否则同步占位,结束(含抛出,原样抛给调用方)后释放,返回 true。
 */
export async function runPluginLifecycleOp(id: string, kind: PluginLifecycleKind, task: () => Promise<unknown>): Promise<boolean> {
  if (usePluginLifecycleOps.getState().busy.has(id)) return false;
  usePluginLifecycleOps.setState((s) => ({ busy: withEntry(s.busy, id, kind) }));
  try {
    await task();
    return true;
  } finally {
    usePluginLifecycleOps.setState((s) => ({ busy: withEntry(s.busy, id, null) }));
  }
}

export function setInstallOpMsg(key: string, msg: InstallOpMsg | null): void {
  const s = useInstallOps.getState();
  if (msg === null && !s.msgs.has(key)) return;
  useInstallOps.setState({ msgs: withEntry(s.msgs, key, msg) });
  if (msg?.asserts) {
    watchInstallState();
    observeAll();
  }
}

const promptResolvers = new Map<string, (confirmed: boolean) => void>();

/** 弹「覆盖并更新」确认(由挂着该槽位表单的页面渲染;页面不在时等用户回来再决定),返回是否确认。 */
export function askUpdate(slot: string, prompt: UpdatePrompt): Promise<boolean> {
  promptResolvers.get(slot)?.(false);
  return new Promise<boolean>((resolve) => {
    promptResolvers.set(slot, resolve);
    useInstallOps.setState((s) => ({ prompts: withEntry(s.prompts, slot, prompt) }));
  });
}

export function settleUpdate(slot: string, confirmed: boolean): void {
  const resolve = promptResolvers.get(slot);
  promptResolvers.delete(slot);
  useInstallOps.setState((s) => ({ prompts: withEntry(s.prompts, slot, null) }));
  resolve?.(confirmed);
}

export function _resetInstallOpsForTest(): void {
  promptResolvers.clear();
  unbindManager?.();
  unbindPending?.();
  unbindManager = unbindPending = boundManager = null;
  useInstallOps.setState({ busy: EMPTY_BUSY, msgs: EMPTY_MSGS, prompts: EMPTY_PROMPTS });
  usePluginLifecycleOps.setState({ busy: EMPTY_LIFECYCLE });
}
