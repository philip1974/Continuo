// PTY service(M-Terminal Step T1,从维护者早期原型移植)。
// SessionManager session map<id, Instance>;输出节流 / 截断;
// kill grace period 3s 优雅终止。

import { app, BrowserWindow } from 'electron';
import type { WebContents } from 'electron';
import {
  prepareShellIntegrationEnv,
  SessionManager,
} from '@continuo-terminal/server-node';
import type { ReadOutputInput, ReadOutputOutput } from '../../shared/mcp-terminal-schemas';
import * as terminalSessions from './terminal-sessions.service';
import { mcpRevokers } from './mcp-host.service';
import { TERMINAL_SESSION_ENV, hookEventsDirFor } from './mcp-tools-hook-bridge';
import { getCurrentLocale } from './settings.service';
import { withPtyLangEnv } from './pty-lang';
import { defaultShellArgs, skipsShellIntegration } from './shell-args';
import { runSerialPerKey } from '../../shared/run-serial-per-key';
import { utf8ByteLength } from '../../shared/utf8-byte-length';
import {
  TERMINAL_CHANNELS,
  type TerminalHistorySnapshot,
  type TerminalReplayDimensions,
} from '../../shared/terminal-channels';
import { ERROR_CODES } from '../../shared/error-codes';
import { codedError } from '../../shared/error-message';
import { mergeSpawnEnv } from '../lib/child-spawn-hardening';
import { CONTINUO_HOOK_EVENTS_DIR_ENV } from '../lib/continuo-env-keys';
import { isShellProcessName, processDisplayName } from '../../shared/shell-process-name';
import { readProcessCwd, type ProcessCwdDeps } from './terminal-process-cwd';
import { countedChildProcess, shellChildProcesses, type ChildProcessDeps } from './terminal-child-processes';

// ── 常量(节流参数,沿用 Mind 决策 #5)──────────────────────────
const OVERFLOW_THRESHOLD_BYTES = 2 * 1024 * 1024; // 2 MB/s 触发 overflow(截断 + 100ms 合批)
const TRUNCATE_MAX_BYTES = 64 * 1024;             // overflow 时单 chunk 上限
const FLUSH_DELAY_OVERFLOW_MS = 100;
// 合批窗口直接叠加在每次按键回显上:此前 32ms / 原地更新 64ms(zsh 回显几乎都带 `\x1b[K` 等 CSI,
// 走 64ms)可感知输入延迟。对齐 VSCode TerminalDataBufferer 统一 5ms(xterm 本就按帧渲染,
// 主进程再延后原地更新不省重绘)。
const FLUSH_DELAY_MS = 5;
const THROTTLE_RESET_INTERVAL_MS = 1_000;
const KILL_GRACE_PERIOD_MS = 3_000;

// 吞吐窗口用单调时钟:墙钟(Date.now)可被系统校时回拨,窗口长期不滚动 → 回拨后的输出一直按 overflow 截断。
const monotonicNow = (): number => performance.now();

// 把合批窗口里的在途输出发给 renderer,第三个参数 = 本批首字符的累计偏移(见 getBufferSnapshot)。
function flushPending(id: string, inst: Instance): void {
  if (inst.flushTimer) {
    clearTimeout(inst.flushTimer);
    inst.flushTimer = null;
  }
  if (inst.pendingData) {
    safeSend(id, inst, TERMINAL_CHANNELS.DATA, id, inst.pendingData, inst.pendingStart);
    inst.pendingData = '';
    scheduleProcessTitleRefresh(id, inst);
  }
}

/**
 * 前台进程名刷新间隔(VSCode TerminalProcess 在非 Windows 上每 200ms 轮询 `ptyProcess.process`)。有输出后按此节流刷新;
 * 前台是 shell 以外的程序时另按 PROCESS_TITLE_POLL_MS 低频轮询,直到回到 shell(程序切换不一定伴随输出,如
 * `sleep 2; cat`:sleep 退出、cat 启动都没有输出)。shell 空闲时不轮询,空闲终端不唤醒主进程。
 */
export const PROCESS_TITLE_REFRESH_MS = 200;
export const PROCESS_TITLE_POLL_MS = 1_000;

function scheduleProcessTitleRefresh(id: string, inst: Instance, delay = PROCESS_TITLE_REFRESH_MS): void {
  const due = monotonicNow() + delay;
  if (inst.processTitleTimer) {
    // 已有更早的刷新 → 不动;只有低频轮询在等 → 换成更早的这次。
    if (inst.processTitleDue <= due) return;
    clearTimeout(inst.processTitleTimer);
  }
  inst.processTitleDue = due;
  inst.processTitleTimer = setTimeout(() => {
    inst.processTitleTimer = null;
    if (instances.get(id) !== inst) return;
    // tab 标题 `${process}`:前台进程名,shell 空闲时即 shell 名;读不到(pty 已关闭等)保留 shell 名。
    const name = foregroundProcess(id);
    terminalSessions.setTitleField(id, 'processName', processDisplayName(name ?? inst.shell));
    if (name !== null && !isShellProcessName(name, inst.shell)) {
      scheduleProcessTitleRefresh(id, inst, PROCESS_TITLE_POLL_MS);
    }
  }, delay);
}

/**
 * 吞吐窗口惰性滚动(perf):此前每个 PTY 一个永久 1Hz setInterval(上限 256 会话 → 空闲也 256 次/秒唤醒
 * 主进程)清零计数。现改为 chunk 到达时按时间戳补跑错过的 tick,窗口仍以创建时刻对齐、每 1s 一格。
 */
function rollThroughputWindow(inst: Instance, now: number): void {
  const elapsed = now - inst.windowStart;
  if (elapsed < THROTTLE_RESET_INTERVAL_MS) return;
  inst.bytesPerSecond = 0;
  inst.windowStart +=
    Math.floor(elapsed / THROTTLE_RESET_INTERVAL_MS) * THROTTLE_RESET_INTERVAL_MS;
}

function handleChunk(id: string, chunk: string): void {
  const inst = instances.get(id);
  if (!inst) return;
  rollThroughputWindow(inst, monotonicNow());

  if (!inst.pendingData) inst.pendingStart = inst.receivedChars;
  inst.receivedChars += chunk.length;

  // 边界(E149,E125 同族):按真实 UTF-8 字节计 overflow 节流(非 chunk.length=UTF-16 code unit),
  // 否则大量 CJK/emoji 输出真实字节数倍超 2MiB/s 仍不触发 overflow,IPC/renderer 输出膨胀。
  // 原生计数(与 utf8ByteLength 口径一致,单独代理按 3 字节);纯 JS 逐字符在大量输出时慢约 15 倍。
  inst.bytesPerSecond += Buffer.byteLength(chunk, 'utf8');

  const isOverflow = inst.bytesPerSecond > OVERFLOW_THRESHOLD_BYTES;
  if (isOverflow) {
    const merged = inst.pendingData + chunk;
    inst.pendingData = safeTruncate(merged, TRUNCATE_MAX_BYTES);
    // 截断后本批只剩尾部:偏移改为保留尾部的起点(reset 前缀不计),与上一批之间必然留缺口,
    // renderer 的连续性判断(queueCoversSnapshot)据此识别有损批次。
    if (inst.pendingData !== merged) {
      inst.pendingStart =
        inst.receivedChars - (inst.pendingData.length - RESET_PREFIX.length);
    }
    if (!inst.flushTimer) {
      inst.flushTimer = setTimeout(flushPending, FLUSH_DELAY_OVERFLOW_MS, id, inst);
    }
    return;
  }

  inst.pendingData += chunk;

  if (!inst.flushTimer) {
    inst.flushTimer = setTimeout(flushPending, FLUSH_DELAY_MS, id, inst);
  }
}

