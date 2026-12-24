// Terminal IPC 接入(M-Terminal Step T2 + Agent Terminal MCP P1)。
// invoke 通道 + push event 通道(清单见 shared/terminal-channels)。schemas / handlers 单独 export 给 spec 测;
// registerTerminalIpc() 真注册 + 订阅 sessions_changed 广播给所有 BrowserWindow。

import { app, BrowserWindow } from 'electron';
import * as crypto from 'node:crypto';
import { z } from 'zod';
import {
  safeHandleWithWindow,
} from '../safe-handle';
import { SESSION_UPDATE_CWD_CHANNEL, TERMINAL_CHANNELS } from '../../shared/terminal-channels';
import { getDefaultShell, isAllowedShell } from '@continuo-terminal/server-node';
import { shellFamilyForPath } from '../services/shell-args';
import { processDisplayName } from '../../shared/shell-process-name';
import { ERROR_CODES } from '../../shared/error-codes';
import {
  TerminalCreateInputSchema,
  LABEL_MAX,
  PATH_MAX,
  type TerminalCreateInput,
} from '../../shared/terminal-create';
import * as os from 'node:os';
import {
  MAX_TERMINAL_LINK_CANDIDATES,
  resolveTerminalLinkPaths,
} from '../services/terminal-link-resolver';
import * as termService from '../services/terminal.service';
import * as terminalSessions from '../services/terminal-sessions.service';
import { mcpRevokers, type McpCallCtx } from '../services/mcp-host.service';
import type { CreateSessionPtyInput } from '../services/mcp-tools-terminal';
import { getWorkspaceRoot as getWindowWorkspaceRoot } from '../services/window-workspace-roots.service';
// 边界(E33,E11/E23 同族):session id 此前各 schema 只 .min(1) 无上限。id 进会话表查找 + 错误消息
// 拼接 + sessions_changed 广播,畸形超长 id/cwd 会让主进程会话表/快照/Dock 渲染携带巨大字符串。
// id 是 `term-<uuid>` 形态,256 远超真实;cwd 复用 create 的 PATH_MAX。
// E203:常量收口到 shared/session-id-limits(此前 terminal.store.ts / 本文件 / MCP tools 各副本,防漂移)。
import { SESSION_ID_MAX } from '../../shared/session-id-limits';
// 边界(E219,E125/E127/E129 字节 vs code-unit 族):terminal:write data 须按真实 UTF-8 字节限,
// 非 .max()(UTF-16 code unit)—— CJK/emoji 在 length≤上限时真实字节数倍超,实际写 6-8MB 到 PTY/IPC。
import { utf8BytesExceed } from '../../shared/utf8-byte-length';
import { broadcastToWindows, SKIP_BROADCAST } from '../lib/broadcast';
import { mergeSpawnEnv } from '../lib/child-spawn-hardening';
import { codedError } from '../../shared/error-message';
import { defaultTerminalTitle, type TerminalSessionSnapshot } from '../../shared/terminal-session';
import { arraysEqual } from '../../shared/array-equal';
import { TERMINAL_WRITE_MAX_BYTES, TERMINAL_WRITE_MAX_CHUNKS } from '../../shared/terminal-session-limits';
import { discardTerminalSession } from '../services/terminal-discard';
import { statDirGated } from '../lib/dir-stat-gate';
import { isFullyQualifiedPath } from '../lib/terminal-cwd-path';

// ── 常量 ─────────────────────────────────────────────────────
const MAX_WRITE_BYTES = TERMINAL_WRITE_MAX_BYTES; // 真实 UTF-8 字节上限(下游 PTY/IPC 写入按字节,边界语义统一)

// ── MCP env provider(由 main/index.ts 在 mcp host 启动后注入)──
// 默认空 → 不注入 MCP 信息;启动 host 后调 setMcpEnvProvider 注册真函数。
export interface McpEnvBundle {
  readonly env: Record<string, string>;
  readonly mcpToken: string;
}

let mcpEnvProvider: (windowId: number) => McpEnvBundle = () => ({
  env: {},
  mcpToken: '',
});

export function setMcpEnvProvider(
  fn: (windowId: number) => McpEnvBundle,
): void {
  mcpEnvProvider = fn;
}

// stop-hook 等待者取消器(由 main/index.ts 在 broker 启动后注入)。默认 no-op,
// 这样 broker 未启动 / 未 wire 时窗口关闭清理仍正常工作(审计 #3)。
let stopHookCanceller: (windowId: number) => void = () => {};

export function setStopHookCanceller(
  fn: (windowId: number) => void,
): void {
  stopHookCanceller = fn;
}

