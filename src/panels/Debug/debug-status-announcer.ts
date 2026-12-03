// 调试停下 / 继续运行的读屏播报(VSCode focusStackFrame 每停一次 aria.alert('debuggingPaused'),与调试视图开没开无关):
// 订阅 debug store,renderer 启动时由 DebugPanelPlugin 起一次(同 debug-auto-reveal)。此前写在调试视图的会话头里,
// 视图没打开(首次停下时视图随之才打开、挂载时把当前停点当已播)或已关闭时停下都不播。
// - 只播经 stopped 事件实时到达的停点(lastLiveStop;subscribe 快照恢复的不播);每一停播一次「已暂停：原因，文件名:行」
//   (每次新节点,同位置同文本也会再读)。位置(首帧)随栈帧稍后才到 → 等位置到了再播,PAUSE_LOCATION_WAIT_MS 内没到
//   (取栈失败 / 无源码帧)只播原因。
// - 继续运行后 RUNNING_ANNOUNCE_DELAY_MS 仍在运行才播「运行中」(连按单步不堆积;VSCode 继续运行时不播状态),期间新的一停即取消。
// - 多个调试会话时前缀会话名。写进全局播报区(src/lib/announce),获焦窗口(主窗 / popout 子窗)的读屏都能听到。
// - 经 started / terminated 事件实时到达的会话开始 / 结束(lastLiveSessionChange)播「调试已开始 / 已停止」(VSCode debugSession
//   onDidInitialize / onDidTerminateDebugee aria.status;适配器崩溃只有错误通知)。
// BDD: src/__tests__/51-debug-breakpoint-ui/

import { t } from '@/i18n';
import { announce } from '@/lib/announce';
import { basename } from '@/lib/path-cross';
import { getAnnouncingDocument } from '@/shell/dock/popout-documents';
import { useDebugStore } from '@/stores/debug.store';

/** DAP stopped 事件的 reason(规范列出的取值)→ catalog 键;徽章与读屏播报共用。 */
const STOP_REASON_KEYS: Readonly<Record<string, string>> = {
  step: 'panels.debug.stop_reason.step',
  breakpoint: 'panels.debug.stop_reason.breakpoint',
  exception: 'panels.debug.stop_reason.exception',
  pause: 'panels.debug.stop_reason.pause',
  entry: 'panels.debug.stop_reason.entry',
  goto: 'panels.debug.stop_reason.goto',
  'function breakpoint': 'panels.debug.stop_reason.function_breakpoint',
  'data breakpoint': 'panels.debug.stop_reason.data_breakpoint',
  'instruction breakpoint': 'panels.debug.stop_reason.instruction_breakpoint',
};

/** 停下原因的本地化名称;未知原因(adapter 自定义)返回 undefined,调用方只显示「已暂停」,不露原始值。 */
export function stopReasonLabel(translate: (key: string) => string, reason: string): string | undefined {
  const key = Object.hasOwn(STOP_REASON_KEYS, reason) ? STOP_REASON_KEYS[reason] : undefined;
  return key === undefined ? undefined : translate(key);
}

/** 停点位置未到时,最多等这么久再只播原因(取栈失败 / 无源码帧时位置永远不来)。 */
export const PAUSE_LOCATION_WAIT_MS = 1000;
/** 继续运行后等这么久仍在运行才播「运行中」。 */
export const RUNNING_ANNOUNCE_DELAY_MS = 300;

let unsubscribe: (() => void) | null = null;
/** 会话 → 待播的实时停点序号(等位置)。 */
const pendingStops = new Map<string, number>();
/** 会话 → 在等的计时器(位置等待超时 / 「运行中」延迟)。 */
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function clearTimer(sessionId: string): void {
  const timer = timers.get(sessionId);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(sessionId);
}

function say(sessionId: string, text: string): void {
  const state = useDebugStore.getState();
  const session = state.sessions.get(sessionId);
  const title = session?.label ?? sessionId;
  announce(state.sessions.size > 1 ? t('common.label_detail', { label: title, detail: text }) : text, {
    doc: getAnnouncingDocument(),
  });
}

/** 播这一停(仍是该会话当前停点时);timedOut:位置等待超时,没有位置也播。 */
function announcePause(sessionId: string, stopSeq: number, timedOut: boolean): void {
  const stopped = useDebugStore.getState().sessions.get(sessionId)?.stopped;
  if (stopped?.stopSeq !== stopSeq) {
    pendingStops.delete(sessionId);
    clearTimer(sessionId);
    return;
  }
  const location =
    stopped.file !== undefined && stopped.line !== undefined
      ? `${basename(stopped.file) || stopped.file}:${stopped.line}`
      : undefined;
  if (location === undefined && !timedOut) return; // 等位置
  pendingStops.delete(sessionId);
  clearTimer(sessionId);
  const reasonLabel = stopReasonLabel(t, stopped.reason);
  const paused = t('panels.debug.paused');
  let text: string;
  if (location !== undefined) {
    text =
      reasonLabel !== undefined
        ? t('panels.debug.paused_at', { reason: reasonLabel, location })
        : t('common.label_detail', { label: paused, detail: location });
  } else {
    text = reasonLabel !== undefined ? t('common.label_detail', { label: paused, detail: reasonLabel }) : paused;
  }
  say(sessionId, text);
}

type DebugStoreState = ReturnType<typeof useDebugStore.getState>;

function onDebugStateChange(next: DebugStoreState, prev: DebugStoreState): void {
  const change = next.lastLiveSessionChange;
  if (change !== null && change !== prev.lastLiveSessionChange) {
    // VSCode debugSession onDidInitialize / onDidTerminateDebugee:aria.status('Debugging started.' / 'Debugging stopped.')
    announce(t(change.kind === 'started' ? 'panels.debug.debugging_started' : 'panels.debug.debugging_stopped'), {
      doc: getAnnouncingDocument(),
    });
  }
  const live = next.lastLiveStop;
  if (live !== null && live !== prev.lastLiveStop) {
    clearTimer(live.sessionId);
    pendingStops.set(live.sessionId, live.stopSeq);
    timers.set(
      live.sessionId,
      setTimeout(() => announcePause(live.sessionId, live.stopSeq, true), PAUSE_LOCATION_WAIT_MS),
    );
  }
  if (next.sessions === prev.sessions) return;
  for (const [id, before] of prev.sessions) {
    const session = next.sessions.get(id);
    if (session === undefined) {
      // 会话结束
      pendingStops.delete(id);
      clearTimer(id);
    } else if (before.stopped !== undefined && session.stopped === undefined) {
      // 继续运行:稍后仍在运行才播
      pendingStops.delete(id);
      clearTimer(id);
      timers.set(
        id,
        setTimeout(() => {
          timers.delete(id);
          const current = useDebugStore.getState().sessions.get(id);
          if (current !== undefined && current.stopped === undefined) say(id, t('panels.debug.running'));
        }, RUNNING_ANNOUNCE_DELAY_MS),
      );
    }
  }
  for (const [id, stopSeq] of [...pendingStops]) announcePause(id, stopSeq, false);
}

/** renderer 启动时调用一次(幂等)。 */
export function startDebugStatusAnnouncer(): () => void {
  if (unsubscribe === null) unsubscribe = useDebugStore.subscribe(onDebugStateChange);
  return () => {
    unsubscribe?.();
    unsubscribe = null;
    pendingStops.clear();
    for (const id of [...timers.keys()]) clearTimer(id);
  };
}