function handleExit(id: string, info: { exitCode: number; signal?: number }): void {
  // SessionManager constructor onExit callback fires when PTY naturally exits.
  // forceKill/killTimer-grace/makeWindowClosedCleanup paths sync-call cleanupSessionLocal
  // BEFORE sm.kill (which disposes this listener), so this handler is the idempotent
  // fallback for natural exits.
  // 被信号 N 终止(node-pty 此时 exitCode 为 0、signal 为 N)→ 记 128 + N(shell `$?` 的约定;如挂断后 129),
  // 不记成 0 冒充正常退出。VSCode 只取 exitCode(记 0)。BDD: src/__tests__/terminal-close-hangup/
  cleanupSessionLocal(id, info.signal !== undefined && info.signal > 0 ? 128 + info.signal : info.exitCode);
}

// SessionManager singleton (lazy init)
let sessionManager: SessionManager | null = null;

function getSessionManager(): SessionManager {
  if (sessionManager) return sessionManager;
  sessionManager = new SessionManager({
    onData: handleChunk,
    onExit: handleExit,
    // 1 MiB: 每会话环形缓冲容量(按字节计)。低于此(如曾经的 64KiB)会让较长的
    // agent 报告(codex 等)在 terminal_read_output 读取前就被 FIFO 丢弃(truncated);
    // 1 MiB 是 B3 防回退下限,保留长报告不提前丢的最低保障。
    maxBytes: 1 * 1024 * 1024,
  });
  return sessionManager;
}

// 按会话路由:发给该会话所属窗口的 WebContents(inst.target)。
function safeSend(id: string, inst: Instance, channel: string, ...args: unknown[]): void {
  const target = inst.target;
  if (target.isDestroyed()) return;
  // race(R71):isDestroyed() 检查后、send 前 webContents 可能销毁,send 抛 "Object has been
  // destroyed"。safeSend 由 PTY onData/flush timer/exit 回调调用 —— 尤其 handleChunk 的 flush
  // 闭包:若 send 抛,后面的 `pendingData=''` + `flushTimer=null` 都不执行 → 下个 chunk 因
  // flushTimer 仍非空(但已 fire)不再调度 setTimeout → 终端面板永久卡在旧输出;且在 setTimeout/
  // 事件回调里成主进程未捕获异常(崩溃/噪声)。名为 safeSend 必须真正"安全":send 包 try/catch,
  // 失败只 warnOnce 不冒泡,保证调用方(flush)继续清 pending/timer。后续 send 由上面的
  // isDestroyed() 检查短路(销毁的 webContents isDestroyed() 返 true),无需显式删 target。
  // 镜像广播族 R62-R70 的「投递失败不冒泡」。
  try {
    target.send(channel, ...args);
  } catch (err) {
    warnOnce(`safeSend:${id}`, `send to destroyed target failed: ${String(err)}`);
  }
}

// 终审 P1:退出清理(cleanupAll)已开始。只杀调用瞬间的快照时,清理期间(debug teardown 数秒、MCP host 关闭前)
// agent 经 terminal.create_session 新建的 PTY 不在快照内,窗口关闭只走 3s grace,主进程退出后升级定时器不执行 →
// 忽略 SIGINT/SIGHUP 的长期命令成为孤儿;故此后 createTerminal 一律拒绝(与 shell exec / debug launch 同一闸)。
let shuttingDown = false;

/** 测试用:复位退出闸(模块级状态)。 */
export function resetTerminalShutdownForTest(): void {
  shuttingDown = false;
}

// 复用 TERMINAL_CREATE_CANCELLED:renderer 用户路径对它静默(退出时窗口已隐藏,无需报错),MCP 侧照常上抛。
function createRejectedQuittingError(): Error {
  return codedError(ERROR_CODES.TERMINAL_CREATE_CANCELLED, 'terminal create rejected: app is quitting');
}

/** 创建在途时会话被强杀(本层实例已拆除)。 */
function createCancelledError(id: string): Error {
  return codedError(ERROR_CODES.TERMINAL_CREATE_CANCELLED, `terminal create cancelled: ${id} was killed`);
}

// Test-only reset (P1-5 fix from design review v3)
export function __resetForTest(): void {
  if (sessionManager) {
    // 简单 reset:清掉 maps;不调 cleanupSessionLocal (会在 Op2b 后改成能 catch)
    instances.clear();
  }
  sessionManager = null;
  resizeChains.clear();
  exitedHistories.clear();
  unsubExitedHistoryPrune?.();
  unsubExitedHistoryPrune = null;
}

/**
 * Pull-based raw byte snapshot for IPC renderer attach (terminal:read_history).
 * Maps server-node SESSION_NOT_FOUND → empty (NEED-INFO-1=b decision: baseline
 * readRaw behavior on missing buffer was {data:'', truncated:false}).
 * truncated=true → prefix '\x1b[0m' to reset any retained CSI/OSC tail (P1-1).
 *
 * 历史与实时流衔接:先把合批窗口里的在途输出立即发出(偏移 < endOffset),再取快照 → 此后每批推送
 * 的偏移都 ≥ endOffset,不会有一批横跨快照边界。renderer 据此丢弃已含于快照的推送,避免同段输出写
 * 两次。PTY 输出入 ring buffer 与 handleChunk 在同一同步回调里,故此刻快照恰好止于 receivedChars。
 */
export function getBufferSnapshot(id: string): TerminalHistorySnapshot {
  const sm = getSessionManager();
  const inst = instances.get(id);
  if (inst) flushPending(id, inst);
  else {
    const retained = exitedHistories.get(id);
    if (retained) return retained;
  }
  try {
    const snapshot = sm.getBufferSnapshot(id);
    const data = snapshot.truncated ? RESET_PREFIX + snapshot.data : snapshot.data;
    // startOffset:快照首字符的累计偏移(ring buffer 挤掉最旧数据后不从 0 开始;reset 前缀不计入)。
    if (!inst) return { data, truncated: snapshot.truncated };
    const startOffset = inst.receivedChars - snapshot.data.length;
    // 被 ring buffer 挤掉的清除点不再带出(之前的内容已不在快照里)。
    const clearOffsets = inst.clearOffsets.filter((o) => o > startOffset);
    return {
      data,
      truncated: snapshot.truncated,
      endOffset: inst.receivedChars,
      startOffset,
      dimensions: dimensionsWithin(inst.dimensions, startOffset, inst.receivedChars),
      ...(clearOffsets.length > 0 ? { clearOffsets } : {}),
    };
  } catch (err) {
    const e = err as Error & { code?: string };
    if (e?.code === 'SESSION_NOT_FOUND') {
      return { data: '', truncated: false };
    }
    throw err;
  }
}