// ── schemas(.strict() 拒未知字段) ────────────────────────────

// 可维护性 M24:create 入参 schema/类型抽到 shared/terminal-create(main+preload 单一来源)。
export const createInputSchema = TerminalCreateInputSchema;

// 边界(E219,E129 同款):按真实 UTF-8 字节限,非 .max()(UTF-16 code unit)。CJK/emoji 多字节
// 输入否则 length≤上限但真实字节数倍超,实际写 6-8MB 到 PTY/IPC,与下游字节 cap 边界语义不一致。
const writeChunkSchema = z.string().refine((s) => !utf8BytesExceed(s, MAX_WRITE_BYTES), {
  message: `data 超过上限 ${MAX_WRITE_BYTES} 字节`,
});

export const writeInputSchema = z
  .object({
    id: z.string().min(1).max(SESSION_ID_MAX),
    // 字符串 = 一次写入;块数组 = 一次 IPC 内按序写完的多块(每块单次上限照旧,块数 ≤ TERMINAL_WRITE_MAX_CHUNKS)
    data: z.union([writeChunkSchema, z.array(writeChunkSchema).min(1).max(TERMINAL_WRITE_MAX_CHUNKS)]),
  })
  .strict();

export const resizeInputSchema = z
  .object({
    id: z.string().min(1).max(SESSION_ID_MAX),
    cols: z.number().int().min(1).max(1000),
    rows: z.number().int().min(1).max(500),
  })
  .strict();

// 边界(E33):cwd .max(PATH_MAX);id .max(SESSION_ID_MAX)。updateCwd 把 cwd 写进 session
// metadata 并触发 sessions_changed 广播,超长值会让每次快照广播 + Dock 渲染携带巨大字符串。
export const updateCwdInputSchema = z
  .object({
    id: z.string().min(1).max(SESSION_ID_MAX),
    cwd: z.string().min(1).max(PATH_MAX),
  })
  .strict();

// 重命名(用户)。空串 = 清除。长度同会话名 LABEL_MAX(sessions_changed 广播携带)。
export const titleInputSchema = z
  .object({
    id: z.string().min(1).max(SESSION_ID_MAX),
    title: z.string().max(LABEL_MAX),
  })
  .strict();

// 终端本地文件链接候选(renderer 从输出识别):个数 / 长度封顶,防一次 IPC 触发大量 stat。
export const resolveLinksInputSchema = z
  .object({
    id: z.string().min(1).max(SESSION_ID_MAX),
    paths: z.array(z.string().min(1).max(PATH_MAX)).max(MAX_TERMINAL_LINK_CANDIDATES),
  })
  .strict();

export const idOnlyInputSchema = z
  .object({ id: z.string().min(1).max(SESSION_ID_MAX) })
  .strict();

const noInputSchema = z.object({}).strict();

export type CreateInput = TerminalCreateInput;
export type WriteInput = z.infer<typeof writeInputSchema>;
export type ResizeInput = z.infer<typeof resizeInputSchema>;
export type IdOnlyInput = z.infer<typeof idOnlyInputSchema>;

// ── handlers ─────────────────────────────────────────────────

const ERR_NOT_FOUND = (id: string) =>
  codedError(ERROR_CODES.TERMINAL_NOT_FOUND, `terminal not found: ${id}`);

// race(R4):write 实际失败(PTY 在 has() 后退出 / server-node 拒写)→ 上抛,IPC 返 ok:false。
const ERR_WRITE_FAILED = (id: string) =>
  codedError(ERROR_CODES.TERMINAL_WRITE_FAILED, `terminal write failed: ${id}`);

function assertOwnedSession(
  sessionStore: Pick<typeof terminalSessions, 'get'>,
  id: string,
  win: BrowserWindow,
): void {
  const session = sessionStore.get(id);
  if (!session || session.ownerWindowId !== win.id) {
    throw ERR_NOT_FOUND(id);
  }
}

