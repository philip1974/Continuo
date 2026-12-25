import type { AddPanelOptions, DockviewApi, IDockviewPanel } from 'dockview-react';
import { useClosingStore } from '@/stores/closing.store';
import { EXIT_DURATION_MS } from '@/shell/motion/tokens';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';
import { focusDockPanelSoon } from './panel-focus';

const patched = new WeakSet<IDockviewPanel>();
const suppressedPanelCloses = new Set<string>();
// 每个 panel id 排定中的「真 close」timer。供 cancelPendingPanelClose 在面板于
// EXIT 动画窗口(EXIT_DURATION_MS)内被重新激活时撤销,防止刚复活的面板又被关。
const pendingCloseTimers = new Map<string, ReturnType<typeof setTimeout>>();
// 排定中的 close 里由 reconciler 发起的那些(见 cancelReconcilerPanelClose)。
const pendingReconcilerCloses = new Set<string>();
// 关闭守卫(异步确认)尚未答复的 panel id → 守卫结果(true 放行):期间重复 close 不重复询问(含批量关闭的预先确认)。
const guardingCloses = new Map<string, Promise<boolean>>();
// 每个面板的关闭守卫:closePanelsInOrder 先逐个确认、全部放行后再关。
const panelGuards = new WeakMap<IDockviewPanel, PanelCloseGuard>();
// 批量关闭已确认放行、正在调 api.close() 的 panel id:关闭时跳过守卫,不再问一遍。
const preApprovedCloses = new Set<string>();

/**
 * 面板关闭守卫:true 放行;false 取消;Promise 时等它(如终端有子进程时弹确认)。同步返回 true 的面板
 * 行为与无守卫完全相同(立即进入关闭动画)。
 */
export type PanelCloseGuard = (panel: IDockviewPanel) => boolean | Promise<boolean>;

/** 撤销某面板进行中的关闭守卫(如按「取消」结算并清掉确认框);之后守卫的 Promise 不应再放行。 */
export type PanelCloseGuardCancel = (panel: IDockviewPanel) => void;

/**
 * 撤销某 panel 排定中的延迟 close 并清掉它的 closing 标记。用于「关了又马上点开」
 * 的复活路径:wrapPanelClose 把真 close 延后 EXIT_DURATION_MS,这段时间里 panel
 * 仍存在;若此时 DockShell editor 激活 effect 命中它并 setActive,必须取消那个已
 * 排定的真 close,否则面板(及刚打开的文件)会在动画结束时凭空消失。
 * 非 pending 时调用是无害 no-op(幂等)。
 */
export function cancelPendingPanelClose(panelId: string): void {
  const timer = pendingCloseTimers.get(panelId);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingCloseTimers.delete(panelId);
  }
  pendingReconcilerCloses.delete(panelId);
  useClosingStore.getState().unmark(panelId);
}

/**
 * 激活一个**已存在**的面板:先撤销它排定中的关闭(面板可能正处于关闭 EXIT 动画窗口内 —— 刚关随即又激活),
 * 否则刚激活的面板会在 EXIT_DURATION_MS 后随排定 close 一起消失。dock 的「激活已有面板」入口共用
 *(此前 focusPanel / openOrFocusPanel / DockShell editor 各写一遍,dock-api-ref 一度漏写)。
 *
 * 已是活动组里的活动面板(api.isActive = 组活动 && 组内活动)时不再 setActive:dockview 6 对它仍走
 * openPanel → renderPanel,把内容 DOM 摘下再挂回,面板内容里的焦点(如编辑器 tab 行上键盘激活的 tab)掉到 body。
 * BDD: src/__tests__/keyboard-focus-parity/reactivate-active-panel.spec.ts
 */
export function activateDockPanel(panel: {
  readonly api: Pick<IDockviewPanel['api'], 'id' | 'setActive' | 'isActive'>;
}): void {
  // 按 api.id 取消:与 wrapPanelClose 登记排定 close 的键一致。
  cancelPendingPanelClose(panel.api.id);
  if (panel.api.isActive) return;
  panel.api.setActive();
}