// PTY 退出后 server-node 立即删 ring buffer,而会话 metadata 进入 exited-retained 继续显示 tab。
// 退出时留一份最后快照,供从没打开过的(agent inactive panel)tab 回放;随 metadata 删除释放。
// 见 src/__tests__/terminal-exited-history。
const MAX_EXITED_HISTORIES = 16;
// 带退出时的 endOffset:挂载回放恰逢退出时,渲染端排队的退出前推送已含于快照,须照常按偏移丢弃。
const exitedHistories = new Map<string, TerminalHistorySnapshot>();
let unsubExitedHistoryPrune: (() => void) | null = null;

function pruneExitedHistories(): void {
  for (const id of exitedHistories.keys()) {
    if (!terminalSessions.get(id)) exitedHistories.delete(id);
  }
  if (exitedHistories.size === 0 && unsubExitedHistoryPrune) {
    unsubExitedHistoryPrune();
    unsubExitedHistoryPrune = null;
  }
}

function retainExitedHistory(id: string): void {
  // metadata 已删(关 tab / 关窗口触发的 kill)→ 无 tab 可回放,不保留。
  if (!terminalSessions.get(id)) return;
  let snapshot: ReturnType<typeof getBufferSnapshot>;
  try {
    snapshot = getBufferSnapshot(id);
  } catch {
    return;
  }
  if (!snapshot.data) return;
  exitedHistories.delete(id);
  exitedHistories.set(id, snapshot);
  if (exitedHistories.size > MAX_EXITED_HISTORIES) {
    const oldest = exitedHistories.keys().next().value;
    if (oldest !== undefined) exitedHistories.delete(oldest);
  }
  unsubExitedHistoryPrune ??= terminalSessions.subscribe(pruneExitedHistories);
}

export const MAX_EXITED_HISTORIES_FOR_TEST = MAX_EXITED_HISTORIES;

/** 追加清除点(之间无输出的重复清除等价于一次,不重复记)。 */
function withClearOffset(list: readonly number[], offset: number): number[] {
  return list[list.length - 1] === offset ? [...list] : [...list, offset];
}

/**
 * 清除终端(⌘K / 右键「清除」):在回放里记下清除点,renderer 回放写到该处时对 xterm 调 `clear()` —— 同 VSCode
 * TerminalInstance.clearBuffer → ptyService clearBuffer → 回放用的无界面 xterm `clear()`。不切掉清除点前的原始输出:按字节流
 * 切片无法等价于 clear()(会丢掉之前的模式设置如备用屏幕 ?1049h,也定不出 clear() 保留的那一个光标显示行)。在途批次先发出,
 * 清除点含它。只作用于回放(getBufferSnapshot,含已退出会话保留的快照);MCP terminal.read_output 按 since_seq 游标读
 * server-node 缓冲,不受影响(agent 不因用户清屏丢输出)。未知会话 no-op。BDD: src/__tests__/terminal-clear-buffer/
 */
export function clearBuffer(id: string): void {
  const inst = instances.get(id);
  if (inst) {
    flushPending(id, inst);
    // 顺带丢掉已被 ring buffer 挤出的清除点,列表不随反复清除无界增长。
    let startOffset = 0;
    try {
      startOffset = inst.receivedChars - getSessionManager().getBufferSnapshot(id).data.length;
    } catch {
      return; // pty 已退出(SESSION_NOT_FOUND)
    }
    inst.clearOffsets = withClearOffset(inst.clearOffsets.filter((o) => o > startOffset), inst.receivedChars);
    return;
  }
  const retained = exitedHistories.get(id);
  if (retained?.endOffset === undefined) return;
  exitedHistories.set(id, { ...retained, clearOffsets: withClearOffset(retained.clearOffsets ?? [], retained.endOffset) });
}

/**
 * Async line-based read for MCP terminal.read_output tool:入参出参就是兄弟包的协议类型(与工具契约同形,不做命名转换)。
 * SESSION_NOT_FOUND → rethrow with code='TERMINAL_SESSION_NOT_FOUND' preserving cause.
 */
export async function readOutput(input: ReadOutputInput): Promise<ReadOutputOutput> {
  try {
    return await getSessionManager().readOutput(input);
  } catch (err) {
    const e = err as Error & { code?: string };
    if (e?.code === 'SESSION_NOT_FOUND') {
      const wrapped = new Error(e.message, { cause: e }) as Error & { code: string };
      wrapped.code = 'TERMINAL_SESSION_NOT_FOUND';
      throw wrapped;
    }
    throw err;
  }
}

// warnOnce — keyed by `${channel}:${msgKey}` to avoid swallowing cross-session errors (P2-2)
// key 含会话 id、从不按会话清理 → 去重集合设容量上限:满了整体清空(极端规模下同 key 可能再告警一次,
// 换取内存不随历史会话数单调增长;正常规模下「同 key 只告警一次」语义不变)。
export const WARN_ONCE_MAX_KEYS = 1024;
const _warnedKeys = new Set<string>();
export function warnOnce(key: string, msg: string): void {
  if (_warnedKeys.has(key)) return;
  if (_warnedKeys.size >= WARN_ONCE_MAX_KEYS) _warnedKeys.clear();
  _warnedKeys.add(key);
  console.warn(`[terminal.service] ${msg}`);
}
/** 测试用:当前去重集合大小。 */
export function _warnedKeyCount(): number {
  return _warnedKeys.size;
}