export function makeCreateHandler(deps?: {
  service?: typeof termService;
  sessionStore?: typeof terminalSessions;
  generateId?: () => string;
  resolveCwd?: (cwdHint?: string) => string | Promise<string>;
}) {
  const service = deps?.service ?? termService;
  const sessionStore = deps?.sessionStore ?? terminalSessions;
  const generateId = deps?.generateId ?? (() => `term-${crypto.randomUUID()}`);
  const resolveCwd = deps?.resolveCwd ?? resolveTerminalCwd;

  return async (
    input: CreateInput,
    win: BrowserWindow,
    // 安全 S3:仅 MCP create_session 路径传 controllerToken(=调用方 ctx.callerSubject),
    // 把会话归属到该调用方;IPC 路径(renderer Cmd+T)不传 → user 终端不盖 controllerToken,
    // 任何 MCP 调用方都无权读控。renderer 不能经 createInputSchema 伪造此字段。
    opts?: { controllerToken?: string },
  ): Promise<{ id: string }> => {
    const shell = input.shell ?? getDefaultShell();
    if (!isAllowedShell(shell)) {
      throw codedError(ERROR_CODES.TERMINAL_FORBIDDEN_SHELL, `shell not in allowlist: ${shell}`);
    }
    // cwd 解析优先级:
    //   1. 显式入参 input.cwd(user 路径 Cmd+T / + 按钮已传 workspaceRoot)
    //   2. 入参 workspaceRoot(renderer 显式提示)
    //   3. main 端 windowId → workspaceRoot 映射(MCP agent 路径 renderer 无法
    //      显式传 cwd 时的回退;source-of-truth 是 renderer workspace.store 通过
    //      window:notify-root IPC 推送)
    const cwdHint =
      input.cwd ?? input.workspaceRoot ?? getWindowWorkspaceRoot(win.id) ?? undefined;
    const cwd = await resolveCwd(cwdHint);
    // race:cwd 异步校验是 await 边界,期间窗口可能已关闭(window-closed cleanup 已跑完)。此后再登记
    // session / 签发 token / spawn 会成为已关窗口名下的孤儿终端 → 以 CANCELLED 收场。
    if (win.isDestroyed()) {
      throw codedError(ERROR_CODES.TERMINAL_CREATE_CANCELLED, 'terminal create cancelled: window closed');
    }
    const id = generateId();
    // MCP env(token / url)注入到所有 PTY:用户在 terminal 跑 claude / codex 时
    // 自动反连本机 MCP host。internalEnv 在后,防用户 env 覆盖内部 token。
    // Windows env 键大小写不敏感:用户传 `continuo_mcp_token` 时普通展开会两键并存,node-pty 按插入顺序写
    // 环境块,子进程可能取到用户值 → 用 mergeSpawnEnv 只留后者(内部)的键。
    const { env: internalEnv, mcpToken } = mcpEnvProvider(win.id);
    const mergedEnv = mergeSpawnEnv(input.env ?? {}, internalEnv) as Record<string, string>;
    // 未命名:title 存英文稳定名(MCP list_sessions 给 agent),另记序号供 renderer 本地化显示。
    let title = input.name;
    let defaultTitleIndex: number | undefined;
    if (title === undefined) {
      defaultTitleIndex = sessionStore.nextDefaultTitleIndex(win.id);
      title = defaultTerminalTitle(defaultTitleIndex);
    }
    // 先登记 session metadata(reservation),再 spawn PTY。PTY 可能在 createTerminal 的
    // await 期间就极速退出(如 `sh -c 'exit 0'` / 启动即失败的 shell),其 onExit →
    // cleanupSessionLocal → setExited(id) 需要 metadata 已存在;否则 setExited 因 id 不在
    // sessions map 而 no-op,exit 终态被丢 → 随后注册的 session 永远停在 exitCode:null 的
    // 假 live 态(stale panel「活着但已死」,write/resize 走 not-found)。先 add 让 setExited
    // 总能命中;create 失败回滚 remove(id)。(复审 loop R19)
    // mcpToken 在本层签发,创建失败也在本层吊销(登记失败如 TOO_MANY_TERMINALS、spawn 失败、退出闸):否则
    // 孤儿 token 留在 windowTokens 直到窗口关闭。成功后 token 随 PTY 退出由 terminal.service 吊销。
    let reserved = false;
    try {
      sessionStore.add({
        id,
        title,
        ...(defaultTitleIndex !== undefined ? { defaultTitleIndex } : {}),
        cwd,
        originHint: input.originHint ?? 'user',
        ownerWindowId: win.id,
        // 跨平台:按真实 shell 路径标注引号族(renderer 拖拽文件据此引用,不再盲猜平台)。
        shellFamily: shellFamilyForPath(shell),
        // tab 标题 `${process}`:登记即 shell 名(VSCode 初始标题 = shell 可执行文件名),首个快照不先闪「终端 N」。
        processName: processDisplayName(shell),
        ...(input.agentLabel !== undefined ? { agentLabel: input.agentLabel } : {}),
        ...(input.workspaceRoot !== undefined ? { workspaceRoot: input.workspaceRoot } : {}),
        ...(opts?.controllerToken !== undefined
          ? { controllerToken: opts.controllerToken }
          : {}),
      });
      reserved = true;
      await service.createTerminal(id, win, shell, input.args ?? [], cwd, mergedEnv, {
        mcpToken,
      });
    } catch (err) {
      // 只回滚本次登记成功的那条:add 自己抛错(数量上限 / 重复 id)时不得删掉已存在的同 id 会话。
      if (reserved) sessionStore.remove(id);
      if (mcpToken) {
        try {
          mcpRevokers().byToken(mcpToken);
        } catch {
          // 回滚尽力而为:吊销失败不遮蔽创建失败的原始错误
        }
      }
      throw err;
    }
    // race(R31):add()(可见 reservation)在 createTerminal 的 await 之前,但 PTY 在 await 期间才
    // 真正建立。这段窗口内用户关 tab → makeRemoveHandler 删了 metadata,但当时 service.has(id)
    // 仍为 false(PTY 没建)→ 不 kill;随后 createTerminal resolve 出真实 PTY,而 metadata 已删 →
    // renderer 看不到也无法经 UI 关闭 = 不可见孤儿终端/进程。createTerminal resolve 后复查
    // reservation:若已不在 store(被 remove 取消;区别于 exit-during-create —— 那条 setExited
    // 保留 metadata 故 get(id) 仍在),立即 kill 刚建的 PTY 并以 CANCELLED 收场,不返回成功。
    if (!sessionStore.get(id)) {
      if (service.has(id)) service.kill(id);
      throw codedError(ERROR_CODES.TERMINAL_CREATE_CANCELLED, `terminal create cancelled: ${id}`);
    }
    return { id };
  };
}