/**
 * reconciler 发起的关闭尚在 EXIT 动画中、会话又重新可见(如快速切走再切回 workspace)时撤销它:
 * 取消排定的 close 并清掉 suppressed 标记,面板保留。只撤销 reconciler 关闭 —— 用户主动关闭不受影响。
 * 返回是否撤销了。
 */
export function cancelReconcilerPanelClose(panelId: string): boolean {
  if (!pendingReconcilerCloses.delete(panelId)) return false;
  cancelPendingPanelClose(panelId);
  suppressedPanelCloses.delete(panelId);
  return true;
}

export function markPanelCloseSuppressed(panelId: string): void {
  suppressedPanelCloses.add(panelId);
}

export function consumePanelCloseSuppressed(panelId: string): boolean {
  const suppressed = suppressedPanelCloses.has(panelId);
  suppressedPanelCloses.delete(panelId);
  return suppressed;
}

// 给每个 panel 的 api.close 包一层:先把 id 放进 closing-store(让 PanelMount
// 走 EXIT 动画),EXIT_DURATION_MS 后再真正调 close。统一拦在 api 层而不是
// SharedTab,这样所有 close 路径(× 按钮 / 中键 / 群组级关闭 / 第三方调用)
// 都自动走动画。guard(可选)同样拦在这一层:所有关闭入口(含 ⌘W)共用同一确认(终端 confirmOnKill);
// reconciler 收敛视图的关闭(已标 suppressed)不询问;确认等待期间来的 reconciler 关闭(agent 杀会话 / 切工作区
// 隐藏 / shell 以 0 退出)不被「询问中」去重吞掉:先 cancelGuard 撤销询问(确认框按取消结算),再照常关闭。
//
// 幂等:同一 panel 多次 patch 只生效第一次(WeakSet 守);同一 panel 多次 close
// 调用,只有第一次进入 store + 设 timeout(closing-store.mark 自身去重)。
export function wrapPanelClose(
  panel: IDockviewPanel,
  guard?: PanelCloseGuard,
  cancelGuard?: PanelCloseGuardCancel,
): void {
  if (patched.has(panel)) return;
  patched.add(panel);
  if (guard) panelGuards.set(panel, guard);

  const original = panel.api.close.bind(panel.api);
  const startClose = () => {
    const id = panel.api.id;
    const store = useClosingStore.getState();
    if (store.ids.has(id)) return;
    store.mark(id);
    // reconciler 关闭(会话已从可见快照消失:main 已删,或被 workspace 过滤隐藏但仍存活)会先
    // markPanelCloseSuppressed 再 close。以发起关闭时为准判定,这类关闭只收敛视图、不删会话 ——
    // 否则会误报 NOT_FOUND「关闭失败」,或杀掉另一 workspace 仍在运行的终端。
    const closedByReconciler = suppressedPanelCloses.has(id);
    if (closedByReconciler) pendingReconcilerCloses.add(id);
    const timer = setTimeout(() => {
      pendingCloseTimers.delete(id);
      pendingReconcilerCloses.delete(id);
      // 会话删除只有一个入口:original() 触发 dockview 的 onDidRemovePanel → handleTerminalPanelRemoved。
      // 它凭 suppressed 标记区分「reconciler 关闭(只收敛视图)」与「用户关闭(删会话)」。用户关闭的 EXIT
      // 动画期间 reconciler 可能补标(会话恰好从可见快照消失)—— 以发起关闭时为准,这里清掉补上的标记。
      // 动画窗口内被复活(cancelPendingPanelClose 清 timer)则走不到这里,面板与会话都保留(R44)。
      if (!closedByReconciler) suppressedPanelCloses.delete(id);
      // 关闭前焦点在本组里(内容 / tab)或已丢到 body 时:关闭的是组里的活动面板 → 关闭后同组新的活动面板获焦
      //(VSCode:关闭活动编辑器后同组新的活动编辑器获焦);关闭的是非活动面板 → 仅当焦点随它的 tab 一起丢失(tab 右键
      // 菜单「关闭」先把焦点还给被右键的 tab)时交给同组活动面板(VSCode 同点 ×),焦点仍在别处不动。组随最后一个面板
      // 一起移除时由 group-mru 回落。测试替身可能没有 group。
      const group: IDockviewPanel['group'] | undefined = panel.group;
      const doc = group?.element.ownerDocument;
      const focusInGroup = group !== undefined && doc !== undefined && focusWithinOrLost(doc, group.element);
      const wasActive = group?.activePanel === panel;
      try {
        original();
      } catch {
        // panel 已被其他路径(group teardown 等)移除,忽略。
      }
      const next =
        focusInGroup && (wasActive || focusWithinOrLost(doc, null)) ? group.activePanel : undefined;
      if (next !== undefined && next !== panel) focusDockPanelSoon(next, () => next.api.isActive);
    }, EXIT_DURATION_MS);
    pendingCloseTimers.set(id, timer);
  };
  Object.defineProperty(panel.api, 'close', {
    value: () => {
      const id = panel.api.id;
      if (useClosingStore.getState().ids.has(id)) return;
      const byReconciler = suppressedPanelCloses.has(id);
      if (guardingCloses.has(id)) {
        if (!byReconciler) return;
        guardingCloses.delete(id);
        cancelGuard?.(panel);
        startClose();
        return;
      }
      const verdict = !guard || byReconciler || preApprovedCloses.has(id) ? true : guard(panel);
      if (verdict === true) {
        startClose();
        return;
      }
      if (verdict === false) return;
      const settled = verdict.then(
        (ok) => {
          guardingCloses.delete(id);
          if (ok) startClose();
          return ok;
        },
        () => {
          guardingCloses.delete(id);
          startClose(); // 守卫自身出错不应让面板关不掉
          return true;
        },
      );
      guardingCloses.set(id, settled);
    },
    writable: true,
    configurable: true,
  });
}