// cleanupSessionLocal — idempotent local cleanup for Continuo-side state.
// Called sync BEFORE sm.kill (force/grace/window-close paths) because sm.kill
// disposes SessionManager onExit listener immediately (P0-1 fix from design review v3).
// Also called by SessionManager onExit handler for natural PTY exit (idempotent
// fallback — second call returns early since instances.has(id) === false).
function cleanupSessionLocal(id: string, exitCode: number): void {
  const instance = instances.get(id);
  if (!instance) return; // idempotent — already cleaned

  // 1. Flush any buffered output (also clears flushTimer).
  // The last chunk still sitting in the throttle window (often the command's final result / exit
  // banner) would otherwise be silently dropped. (审计 #1)
  // 先于标记退出:「已退出」快照同步广播、renderer 随即写退出说明,最后的输出(如崩溃堆栈)晚到就排在说明之后
  //(VSCode terminalProcess 冲刷完数据才触发 exit)
  flushPending(id, instance);

  // 1b. Mark exited in metadata
  try {
    terminalSessions.setExited(id, exitCode);
  } catch (err) {
    warnOnce(`setExited:${id}`, `terminalSessions.setExited threw for ${id}: ${(err as Error).message}`);
  }
  // 1c. ring buffer 即将被 server-node 删除(自然退出 onExit 之后 / sm.kill 时)→ 先留快照。
  // 退出强杀(cleanupAll)时不留:进程随即退出、快照无人读取,每个 PTY 拼最多 1MiB 只白占主线程与堆。
  if (!shuttingDown) retainExitedHistory(id);

  // 2. Clear all timers
  if (instance.killTimer) {
    clearTimeout(instance.killTimer);
    instance.killTimer = null;
  }
  if (instance.processTitleTimer) {
    clearTimeout(instance.processTitleTimer);
    instance.processTitleTimer = null;
  }
  // 已退出:不再有前台程序(标题回到自动名 +「已退出」)。
  terminalSessions.setTitleField(id, 'processName', undefined);

  // 3. Continuo-specific cleanup (shellCleanup is async — P1-1 fix)
  try {
    const cleanupResult = instance.shellCleanup?.();
    if (cleanupResult && typeof (cleanupResult as Promise<unknown>).catch === 'function') {
      void (cleanupResult as Promise<unknown>).catch((err) =>
        warnOnce(`shellCleanup:${id}`, `shellCleanup rejected for ${id}: ${(err as Error).message}`),
      );
    }
  } catch (err) {
    warnOnce(`shellCleanup-sync:${id}`, `shellCleanup threw sync for ${id}: ${(err as Error).message}`);
  }

  if (instance.mcpToken) {
    try {
      mcpRevokers().byToken(instance.mcpToken);
    } catch (err) {
      warnOnce(`mcpRevoke:${id}`, `mcpToken revoke threw for ${id}: ${(err as Error).message}`);
    }
  }

  // 4. Remove from the map (finally-style — even if above threw)
  instances.delete(id);
  resizeChains.delete(id); // race(R17):清 resize 串行链,防 session 关闭后泄漏
}

interface Instance {
  /** 该会话输出的投递目标(所属窗口)。 */
  readonly target: WebContents;
  pendingData: string;
  /** pendingData 首字符的累计偏移。 */
  pendingStart: number;
  /** 本会话累计收到的 PTY 输出字符数(UTF-16 code unit),历史回放与实时流衔接的坐标。 */
  receivedChars: number;
  flushTimer: NodeJS.Timeout | null;
  killTimer: NodeJS.Timeout | null;
  /** 前台进程名节流刷新 / 低频轮询(见 scheduleProcessTitleRefresh)。 */
  processTitleTimer: NodeJS.Timeout | null;
  /** processTitleTimer 的到期时刻(monotonicNow 坐标)。 */
  processTitleDue: number;
  /** 清除终端时的累计偏移(升序,见 clearBuffer);回放时 renderer 在这些位置 clear()。 */
  clearOffsets: number[];
  /** 当前 1s 吞吐窗口内累计 UTF-8 字节数(窗口起点 windowStart,惰性滚动)。 */
  bytesPerSecond: number;
  /** 当前吞吐窗口起点(ms,以创建时刻对齐,每格 THROTTLE_RESET_INTERVAL_MS)。 */
  windowStart: number;
  readonly mcpToken: string;
  readonly shellCleanup: () => Promise<void>;
  /** spawn 的 shell 路径(runningChildProcess 与前台进程名比较)。 */
  readonly shell: string;
  /** shell 用 OSC 7 上报过当前目录(之后以上报值为准,见 currentCwd)。 */
  cwdReported: boolean;
  /** PTY 尺寸变化记录(按偏移升序,有上限),历史回放按段还原当时的尺寸。见 recordPtyDimensions。 */
  readonly dimensions: TerminalReplayDimensions[];
}

/** 尺寸记录条数上限:超出丢最旧的(那段回放沿用下一条的尺寸;ring buffer 也早把它挤掉了)。 */
export const TERMINAL_DIMENSIONS_MAX = 64;

/**
 * PTY 尺寸实际改变时记一笔(VSCode TerminalRecorder.handleResize):生效处 = 此刻累计偏移。同一偏移上的连续 resize
 * 只留最后一次(中间那次没有输出);尺寸未变不记。
 */
function recordPtyDimensions(inst: Instance, cols: number, rows: number): void {
  const list = inst.dimensions;
  const last = list[list.length - 1];
  if (last && last.cols === cols && last.rows === rows) return;
  if (last && last.offset === inst.receivedChars) list.pop();
  const prev = list[list.length - 1];
  if (prev && prev.cols === cols && prev.rows === rows) return;
  list.push({ offset: inst.receivedChars, cols, rows });
  if (list.length > TERMINAL_DIMENSIONS_MAX) list.shift();
}

/** 落在 [startOffset, endOffset) 里的尺寸段:起点之前的最后一条作为开头那段(偏移夹到 startOffset)。 */
function dimensionsWithin(
  list: readonly TerminalReplayDimensions[],
  startOffset: number,
  endOffset: number,
): TerminalReplayDimensions[] {
  const out: TerminalReplayDimensions[] = [];
  for (const d of list) {
    if (d.offset >= endOffset) break;
    if (d.offset <= startOffset) out.length = 0;
    out.push(d.offset < startOffset ? { ...d, offset: startOffset } : d);
  }
  // 最旧的记录已被丢弃(开头那段没有记录)→ 沿用第一条的尺寸。
  if (out[0] && out[0].offset > startOffset) out[0] = { ...out[0], offset: startOffset };
  return out;
}

const instances = new Map<string, Instance>();
// race(R17):per-session resize 串行链。连续 resize IPC 各自启动 SessionManager.resize() 不
// 串行,底层 Promise 可能乱序完成 —— 较早的小尺寸若晚于较新的大尺寸完成,会把 PTY 行列数回退
// 到旧值(UI 已按最新尺寸渲染但 PTY 停在旧 cols/rows → 换行/全屏 TUI/光标错乱)。经此链按调用
// 顺序串行应用,最新一次自然最后生效(last-wins,不回退)。
const resizeChains = new Map<string, Promise<unknown>>();

// ── 纯函数(可单测,export)─────────────────────────────────────

/**
 * 超出 maxBytes 时只保留尾部,前置 ANSI reset 防色码脏话。
 * 截断点若落在一个转义序列内部,就把截断点向后挪到该序列之后(见函数内说明)— 防 ANSI escape
 * 序列(如 `\x1b[31m`)被切成两半成乱码。
 */
// 边界(E244):前置的 ANSI reset(`\x1b[0m`)是 4 个 ASCII 字节。截断预算须先扣除它,否则返回值
// (reset + 尾部数据)真实字节数 = maxBytes + 4,违反"≤ maxBytes"契约(小上限/通用复用时明显超限)。
const RESET_PREFIX = '\x1b[0m';
const RESET_PREFIX_BYTES = 4;