// autorun delay:Win shell prompt 慢,默认更长。
export const AUTORUN_DELAY_MS = process.platform === 'win32' ? 600 : 200;

/**
 * MCP create_session 的 PTY 创建入口:复用 makeCreateHandler(与 renderer 的 terminal:create 同一条创建链),
 * 外加调用方窗口查找(tool 调用时窗口必在,但 host 启动时还没创建 → 调用时才查)、会话归属与 autorun。
 */
export function makeAgentCreateSession(deps?: {
  createHandler?: ReturnType<typeof makeCreateHandler>;
  service?: Pick<typeof termService, 'has' | 'write'>;
  getWindow?: (windowId: number) => BrowserWindow | null;
}) {
  const createHandler = deps?.createHandler ?? makeCreateHandler();
  const service = deps?.service ?? termService;
  const getWindow = deps?.getWindow ?? ((windowId: number) => BrowserWindow.fromId(windowId));

  return async (input: CreateSessionPtyInput, ctx: McpCallCtx): Promise<{ id: string }> => {
    const win = getWindow(ctx.ownerWindowId);
    if (!win || win.isDestroyed()) {
      throw codedError(ERROR_CODES.TERMINAL_NO_WINDOW, 'no window for terminal create');
    }
    // 安全 S3:把新会话归属到发起 create 的 MCP 调用方(ctx.callerSubject)。后续
    // read/send/kill 仅该调用方(同一 token[+ session id] / 同一 stdio 连接)可操作该会话。
    const r = await createHandler(
      input,
      win,
      typeof ctx.callerSubject === 'string' ? { controllerToken: ctx.callerSubject } : undefined,
    );
    // P3 autorun:spawn 后 delay 200ms(Win 600)等 shell prompt 出现,然后键入命令。
    // 不严格保证 prompt 已就绪 — 平台差异大,简单 timer 是最务实的近似。
    // race(R111 同族):createHandler 是异步边界,期间调用方已断开 → 不再键入 autorun 命令。
    if (input.autorun && !ctx.signal?.aborted) {
      const cmd = input.autorun;
      setTimeout(() => {
        // 延迟期间被撤销 / 调用方断开:会话已由 create_session 回收,不再键入。
        if (!ctx.signal?.aborted && service.has(r.id)) {
          // autorun 是尽力而为(prompt 就绪近似),写入结果无 UI 反馈通道 → fire-and-forget。
          // write 返 Promise(R4),内部已 catch 不 reject,void 显式忽略避免 floating-promise。
          void service.write(r.id, `${cmd}\n`);
        }
      }, AUTORUN_DELAY_MS);
    }
    return r;
  };
}