/** 面板已开始关闭(EXIT 动画中,动画结束即移除)。 */
export function isPanelClosing(panelId: string): boolean {
  return useClosingStore.getState().ids.has(panelId);
}

/** 面板的关闭守卫正在等结果(查子进程 / 确认框开着)→ 守卫结果(true 放行);没有 → undefined。 */
export function pendingPanelCloseGuard(panelId: string): Promise<boolean> | undefined {
  return guardingCloses.get(panelId);
}

/** 只跑面板的关闭守卫、不关闭:放行 → true。已在关闭中 / reconciler 关闭 / 无守卫 → 直接放行。 */
function confirmPanelClose(panel: IDockviewPanel): Promise<boolean> {
  const id = panel.api.id;
  const guard = panelGuards.get(panel);
  if (!guard || useClosingStore.getState().ids.has(id) || suppressedPanelCloses.has(id)) return Promise.resolve(true);
  const inflight = guardingCloses.get(id);
  if (inflight !== undefined) return inflight;
  const verdict = guard(panel);
  if (typeof verdict === 'boolean') return Promise.resolve(verdict);
  const settled = verdict.then(
    (ok) => {
      guardingCloses.delete(id);
      return ok;
    },
    () => {
      guardingCloses.delete(id);
      return true; // 守卫自身出错不应让面板关不掉(同 api.close)
    },
  );
  guardingCloses.set(id, settled);
  return settled;
}

/**
 * 关闭一组面板(tab 右键「关闭其他 / 关闭右侧 / 全部关闭」),对齐 VSCode closeEditors:先按顺序逐个跑关闭确认(运行中
 * 程序的终端;确认框同一时刻只有一个),全部放行后再按序统一 api.close()(此时跳过守卫,不再问);任一处选「取消」→
 * 整批都不关(含前面已放行的)。
 */
export async function closePanelsInOrder(panels: readonly IDockviewPanel[]): Promise<void> {
  for (const panel of panels) {
    if (await confirmPanelClose(panel)) continue;
    // false 也可能不是用户取消:确认框开着时该终端的会话被删(agent kill 等),reconciler 撤销确认并自己把面板关掉。
    // 这同「确认期间 shell 自己退出」→ 继续关其余的;面板还好好地在组里才是用户取消 → 整批不关。
    const group: IDockviewPanel['group'] | undefined = panel.group;
    const gone = useClosingStore.getState().ids.has(panel.api.id) || (group !== undefined && !group.panels.includes(panel));
    if (!gone) return;
  }
  for (const panel of panels) {
    // 取这批面板之后(菜单开着 / 上面逐个确认期间)已被移走的(终端退出被 reconciler 收走等)跳过:对它 close 只会留下
    // 永不清除的「关闭中」标记(同 id 面板再出现时关不掉),同 id 的新面板已加入时还会关错对象。测试替身可能没有 group。
    const group: IDockviewPanel['group'] | undefined = panel.group;
    if (group !== undefined && !group.panels.includes(panel)) continue;
    const id = panel.api.id;
    preApprovedCloses.add(id);
    try {
      panel.api.close();
    } finally {
      preApprovedCloses.delete(id);
    }
  }
}