/**
 * 从 `start`(一个 ESC 的下标)起的转义序列结束位置(最后一个字符之后的下标)。串尾未终结 → data.length。
 *  - CSI `ESC [`:参数字节 0x30–0x3F、中间字节 0x20–0x2F、终结符 0x40–0x7E(ECMA-48;含 `?`、`:`、空格等)。
 *  - 字符串序列 OSC `ESC ]` / DCS `ESC P` / SOS `ESC X` / PM `ESC ^` / APC `ESC _`:到 ST(`ESC \\`)、CAN / SUB 或下一个 ESC;BEL 只终结 OSC(同 xterm)。
 *  - 其它:中间字节 0x20–0x2F 若干 + 一个终结字节(`ESC ( B`、`ESC c` 等)。
 */
function escapeSequenceEnd(data: string, start: number): number {
  const len = data.length;
  const kind = data.charCodeAt(start + 1);
  if (Number.isNaN(kind)) return len;
  let j = start + 2;
  if (kind === 0x5b) {
    while (j < len && data.charCodeAt(j) >= 0x30 && data.charCodeAt(j) <= 0x3f) j += 1;
    while (j < len && data.charCodeAt(j) >= 0x20 && data.charCodeAt(j) <= 0x2f) j += 1;
    if (j >= len) return len;
    // 只消费合法的终结字节;畸形序列(被另一个 ESC、换行、非 ASCII 打断)到此为止,不吃后面的内容。
    const final = data.charCodeAt(j);
    return final >= 0x40 && final <= 0x7e ? j + 1 : j;
  }
  // 字符串序列:OSC `ESC ]`、DCS `ESC P`(sixel)、SOS `ESC X`、PM `ESC ^`、APC `ESC _` —— 载荷到 BEL / ST 为止
  // 同 xterm:CAN / SUB 中止序列(连同自身);别的 ESC 开始新序列,当前的到此为止 —— 否则很早出现、从未终结的 `ESC ]`
  // (cat 二进制混进来的)会让后面的整批输出都被当成它的载荷跳过。
  if (kind === 0x5d || kind === 0x50 || kind === 0x58 || kind === 0x5e || kind === 0x5f) {
    for (; j < len; j += 1) {
      const code = data.charCodeAt(j);
      if (code === 0x07 && kind === 0x5d) return j + 1; // BEL 只终结 OSC;DCS / SOS / PM / APC 里的 BEL 被忽略(xterm 同)
      if (code === 0x18 || code === 0x1a) return j + 1;
      if (code === 0x1b) return data.charCodeAt(j + 1) === 0x5c ? j + 2 : j;
    }
    return len;
  }
  j = start + 1;
  while (j < len && data.charCodeAt(j) >= 0x20 && data.charCodeAt(j) <= 0x2f) j += 1;
  if (j >= len) return len;
  const final = data.charCodeAt(j);
  return final >= 0x30 && final <= 0x7e ? j + 1 : j;
}

export function safeTruncate(data: string, maxBytes: number): string {
  // 边界(E149,E125 同族):按真实 UTF-8 字节判定/截断(旧实现 data.length=UTF-16 code unit →
  // 多字节输出保留远超 maxBytes 字节)。从尾部累积字节,找保留 ≤ maxBytes 字节的最早**字符边界**。
  if (utf8ByteLength(data) <= maxBytes) return data;

  // 边界(E244):预算扣除 reset 前缀字节,使最终返回值(reset + slice)总字节 ≤ maxBytes。
  // maxBytes < 前缀字节(4)时预算为 0 → 仅返回 reset(此退化场景无法更小,前缀本身即 4 字节)。
  const budget = Math.max(0, maxBytes - RESET_PREFIX_BYTES);
  let bytes = 0;
  let cutPoint = data.length;
  for (let i = data.length - 1; i >= 0; ) {
    let step = 1;
    let cp = data.charCodeAt(i);
    // 低代理:与前一个高代理合成 astral code point(4 bytes,消费 2 code unit)。
    if (cp >= 0xdc00 && cp <= 0xdfff && i > 0) {
      const hi = data.charCodeAt(i - 1);
      if (hi >= 0xd800 && hi <= 0xdbff) {
        cp = 0x10000;
        step = 2;
      }
    }
    const b = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp >= 0x10000 ? 4 : 3;
    if (bytes + b > budget) break; // 边界(E244):用扣除 reset 前缀后的预算
    bytes += b;
    cutPoint = i - step + 1;
    i -= step;
  }

  // 转义序列边界:截断点若落在一个转义序列内部,保留的尾部会以序列残片开头(屏幕上多出 `25l` / `m` /
  // `]0;title` 之类的可见字符)。向前找最近的 ESC,若它的序列跨过截断点,就把截断点**向后**挪到该序列
  // 之后:跳过残片,且不多带字节(向前回退到 ESC 会突破 maxBytes 预算)。
  // 不限回看距离:字符串序列(内联图片 OSC 1337、sixel DCS、长链接 OSC 8)的载荷可远超任何固定窗口,截断点落在载荷中间时
  // 保留的尾部以载荷残片开头,xterm 把它整屏当文本打印。lastIndexOf 是原生扫描,最近的 ESC 之后的序列只解析一次。
  if (cutPoint > 0) {
    const esc = data.lastIndexOf('\x1b', cutPoint - 1);
    if (esc >= 0) {
      const end = escapeSequenceEnd(data, esc);
      if (end > cutPoint) cutPoint = end;
    }
  }

  return RESET_PREFIX + data.slice(cutPoint);
}

// ── PTY 生命周期 ──────────────────────────────────────────────

/** server-node 在 spawn 前校验 shell 可执行文件的错误码 → Continuo 错误码(VSCode terminalProcess._validateExecutable)。 */
const SHELL_LAUNCH_CODES: Readonly<Record<string, string>> = {
  SHELL_NOT_FOUND: ERROR_CODES.TERMINAL_SHELL_NOT_FOUND,
  SHELL_NOT_A_FILE: ERROR_CODES.TERMINAL_SHELL_NOT_A_FILE,
};

/**
 * sm.create 的 shell 校验失败改抛 Continuo 错误码,details.path 带 shell 路径(经 safeHandle 透传,renderer 作文案插值);
 * 其它错误原样返回。server-node 尚无该校验时不会出现这两个 code(shell 照旧 spawn 后以 1 退出)。
 */
function toShellLaunchError(err: unknown, shell: string): unknown {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  const mapped = typeof code === 'string' && Object.hasOwn(SHELL_LAUNCH_CODES, code) ? SHELL_LAUNCH_CODES[code] : undefined;
  if (mapped === undefined) return err;
  return Object.assign(codedError(mapped, (err as Error).message), { details: { path: shell } });
}