// 性能:单次异步 stat(不存在即 reject)取代同步 existsSync + statSync —— 网络盘 / 休眠外置盘 / 失联挂载点
// 上同步 fs 调用会卡住 Electron main(所有窗口与 IPC)。并经目录判定全局闸 statDirGated(lib/dir-stat-gate):连按
// Cmd+T / agent 连续 create_session 指向失联卷时,不可取消的 stat 不会占满 libuv 线程池拖住保存 / listDir / 持久化。
// 语义不变:缺省 / 不存在 / 非目录均 TERMINAL_CWD_UNRESOLVED。
export async function resolveTerminalCwd(cwdHint?: string): Promise<string> {
  if (!cwdHint) {
    throw codedError(ERROR_CODES.TERMINAL_CWD_UNRESOLVED, 'terminal cwd unresolved (no hint)');
  }
  // 相对路径(含 Windows 的 `\foo` / `C:foo`)会按 Electron 主进程自己的当前盘 / 工作目录解析(打包版是 /):不接受(MCP 层已按工作区根解析成绝对路径)
  if (!isFullyQualifiedPath(cwdHint)) {
    throw codedError(ERROR_CODES.TERMINAL_CWD_UNRESOLVED, 'terminal cwd must be absolute');
  }
  try {
    if ((await statDirGated(cwdHint)).isDirectory()) {
      return cwdHint;
    }
  } catch {
    // fall through to throw below
  }
  throw codedError(ERROR_CODES.TERMINAL_CWD_UNRESOLVED, `terminal cwd invalid: ${cwdHint}`);
}

/**
 * 安全:发往 renderer 的会话快照剥掉 main 内部字段 controllerToken(HTTP 传输下为终端 bearer
 * token,带 Mcp-Session-Id 时为 token + session id;renderer / 共享 realm 插件拿到即可冒充该 agent 调 MCP host)。list_sessions 与
 * sessions_changed 都经此投影。见 src/__tests__/terminal-controller-token-redaction。
 */
export function toRendererSessions(
  sessions: readonly terminalSessions.MainTerminalSession[],
): readonly TerminalSessionSnapshot[] {
  if (!sessions.some((s) => s.controllerToken !== undefined)) return sessions;
  return sessions.map((s) => {
    if (s.controllerToken === undefined) return s;
    const { controllerToken: _controllerToken, ...rest } = s;
    return rest;
  });
}

export function makeListSessionsHandler(deps?: {
  sessionStore?: typeof terminalSessions;
}) {
  const sessionStore = deps?.sessionStore ?? terminalSessions;
  return (input: { ownerWindowId: number }): {
    sessions: readonly TerminalSessionSnapshot[];
  } => ({
    sessions: toRendererSessions(
      sessionStore.getAll({ ownerWindowId: input.ownerWindowId }),
    ),
  });
}

export function makeWindowClosedCleanup(deps?: {
  service?: typeof termService;
  sessionStore?: typeof terminalSessions;
  cancelStopHookWaiters?: (windowId: number) => void;
}) {
  const service = deps?.service ?? termService;
  const sessionStore = deps?.sessionStore ?? terminalSessions;
  // 默认走模块级注入的 canceller(late-bind,容忍 broker 在窗口创建后才 wire)。
  const cancelStopHookWaiters =
    deps?.cancelStopHookWaiters ?? ((wid: number) => stopHookCanceller(wid));
  return (ownerWindowId: number): void => {
    const ids = sessionStore.removeByOwner(ownerWindowId);
    mcpRevokers().byWindow(ownerWindowId);
    // 提前结束该窗口仍在 block 的 await_stop_hook,避免挂到 timeout 才自愈(审计 #3)。
    cancelStopHookWaiters(ownerWindowId);
    for (const id of ids) {
      if (service.has(id)) service.kill(id);
    }
  };
}

export function makeRemoveHandler(deps?: {
  service?: typeof termService;
  sessionStore?: typeof terminalSessions;
}) {
  const service = deps?.service ?? termService;
  const sessionStore = deps?.sessionStore ?? terminalSessions;
  return (input: IdOnlyInput, win: BrowserWindow): void => {
    assertOwnedSession(sessionStore, input.id, win);
    // 立即删 metadata(用户点 X 立刻消失);PTY 在后台异步 SIGINT + 3s grace。
    discardTerminalSession({ sessionStore, service }, input.id, { force: false });
  };
}

/** 关闭终端前确认:正在运行的子程序名(前台程序或 shell 的子进程;无 → null),只查本窗口的会话。 */
export function makeRunningProcessHandler(deps?: {
  service?: Pick<typeof termService, 'runningChildProcess'>;
}) {
  const service = deps?.service ?? termService;
  return async (input: IdOnlyInput, win: BrowserWindow): Promise<{ process: string | null }> => {
    assertOwnedSession(terminalSessions, input.id, win);
    return { process: await service.runningChildProcess(input.id) };
  };
}