/**
 * 加面板但不抢激活:dockview addPanel 默认激活新面板,而 `inactive: true` 会让新 group 容器处于不可见渲染态
 *(xterm 数据进了内部但屏幕全黑)。改为默认加入后立即把激活还给原活动面板(DockShell 非用户意图的 editor
 * 面板与 Reconciler 的 agent 终端共用)。
 *
 * 也不抢 DOM 焦点(VSCode 扩展 createTerminal 不 show 时不打断输入):向右分屏会把原组的 DOM 挪进新的 split 容器、
 * 作为 tab 加入会先把原面板内容藏起 —— 两者都让焦点元素失焦落到 body,用户正在编辑器里打的字全丢。加入前记下各文档
 *(主窗 + 原活动组所在的 popout 子窗)的焦点元素,加入并还原激活后,焦点已丢(body / 无 / 已卸载)而原元素仍在文档里 →
 * 还给它;焦点已在别处(不是丢失)不动。
 *
 * 也不退出用户的最大化(`keepMaximized`,默认 true;VSCode 扩展 createTerminal 不 show 时不动布局):dockview 向 grid 加组
 *(addView)与激活非最大化组(doSetGroupAndPanelActive)都会退出最大化 → 加入前记下最大化的组,加入并还原激活后在同一同步段里
 * 重新最大化(中间不出帧,无可见闪烁);期间 isRestoringMaximizedGroup() 为 true,DockShell 不把这次暂时的退出当成用户退出。
 * 新面板落在被藏起的组里,用户退出最大化后可见。用户来源的入口(用户调试操作引起的停下)传 false,行为不变。
 */
export function addPanelKeepingActive(
  api: DockviewApi,
  options: AddPanelOptions,
  opts?: { readonly keepMaximized?: boolean },
): IDockviewPanel {
  const previousActivePanelId = api.activePanel?.api.id ?? null;
  const focused = focusedElementsBefore(api);
  const maximized = opts?.keepMaximized === false ? undefined : api.groups.find((g) => g.api.isMaximized());
  if (maximized) restoringMaximizedDepth += 1;
  try {
    const panel = api.addPanel(options);
    if (previousActivePanelId && previousActivePanelId !== panel.api.id) {
      api.getPanel(previousActivePanelId)?.api.setActive();
    }
    if (maximized && !maximized.api.isMaximized() && api.groups.includes(maximized)) maximized.api.maximize();
    restoreLostFocus(focused);
    return panel;
  } finally {
    if (maximized) restoringMaximizedDepth -= 1;
  }
}

let restoringMaximizedDepth = 0;

/** 此刻是否在 addPanelKeepingActive 加面板、随即恢复最大化的同步段里(其间的「退出最大化」事件是暂时的)。 */
export function isRestoringMaximizedGroup(): boolean {
  return restoringMaximizedDepth > 0;
}

function focusedElementsBefore(api: DockviewApi): Map<Document, HTMLElement> {
  const docs = new Set<Document>();
  if (typeof document !== 'undefined') docs.add(document);
  const groupDoc = api.activeGroup?.element.ownerDocument;
  if (groupDoc) docs.add(groupDoc);
  const focused = new Map<Document, HTMLElement>();
  for (const doc of docs) {
    const el = doc.activeElement as HTMLElement | null;
    if (el !== null && el !== doc.body && typeof el.focus === 'function') focused.set(doc, el);
  }
  return focused;
}

function restoreLostFocus(focused: ReadonlyMap<Document, HTMLElement>): void {
  for (const [doc, el] of focused) {
    if (el.isConnected && focusWithinOrLost(doc, null)) el.focus({ preventScroll: true });
  }
}