export async function createTerminal(
  id: string,
  win: BrowserWindow,
  shell: string,
  args: string[],
  cwd: string,
  env?: Record<string, string>,
  meta?: { mcpToken?: string },
): Promise<void> {
  if (shuttingDown) throw createRejectedQuittingError();
  if (instances.has(id)) {
    throw new Error(`Terminal id "${id}" already exists`);
  }

  // Windows env 键大小写不敏感:宿主 `Path` 与调用方 `PATH` 普通展开会两键并存,node-pty 按插入顺序写
  // 环境块,子进程取到宿主值、调用方覆盖失效 → mergeSpawnEnv 只留后者的键(非 Windows 即普通展开)。
  const baseEnv = mergeSpawnEnv(mergeSpawnEnv(process.env, {
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    // 显式声明终端身份,让用户 .zshrc / .bashrc 能区分 Continuo 与 iTerm。
    // 不显式设的话以下变量会从启动 Continuo 的父进程继承(常见 iTerm),
    // 用户的 if [[ TERM_PROGRAM == iTerm.app || LC_TERMINAL == iTerm2 ]]
    // 会误判,加载 powerline 主题而 Continuo xterm.js 调色板对不上 → light
    // 模式下 segment 黑底黑字。两个都得覆盖,||  任一命中就误判。
    TERM_PROGRAM: 'Continuo',
    LC_TERMINAL: 'Continuo',
  }), env ?? {});
  const baseEnvWithLang = withPtyLangEnv(
    baseEnv as Record<string, string | undefined>,
    getCurrentLocale(),
  );
  // bash / fish 不调用 helper(其 env 污染子进程,见 skipsShellIntegration);zsh 在 helper 内本就
  // 是 no-op。代价:bash / fish 暂无 OSC7 cwd 跟踪。准备失败(写脚本时磁盘满 / 权限 / ENOENT)直接上抛:
  // 此刻尚未分配本层资源,已签发的 mcpToken 由签发它的 ipc 层吊销。
  const { env: shellEnv, cleanup: shellCleanup } = skipsShellIntegration(shell)
    ? { env: baseEnvWithLang, cleanup: async () => {} }
    : await prepareShellIntegrationEnv(shell, baseEnvWithLang);
  // 退出闸:shell integration 准备是异步边界,期间 cleanupAll 可能已开始 → spawn 前复查。
  if (shuttingDown) {
    void shellCleanup().catch(() => {
      // ignore rollback cleanup errors
    });
    throw createRejectedQuittingError();
  }
  const envWithHookEvents = mergeSpawnEnv(shellEnv, {
    [CONTINUO_HOOK_EVENTS_DIR_ENV]: hookEventsDirFor(app.getPath('userData')),
    // 正确性(会话绑定):managed Stop hook 把它写进事件文件名,broker 据此只把 Stop 事件交给本会话的
    // await_stop_hook 等待者(不按 cwd 串给同窗口他会话)。放在 shellEnv 之后,用户 env 不能覆盖。
    // 非安全边界:会话内进程可改写该变量或直接读写 hook-events 目录,这里只防事件串会话。
    [TERMINAL_SESSION_ENV]: id,
  });
  // 强制 login + interactive shell:对齐 iTerm 默认行为 (`exec -l zsh`)。
  // 没 -l/-i 时 zsh 偶发不启 ZLE → zsh-autosuggestions 等 widget plugin 失效。
  // 用户传 args 优先,只在用户没传时加默认 flag。
  // 跨平台:`-l -i` 是 POSIX 交互 shell 语义,Windows powershell/cmd 不识别会启动失败,
  // /bin/sh(dash)/ 未知 shell 也未必支持 → defaultShellArgs 仅对 zsh/bash/fish 追加。
  // 刻意不采用 helper 返回的 bash args(['--rcfile', <rc>, '-i']):那是非 login 启动,不读
  // /etc/profile(macOS path_helper 在此),且 rcfile 无条件依次 source .bash_profile/.profile/
  // .bashrc → 重复执行、偏离 `-l -i` 语义(且 bash 现已整体不调用 helper,见上)。待兄弟仓库 helper
  // 仿 VSCode shellIntegration-bash 模拟 login 启动文件选择后再启用(doc/follow-ups.md)。
  const finalArgs = args.length === 0 ? defaultShellArgs(shell) : args;
  const inst: Instance = {
    target: win.webContents,
    pendingData: '',
    pendingStart: 0,
    receivedChars: 0,
    flushTimer: null,
    killTimer: null,
    processTitleTimer: null,
    processTitleDue: 0,
    clearOffsets: [],
    bytesPerSecond: 0,
    windowStart: monotonicNow(),
    mcpToken: meta?.mcpToken ?? '',
    shellCleanup,
    shell,
    cwdReported: false,
    // 与下面 sm.create 的初始尺寸一致。
    dimensions: [{ offset: 0, cols: 120, rows: 40 }],
  };

  // PHASE 1: register all Continuo-side state BEFORE PTY spawn.
  instances.set(id, inst);

  try {
    // PHASE 2: spawn PTY via SessionManager.
    await getSessionManager().create({
      session_id: id,
      shell,
      args: finalArgs,
      env: envWithHookEvents as Record<string, string>,
      cwd,
      cols: 120,
      rows: 40,
      name: shell,
    });
  } catch (err) {
    // 创建在途时被强杀(forceKill / kill 宽限到期):本层实例已由 cleanupSessionLocal 拆除(含 shellCleanup),不再回滚,
    // 也不删可能已换成的同 id 新实例;server-node 的取消(SESSION_CREATE_CANCELLED)等错误一律按取消收场。
    if (instances.get(id) !== inst) throw createCancelledError(id);
    // PHASE 3: rollback all PHASE 1 state on sm.create failure.
    instances.delete(id);
    try {
      void inst.shellCleanup().catch(() => {
        // ignore rollback cleanup errors
      });
    } catch {
      // ignore rollback cleanup errors
    }
    throw toShellLaunchError(err, shell);
  }
  // 退出闸:spawn 在途时 cleanupAll 开始 —— 它对尚未建立的 session 发的 SIGKILL 落空,本地状态也已拆除;
  // PTY 此刻才真正建立,不强杀即成孤儿。cleanupSessionLocal 幂等(已被拆除则 no-op)。
  if (shuttingDown) {
    cleanupSessionLocal(id, -1);
    await getSessionManager()
      .kill({ session_id: id, signal: 'SIGKILL' })
      .catch(() => undefined); // 进程正在退出,忽略 kill race。
    throw createRejectedQuittingError();
  }
  // 同理,创建在途时被强杀(撤销 agent 授权 → forceKill 等):当时 sm.kill 对尚未登记的会话落空(server-node 无取消占位时
  // PTY 照常建出)→ 现在补杀,不留孤儿 PTY。
  if (instances.get(id) !== inst) {
    await getSessionManager()
      .kill({ session_id: id, signal: 'SIGKILL' })
      .catch(() => undefined);
    throw createCancelledError(id);
  }
}