/** 清除终端:清空本窗口会话的回放缓冲(见 termService.clearBuffer)。BDD: src/__tests__/terminal-clear-buffer/ */
export function makeClearBufferHandler(deps?: { service?: Pick<typeof termService, 'clearBuffer'> }) {
  const service = deps?.service ?? termService;
  return (input: IdOnlyInput, win: BrowserWindow): void => {
    assertOwnedSession(terminalSessions, input.id, win);
    service.clearBuffer(input.id);
  };
}

/**
 * 终端当前目录(拆分终端继承,VSCode splitCwd: inherited):shell 用 OSC 7 上报过 → 会话 cwd;否则 shell 进程的真实当前目录
 *(macOS 默认 zsh 不上报 OSC 7,`cd` 后会话 cwd 仍是初始目录);取不到 → 会话 cwd(初始目录,同 VSCode 回退 initialCwd)。
 * 只查本窗口的会话;结果只作新终端的 cwd 用(main 新建时照常校验)。BDD: src/__tests__/terminal-split/
 */
const isExistingDir = (p: string): Promise<boolean> =>
  statDirGated(p).then(
    (st) => st.isDirectory(),
    () => false,
  );

export function makeCwdHandler(deps?: {
  sessionStore?: Pick<typeof terminalSessions, 'get'>;
  service?: Pick<typeof termService, 'shellProcessCwd'>;
}) {
  const sessionStore = deps?.sessionStore ?? terminalSessions;
  const service = deps?.service ?? termService;
  return async (input: IdOnlyInput, win: BrowserWindow): Promise<{ cwd: string | null }> => {
    assertOwnedSession(sessionStore, input.id, win);
    let processCwd = await service.shellProcessCwd(input.id);
    // 查询期间会话被关 / 窗口换了 → 按不存在处理
    assertOwnedSession(sessionStore, input.id, win);
    const sessionCwd = sessionStore.get(input.id)?.cwd;
    // 上报值不是现存目录(终端输出里一条指向别处的 OSC 7、上报后目录被删、同主机名的远端 shell):它一直留在会话上,
    // 此后每次拆分都以「目录不存在」失败,而默认 zsh 不再上报、不会自愈 → 回退到 shell 进程的真实目录(边界审计第 156 轮)
    if (processCwd === null && sessionCwd && !(await isExistingDir(sessionCwd))) {
      processCwd = await service.shellProcessCwd(input.id, undefined, true);
      assertOwnedSession(sessionStore, input.id, win);
    }
    return { cwd: processCwd ?? (sessionCwd ? sessionCwd : null) };
  };
}

/** OSC 7 上报的当前目录(只认本窗口的会话):写进会话 cwd,并记下该 shell 会上报目录(此后 terminal.cwd 以上报值为准)。 */
export function makeUpdateCwdHandler() {
  return (input: z.infer<typeof updateCwdInputSchema>, win: BrowserWindow): void => {
    assertOwnedSession(terminalSessions, input.id, win);
    terminalSessions.updateCwd(input.id, input.cwd);
    termService.noteCwdReported(input.id);
  };
}

/** 用户重命名:非空 → 固定标题;空(或全空白)→ 清除,回到自动标题(VSCode 重命名为空同)。 */
export function makeRenameHandler(deps?: { sessionStore?: typeof terminalSessions }) {
  const sessionStore = deps?.sessionStore ?? terminalSessions;
  return (input: z.infer<typeof titleInputSchema>, win: BrowserWindow): void => {
    assertOwnedSession(sessionStore, input.id, win);
    sessionStore.setTitleField(input.id, 'userTitle', input.title.trim() || undefined);
  };
}

/**
 * 终端本地文件链接:候选路径按该终端当前 cwd(OSC 7 跟踪,缺省为 spawn cwd)、再按本窗口工作区根解析,只回存在的普通文件
 *(见 terminal-link-resolver)。
 */
export function makeResolveLinksHandler(deps?: {
  sessionStore?: Pick<typeof terminalSessions, 'get'>;
  workspaceRootOf?: (windowId: number) => string | null;
  home?: () => string;
}) {
  const sessionStore = deps?.sessionStore ?? terminalSessions;
  const workspaceRootOf = deps?.workspaceRootOf ?? getWindowWorkspaceRoot;
  const home = deps?.home ?? os.homedir;
  return (input: z.infer<typeof resolveLinksInputSchema>, win: BrowserWindow): Promise<(string | null)[]> => {
    assertOwnedSession(sessionStore, input.id, win);
    const session = sessionStore.get(input.id)!;
    const root = workspaceRootOf(win.id);
    const bases = root !== null && root !== session.cwd ? [session.cwd, root] : [session.cwd];
    return resolveTerminalLinkPaths(input.paths, bases, home());
  };
}