/**
 * 持有该 MCP token 的终端会话 id(每个 PTY 签发一个 token 注入其 env);没有 → null。只给授权弹窗显示「来自哪个终端」用,
 * 不作授权依据(同用户进程读到 token 也能冒用,见 agent-terminal-mcp-auth 残余风险)。
 */
export function sessionIdForMcpToken(token: string): string | null {
  if (!token) return null;
  for (const [id, instance] of instances) {
    if (instance.mcpToken === token) return id;
  }
  return null;
}

export function has(id: string): boolean {
  return instances.has(id);
}

/**
 * 终端里正在运行的子程序名;只有 shell / 无实例 / 取不到 → null。关闭终端 / 退出前确认用
 *(VSCode terminal.integrated.confirmOnKill / confirmOnExit)。
 * 以 shell 的直接子进程为准(VSCode ChildProcessMonitor 只看进程树,含后台作业 `sleep 317 &`;唯一子进程在忽略列表 → 不算,
 * 见 terminal-child-processes):不算 → null;算 → 前台进程不是 shell 本身时用前台进程名(对话框文案),否则用该子进程名。
 * 进程树取不到(Windows、ps 失败 / 超时)→ 回退只看前台:前台不是 shell → 前台进程名,否则 null。
 * server-node 的 SessionManager 不暴露 pty,这里按其私有字段形态(sessions Map → { pty })读 node-pty 的
 * `process`(前台进程名)与 `pid`;形态变化时取不到 → null(不确认,直接关),守护见 terminal-vscode-parity 规范。
 * Windows 上 node-pty 的 process 恒为 shell 文件名、进程树不查 → 恒 null(VSCode 在 Windows 用进程树,这里不实现)。
 */
export async function runningChildProcess(id: string, deps?: ChildProcessDeps): Promise<string | null> {
  const inst = instances.get(id);
  if (!inst) return null;
  const name = foregroundProcess(id);
  if (name === null) return null;
  const foregroundIsShell = isShellProcessName(name, inst.shell);
  const pid = shellPid(id);
  const children = pid === null ? null : await shellChildProcesses(pid, deps);
  if (children === null) return foregroundIsShell ? null : name;
  const counted = countedChildProcess(children);
  if (counted === null) return null;
  return foregroundIsShell ? counted : name;
}

/** 记下 shell 已用 OSC 7 上报当前目录(会话 cwd 此后即 shell 的当前目录)。 */
export function noteCwdReported(id: string): void {
  const inst = instances.get(id);
  if (inst) inst.cwdReported = true;
}

/**
 * 终端当前目录(拆分终端继承用;VSCode splitCwd: inherited):shell 上报过 OSC 7 → null(调用方用会话 cwd);否则 shell 进程的
 * 真实当前目录(VSCode TerminalProcess.getCwd:mac lsof / Linux /proc,见 terminal-process-cwd);取不到 → null。
 */
export async function shellProcessCwd(id: string, deps?: ProcessCwdDeps, evenIfReported = false): Promise<string | null> {
  const inst = instances.get(id);
  if (!inst || (inst.cwdReported && !evenIfReported)) return null;
  const pid = shellPid(id);
  return pid === null ? null : readProcessCwd(pid, deps);
}

/** node-pty 的 shell 进程 pid(同 foregroundProcess 按 SessionManager 私有字段形态读);取不到 → null。 */
function shellPid(id: string): number | null {
  const internals = getSessionManager() as unknown as {
    readonly sessions?: ReadonlyMap<string, { readonly pty?: { readonly pid?: unknown } }>;
  };
  let pid: unknown;
  try {
    pid = internals.sessions?.get(id)?.pty?.pid;
  } catch {
    return null;
  }
  return typeof pid === 'number' ? pid : null;
}

/** node-pty 的前台进程名(含 shell 本身);取不到 → null。 */
function foregroundProcess(id: string): string | null {
  const internals = getSessionManager() as unknown as {
    readonly sessions?: ReadonlyMap<string, { readonly pty?: { readonly process?: unknown } }>;
  };
  let name: unknown;
  try {
    name = internals.sessions?.get(id)?.pty?.process;
  } catch {
    return null; // pty fd 已关闭等
  }
  return typeof name === 'string' && name !== '' ? name : null;
}

// race(R4):必须 await sendInput 并把真实结果上抛。此前 fire-and-forget 恒返 true → IPC 恒
// ok:true,即使 PTY 在 instances.get(id) 与实际 sendInput 之间退出 / server-node 拒绝写入,
// renderer 也收到假成功 —— 用户输入在终端退出/重启边界被静默丢弃,前端 A144 的 r.ok 检查失效。
// 不变式:sendInput(server-node SessionManager)在调用当下同步 pty.write —— terminal:write 的块数组靠它在一次 IPC 内按序入队。
export async function write(id: string, data: string): Promise<boolean> {
  const inst = instances.get(id);
  if (!inst) return false;
  try {
    await getSessionManager().sendInput({ session_id: id, data });
    return true;
  } catch (err) {
    warnOnce(`sendInput:${id}`, `sendInput failed for ${id}: ${(err as Error).message}`);
    return false;
  }
}

export async function resize(
  id: string,
  cols: number,
  rows: number,
): Promise<boolean> {
  const inst = instances.get(id);
  if (!inst) return false;
  // race(R17):把本次 resize 接到该 session 的串行链尾 —— 保证按调用顺序应用到 PTY,避免乱序
  // 完成导致旧尺寸覆盖新尺寸。链尾吞错,前次失败不阻断后续 resize。
  // race(R96):此前 fire-and-forget 恒返 true,PTY resize 失败只 warn → renderer 无从感知,
  // 误以为该尺寸已同步、后续同尺寸不重试 → xterm DOM 与 PTY 尺寸长期不一致(TUI 错乱)。改为
  // 等本次 resize 在串行链中的真实结果并上抛(true/false)。链尾仍保持 void+吞错供后续串行,
  // 本调用单独返回自己这次的布尔结果。
  // 串行 + 排空回收走共享 runSerialPerKey(任务自身吞错返回 false,链不会被 reject 打断)。
  return runSerialPerKey(resizeChains, id, () =>
    getSessionManager()
      .resize({ session_id: id, cols, rows })
      .then(
        () => {
          // 实例已换(同 id 重建)/ 已结束:不记到别的会话上。
          if (instances.get(id) === inst) recordPtyDimensions(inst, cols, rows);
          return true;
        },
        (err) => {
          warnOnce(
            `resize:${id}`,
            `resize failed for ${id}: ${(err as Error).message}`,
          );
          return false;
        },
      ),
  );
}

// race(R12,R4 同族):await Ctrl-C 写入并上抛真实结果。此前 fire-and-forget 恒「成功」→ IPC
// 在实际中断前返回成功,PTY 检查后退出 / 写入失败时中断静默丢失,用户/agent 以为已中断但
// 进程可能继续跑。返回 false 让调用方(MCP terminal.kill 的 SIGINT 分支)上抛,不回报假成功。
export async function interrupt(id: string): Promise<boolean> {
  const inst = instances.get(id);
  if (!inst) return false;
  try {
    await getSessionManager().sendInput({ session_id: id, data: '\x03' });
    return true;
  } catch (err) {
    warnOnce(`interrupt:${id}`, `interrupt failed for ${id}: ${(err as Error).message}`);
    return false;
  }
}

/**
 * 挂断 shell:向 pty 的 shell 进程发 SIGHUP(VSCode TerminalProcess.shutdown → node-pty IPty.kill() 默认 SIGHUP,
 * 即 `process.kill(pty.pid, 'SIGHUP')`)。shell 收到 SIGHUP 先把 SIGHUP 转发给它的全部作业(含 `cmd &` 后台作业)再退出;
 * 直接 SIGKILL shell 则后台作业被 init 收养继续跑。只发给本会话 pty 的 shell pid,且只在 SessionManager 仍登记该会话
 *(未退出,pid 未被回收)时发。Windows 无 SIGHUP(node-pty 走 conpty)→ 不发。返回是否已发出。
 * BDD: src/__tests__/terminal-close-hangup/
 */
function hangUp(id: string): boolean {
  if (process.platform === 'win32') return false;
  const pid = shellPid(id);
  if (pid === null) return false;
  try {
    process.kill(pid, 'SIGHUP');
    return true;
  } catch {
    return false; // 进程已退出(ESRCH)
  }
}

// 强杀 / 退出应用时挂断后等 shell 转发 SIGHUP 并退出的上限(shell 收到 SIGHUP 通常几十 ms 内退出),超时再 SIGKILL。
const HANGUP_GRACE_MS = 500;
const HANGUP_POLL_MS = 20;

/**
 * 优雅终止:先挂断 shell(SIGHUP;拿不到 pid / Windows → Ctrl+C),3s 后仍未退出再 SIGKILL。
 * 重复调 kill 同 id 不会重复设 timer。
 */
export function kill(id: string): void {
  const inst = instances.get(id);
  if (!inst) return;
  if (inst.killTimer) return;

  // Step 1: SIGHUP the shell (its jobs get HUP too); fallback Ctrl+C.
  if (!hangUp(id)) {
    void getSessionManager()
      .sendInput({ session_id: id, data: '\x03' })
      .catch((err) => warnOnce(`kill-ctrlc:${id}`, `kill Ctrl+C failed for ${id}: ${(err as Error).message}`));
  }

  // Step 2: 3s grace, then SYNC cleanup + sm.kill (P0-1 fix from design review v3).
  inst.killTimer = setTimeout(() => {
    inst.killTimer = null;
    cleanupSessionLocal(id, -1);
    void getSessionManager()
      .kill({ session_id: id, signal: 'SIGKILL' })
      .catch((err) => warnOnce(`kill-sigkill:${id}`, `sm.kill SIGKILL failed for ${id}: ${(err as Error).message}`));
  }, KILL_GRACE_PERIOD_MS);
}

/**
 * P4 — 强杀:不等 3s grace。先挂断 shell(SIGHUP,让它把作业一并挂断),HANGUP_GRACE_MS 后仍未退出再 SIGKILL;
 * 挂断发不出(拿不到 pid / Windows)→ 立即 SIGKILL。撤销已设的 grace timer(若有),避免重复 kill。
 * 先同步做本地清理(cleanupSessionLocal,exitCode 记 -1)再发 SIGKILL:sm.kill 会卸掉 exit 监听,
 * 等不到 PTY 的自然 onExit。
 */
export function forceKill(id: string): void {
  const inst = instances.get(id);
  if (!inst) return;
  if (inst.killTimer) {
    clearTimeout(inst.killTimer);
    inst.killTimer = null;
  }
  // SYNC cleanup BEFORE sm.kill (P0-1 fix).
  // exitCode -1 is deliberate: force-killed PTYs don't deliver a natural exit code.
  cleanupSessionLocal(id, -1);
  const sigkill = (): void => {
    void getSessionManager()
      .kill({ session_id: id, signal: 'SIGKILL' })
      .catch((err) => warnOnce(`forceKill:${id}`, `forceKill failed for ${id}: ${(err as Error).message}`));
  };
  // 已自行退出 → SessionManager 已删会话,sm.kill 是 no-op。
  if (hangUp(id)) setTimeout(sigkill, HANGUP_GRACE_MS);
  else sigkill();
}

/**
 * 主进程退出前调,终止所有 PTY 防 zombie / 孤儿(尤其 agent 跑的长任务子进程)。
 * 不能用 kill():它把 SIGKILL 放进 3s grace timer,进程退出时 timer 永不 fire(审计 P1)。
 * 先挂断全部 shell(SIGHUP,作业随之挂断),至多等 HANGUP_GRACE_MS 让它们退出,再 SIGKILL 仍在的(VSCode 退出时
 * 对每个 pty 调 IPty.kill() = SIGHUP)。返回 await 全部完成的 promise,供 before-quit 在 app.quit() 前等待。
 * 开始即置退出闸,结束前再扫一遍登记表,强杀清理期间漏网登记的 PTY。
 */
export async function cleanupAll(): Promise<void> {
  shuttingDown = true;
  await forceKillAllRegistered();
  await forceKillAllRegistered();
}

async function forceKillAllRegistered(): Promise<void> {
  if (instances.size === 0) return; // 没开过终端就别 lazy-init SessionManager
  const sm = getSessionManager();
  const ids = new Array<string>(instances.size);
  const kills = new Array<Promise<void>>(instances.size);
  let count = 0;
  let anyHungUp = false;
  for (const id of instances.keys()) {
    const inst = instances.get(id);
    if (inst?.killTimer) {
      clearTimeout(inst.killTimer);
      inst.killTimer = null;
    }
    // 同步本地拆除(timers / listeners / mcp token revoke),exitCode -1。
    cleanupSessionLocal(id, -1);
    if (hangUp(id)) anyHungUp = true;
    ids[count++] = id;
  }
  ids.length = count;
  // shell 退出后 SessionManager 删会话 → shellPid 取不到。
  const anyAlive = (): boolean => ids.some((id) => shellPid(id) !== null);
  for (let waited = 0; anyHungUp && waited < HANGUP_GRACE_MS && anyAlive(); waited += HANGUP_POLL_MS) {
    await new Promise<void>((resolve) => setTimeout(resolve, HANGUP_POLL_MS));
  }
  for (let i = 0; i < count; i++) {
    kills[i] = sm.kill({ session_id: ids[i]!, signal: 'SIGKILL' }).then(
      () => undefined,
      () => undefined, // 进程正在退出,忽略 kill race。
    );
  }
  kills.length = count;
  await Promise.all(kills);
}