export function makeWriteHandler(deps?: { service?: typeof termService }) {
  const service = deps?.service ?? termService;
  return async (input: WriteInput, win: BrowserWindow): Promise<void> => {
    assertOwnedSession(terminalSessions, input.id, win);
    if (!service.has(input.id)) throw ERR_NOT_FOUND(input.id);
    // 块数组:同步依次发起每块写入(service.write 在首个 await 前已把数据交给 node-pty 写队列)再一起等结果 —— 整段在本次
    // IPC 调用内按序入队,之后到达的其它 terminal:write(用户按键)只能排在整段之后(VSCode sendText 整段一次写入)。
    // race(R4):await 真实写入结果;失败(check 后 PTY 退出 / 写拒绝)→ 抛 TERMINAL_WRITE_FAILED,
    // IPC 返 ok:false,让 renderer(A144)真正感知写入失败而非收到假成功。
    const chunks = typeof input.data === 'string' ? [input.data] : input.data;
    const results = await Promise.all(chunks.map((chunk) => service.write(input.id, chunk)));
    if (results.includes(false)) throw ERR_WRITE_FAILED(input.id);
  };
}

export function makeResizeHandler(deps?: { service?: typeof termService }) {
  const service = deps?.service ?? termService;
  return async (input: ResizeInput, win: BrowserWindow): Promise<void> => {
    assertOwnedSession(terminalSessions, input.id, win);
    // race(R96):await 真实 resize 结果并在失败时上抛 → IPC 返回 ok:false,让 renderer 感知
    // PTY resize 未成功、回滚 lastSize 以便同尺寸重试(否则 DOM/PTY 尺寸长期不一致)。无实例时 resize 本就返回 false。
    const ok = await service.resize(input.id, input.cols, input.rows);
    if (!ok) throw ERR_NOT_FOUND(input.id);
  };
}

/**
 * 性能:窗口 id → 上次发给它的 owner 过滤快照(terminalSessions 内部的 MainTerminalSession 数组)。
 * 任一会话变化都会触发本广播,而 invalidateSnapshotCache 会清掉所有窗口的过滤缓存;此前无关窗口
 * (自己的会话没变)也每次 toRendererSessions + 序列化 + send,renderer 再重跑过滤 / reconcile。
 * 前提:terminalSessions 的会话对象不可变(add 新建 / updateCwd、setExited 展开替换 / remove 删除),
 * 所以「长度相同且每个元素引用相同」⇔ 内容未变 → 跳过该窗口。
 * 没有记录(新窗口)一定发送。记录在 payload 计算时写入:send 只会因窗口已销毁而抛(R68),
 * 随后的 closed 会清掉记录。
 */
const lastSentSessionsByWindow = new Map<number, readonly terminalSessions.MainTerminalSession[]>();

function sameSessionRefs(
  a: readonly terminalSessions.MainTerminalSession[],
  b: readonly terminalSessions.MainTerminalSession[],
): boolean {
  return arraysEqual(a, b);
}

/**
 * 清除窗口的已发送记录:窗口 closed(防 Map 泄漏),以及 renderer 拉取 list_sessions 时(初始化 /
 * reload 后 renderer 状态已重置,下一次变化须无条件推送,保证「首个权威快照」仍能到达)。
 */
export function forgetSessionsBroadcastWindow(windowId: number): void {
  lastSentSessionsByWindow.delete(windowId);
}

/**
 * sessions_changed 广播:严格 per-owner 路由,把按 ownerWindowId 过滤后的 session 快照
 * 推给每个未销毁窗口。terminalSessions 的 subscriber。
 *
 * race(R68,R63-R67 同族):isDestroyed() 检查后、send 前窗口可能销毁,send 抛
 * "Object has been destroyed"。裸抛会中断窗口循环 → 坏窗口之后的其它窗口漏收终端会话快照,
 * Dock/Terminal 面板停在旧 session 列表直到下一次 session 变化。每个窗口的 send 独立 try/catch,
 * 失败只跳过/记录并继续给其它窗口发送。导出供 R68 回归测试。
 */
export function broadcastSessionsChanged(): void {
  broadcastToWindows(
    TERMINAL_CHANNELS.SESSIONS_CHANGED,
    (w) => {
      const owned = terminalSessions.getAll({ ownerWindowId: w.id });
      const last = lastSentSessionsByWindow.get(w.id);
      if (last !== undefined && sameSessionRefs(last, owned)) return SKIP_BROADCAST;
      lastSentSessionsByWindow.set(w.id, owned);
      return toRendererSessions(owned);
    },
    '[terminal] SESSIONS_CHANGED',
  );
}

// ── 注册 ─────────────────────────────────────────────────────

export function registerTerminalIpc(): void {
  const createHandler = makeCreateHandler();
  const listSessionsHandler = makeListSessionsHandler();
  const writeHandler = makeWriteHandler();
  const resizeHandler = makeResizeHandler();
  const removeHandler = makeRemoveHandler();
  const runningProcessHandler = makeRunningProcessHandler();
  const windowClosedCleanup = makeWindowClosedCleanup();

  // 所有 terminal IPC 走同一外壳(safeHandleWithWindow:trust → bounded → zod → try/catch + 从 sender
  // 反查 BrowserWindow;ownerWindowId 由 main 推断,renderer 不自报)。
  const ownerScopedHandle = <I>(
    channel: string,
    schema: z.ZodType<I>,
    handler: (input: I, win: BrowserWindow) => unknown | Promise<unknown>,
  ): void =>
    safeHandleWithWindow(channel, schema, handler, ERROR_CODES.TERMINAL_NO_WINDOW);

  ownerScopedHandle(TERMINAL_CHANNELS.CREATE, createInputSchema, createHandler);
  // list_sessions:Issue #28 Phase 1。从 sender 推断 ownerWindowId。
  ownerScopedHandle(TERMINAL_CHANNELS.LIST_SESSIONS, noInputSchema, (_input, win) => {
    forgetSessionsBroadcastWindow(win.id);
    return listSessionsHandler({ ownerWindowId: win.id });
  });
  ownerScopedHandle(TERMINAL_CHANNELS.WRITE, writeInputSchema, writeHandler);
  ownerScopedHandle(TERMINAL_CHANNELS.RESIZE, resizeInputSchema, resizeHandler);
  ownerScopedHandle(TERMINAL_CHANNELS.REMOVE, idOnlyInputSchema, removeHandler);
  ownerScopedHandle(TERMINAL_CHANNELS.RUNNING_PROCESS, idOnlyInputSchema, runningProcessHandler);
  ownerScopedHandle(TERMINAL_CHANNELS.CWD, idOnlyInputSchema, makeCwdHandler());
  ownerScopedHandle(TERMINAL_CHANNELS.RENAME, titleInputSchema, makeRenameHandler());
  ownerScopedHandle(TERMINAL_CHANNELS.RESOLVE_LINKS, resolveLinksInputSchema, makeResolveLinksHandler());
  ownerScopedHandle(
    TERMINAL_CHANNELS.READ_HISTORY,
    idOnlyInputSchema,
    (input, win) => {
      assertOwnedSession(terminalSessions, input.id, win);
      return termService.getBufferSnapshot(input.id);
    },
  );

  ownerScopedHandle(TERMINAL_CHANNELS.CLEAR_BUFFER, idOnlyInputSchema, makeClearBufferHandler());

  ownerScopedHandle(SESSION_UPDATE_CWD_CHANNEL, updateCwdInputSchema, makeUpdateCwdHandler());

  // sessions_changed:严格 per-owner 路由 — 不论 user / agent,可见域只由
  // ownerWindowId 决定,与 listSessionsHandler 一致。
  // (topic-05 曾给 agent session 开宽口径"广播到所有 window"以绕过
  // fallback 选错窗的问题,已回退 — 那是把 fallback bug 转嫁成 sessions 跨
  // window 漏出。正确路径:让 ctx.ownerWindowId 拿对窗,而非放宽广播。)
  terminalSessions.subscribe(broadcastSessionsChanged);

  // window 关闭:Issue #28 Phase 1。摘 metadata + kill 该 owner 的所有 PTY。
  // 用 'browser-window-created' 监听新建窗口,再为每个窗口挂 'closed'。
  // 这样主窗 / 新窗 / 测试动态创建的窗都覆盖。
  // 现有已开窗也需要挂 — registerTerminalIpc 调用时遍历一次。
  const attachClosed = (w: BrowserWindow): void => {
    w.once('closed', () => {
      windowClosedCleanup(w.id);
      forgetSessionsBroadcastWindow(w.id);
    });
  };
  for (const w of BrowserWindow.getAllWindows()) attachClosed(w);
  app.on('browser-window-created', (_event, w) => attachClosed(w));
}
