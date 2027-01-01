// Agent Terminal MCP — tool 实装:list_sessions / create_session / send_input / send_text /
// press_key / read_output / kill。工厂注入 deps 便于单测;路由分发在 mcp-host.service 的 dispatchRpc。
//
// BDD: src/__tests__/agent-terminal-mcp-*/

import {
  MCP_TOOL_LIST_SESSIONS,
  MCP_TOOL_CREATE_SESSION,
  MCP_TOOL_SEND_INPUT,
  MCP_TOOL_SEND_TEXT,
  MCP_TOOL_PRESS_KEY,
  MCP_TOOL_READ_OUTPUT,
  MCP_TOOL_KILL,
  listSessionsInputSchema,
  createSessionInputSchema,
  sendInputInputSchema,
  sendTextInputSchema,
  pressKeyInputSchema,
  readOutputInputSchema,
  killInputSchema,
  KEY_BYTES,
  type ListSessionsInput,
  type ListSessionsOutput,
  type ListSessionItem,
  type CreateSessionOutput,
  type SendInputInput,
  type SendInputOutput,
  type SendTextInput,
  type SendTextOutput,
  type PressKeyInput,
  type PressKeyOutput,
  type ReadOutputInput,
  type ReadOutputOutput,
  type KillInput,
  type KillOutput,
} from '../../shared/mcp-terminal-schemas';
import { ERROR_CODES } from '../../shared/error-codes';
import { truncateSessionIdForEcho } from '../lib/session-id-echo';
import { utf8BytesExceed } from '../../shared/utf8-byte-length';
import type { OriginHint } from '../../shared/origin-hint';
import { PATH_MAX, LABEL_MAX } from '../../shared/terminal-create';
import { AttachTargetSchema } from '../../shared/terminal-attach';
import type { McpCallCtx, McpToolDef } from './mcp-host.service';
import { authRequestDisplay, type EnsureAuthorized } from './mcp-tool-gates';
import { trackAgentTerminalCreate } from './agent-terminal-inflight';
import { z } from 'zod';
import { isFullyQualifiedPath, resolveCwdAgainstRoot } from '../lib/terminal-cwd-path';
import { SESSION_ID_MAX } from '../../shared/session-id-limits';
import { sessionIdSchema } from '../../shared/session-id-schema';
import { codedError } from '../../shared/error-message';
import { TERMINAL_WRITE_MAX_BYTES } from '../../shared/terminal-session-limits';

// 边界(E202,无消费的解析放大面):Continuo 的 create_session 工具只消费
// cwd/name/agentLabel/autorun/install_stop_hook(见下方 ptyInput 构造;target 只校验后忽略,
// include_raw 是 await_stop_hook 自己的入参、这里不读 —— 二者 zod 仍接受,但不在 jsonSchema 里宣告),
// **不消费** shell/args/cols/rows/env —— 那些是 server-node(协议包另一消费者)才用的 PTY spawn 字段。
// 协议 createSessionInputSchema(node_modules,与 server-node 共享契约,不可改)含 args: z.array /
// env: z.record **无数量/长度上限**:外部 MCP client 可在 1MB body 塞海量 args/env,让 zod 在工具
// 执行前(mcp-host safeParse)全量深校验这些数组/record,而本工具随即丢弃 = 纯放大面。
// 故 Continuo 侧 omit 未消费字段:strict 下它们成 unrecognized key 被**浅拒**(不深校验内容),
// advertised jsonSchema(additionalProperties:false)只列消费字段。
// 边界(E32):autorun 64KB backstop(远超任何真实命令)。run() 用 utf8BytesExceed 精确按字节兜底,
// 此处 zod .max 是 code-unit 粗上限(advertised/parse 早拒超长),两者上限同值 MCP_AUTORUN_MAX 防漂移。
const MCP_AUTORUN_MAX = 65536;
// 边界(E205,E203/E204 同族,create_session 三层对齐):此前 createSessionBoundedSchema 只 omit 未消费
// 字段,cwd/name/agentLabel/autorun 的长度上限只在 run()(E32 手动 .length/byte 检查)兜底,zod schema 与
// advertised jsonSchema 都没声明 → MCP client/LLM 看到的入约允许超长字符串,调用时才在 run() 失败(公开
// schema↔zod↔运行时三层漂移)。.extend 给这些字段补 .max(与 run() 上限同值;autorun 的精确 byte 检查仍
// 由 run() 兜底),advertised jsonSchema 同步补 maxLength(见下方 jsonSchema)。保留 .optional()。
const emptyToUndefined = (v: string): string | undefined => (v === '' ? undefined : v);

const createSessionBoundedSchema = createSessionInputSchema
  .omit({
    shell: true,
    args: true,
    cols: true,
    rows: true,
    env: true,
  })
  .extend({
    // 空串 = 未给(LLM 客户端常把可选字符串填成 ""):归一为 undefined → 按文档回退窗口工作区根。此前 '' 原样透传,
    // `cwd ?? workspaceRoot ?? …` 不回退(非 nullish)→ TERMINAL_CWD_UNRESOLVED;install_stop_hook 同样 no-cwd。
    // transform 在 optional 之内:输出类型仍是可选键(调用方 / 测试构造入参不必显式给 cwd)。
    cwd: z
      .string()
      .max(PATH_MAX)
      .transform(emptyToUndefined)
      .optional(),
    // name / agentLabel 同理:空串 = 未给 → 回退默认标题「Terminal N」/ 'agent'(否则标题只剩 " (agent)")。
    name: z.string().max(LABEL_MAX).transform(emptyToUndefined).optional(),
    agentLabel: z.string().max(LABEL_MAX).transform(emptyToUndefined).optional(),
    autorun: z.string().max(MCP_AUTORUN_MAX).optional(),
  });
type CreateSessionBoundedInput = z.infer<typeof createSessionBoundedSchema>;

// 边界(E203):协议各 tool schema 的 session_id 仅 z.string().min(1) **无长度上限**(JSON schema 也只
// minLength:1)。外部 MCP client 可传 1MB session_id,校验通过后进 deps.has/getSessionOwner/write/read/kill
// 的 Map/lookup,虽错误回显已截断(E148/E151),运行期仍反复处理超长 key。Continuo 侧 .extend 把 session_id
// 收窄到 .max(SESSION_ID_MAX)(同 string 类型,z.infer 不变 → 无需改工厂类型)。不改协议包(server-node 共用)。
// session_id 的 zod 用 shared/session-id-schema(与 hook-bridge / debug 同一常量)。
// 边界(E220,E219 兄弟,字节 vs code-unit 族):send_input/send_text 的 data/text 协议用
// z.string().max(SEND_INPUT_MAX_CHARS) 是 UTF-16 code unit;下游写 PTY 按真实字节。CJK/emoji 多字节
// 输入 length≤上限时真实字节数倍超 → 与 terminal:write(E219)字节语义统一。Continuo 侧 extend 改字节 refine。
const SEND_DATA_MAX_BYTES = TERMINAL_WRITE_MAX_BYTES;
const sendDataBounded = z
  .string()
  .refine((s) => !utf8BytesExceed(s, SEND_DATA_MAX_BYTES), {
    message: `超过上限 ${SEND_DATA_MAX_BYTES} 字节`,
  });
const sendInputBoundedSchema = sendInputInputSchema.extend({
  session_id: sessionIdSchema,
  data: sendDataBounded,
});
const sendTextBoundedSchema = sendTextInputSchema.extend({
  session_id: sessionIdSchema,
  text: sendDataBounded,
});
const pressKeyBoundedSchema = pressKeyInputSchema.extend({
  session_id: sessionIdSchema,
});
const PRESS_KEY_ENUM: ReadonlyArray<keyof typeof KEY_BYTES> = [
  'enter',
  'tab',
  'escape',
  'backspace',
  'ctrl_c',
  'ctrl_d',
  'ctrl_z',
  'up',
  'down',
  'right',
  'left',
];
const readOutputBoundedSchema = readOutputInputSchema.extend({
  session_id: sessionIdSchema,
});
const killBoundedSchema = killInputSchema.extend({
  session_id: sessionIdSchema,
});

// ── 输入侧的 store 形态(handler 期望的字段) ────────────────────

/**
 * Phase 1 的 store session 形态。`terminal.store.ts` 后续扩展时按此对齐。
 * 本接口在 schemas / store / handler 三处复用,handler 只读不改。
 */
export interface TerminalSessionLike {
  readonly id: string;
  readonly title: string;
  readonly cwd: string;
  readonly originHint: OriginHint;
  readonly agentLabel?: string;
  readonly createdAt: number;
  readonly exitCode: number | null;
}

export interface ListSessionsToolDeps {
  readonly getSessions: (ctx: McpCallCtx) => readonly TerminalSessionLike[];
}

/**
 * tool 形态;与 mcp-host 注册接口同构。本地 alias 是为了让 P1 单测的
 * `tool.name` / `tool.run` 不直接依赖 mcp-host 的 generic 默认值。
 */
export type McpTool<I, O> = McpToolDef<I, O>;
const EMPTY_LIST_SESSION_ITEMS: ListSessionItem[] = [];

// ── 字段映射:camelCase store → snake_case 对外 ────────────────

function toItem(s: TerminalSessionLike): ListSessionItem {
  // 用条件赋值代替 `agent_label: s.agentLabel`,确保 user session 输出不含
  // `agent_label` 键(spec 要求字段不出现,而非 undefined)。
  const item: ListSessionItem = {
    session_id: s.id,
    title: s.title,
    cwd: s.cwd,
    origin: s.originHint,
    created_at: s.createdAt,
    exit_code: s.exitCode,
  };
  if (s.agentLabel !== undefined) {
    (item as { agent_label?: string }).agent_label = s.agentLabel;
  }
  return item;
}

// ── 工厂 ───────────────────────────────────────────────────────

export function makeListSessionsTool(
  deps: ListSessionsToolDeps,
): McpTool<ListSessionsInput, ListSessionsOutput> {
  return {
    name: MCP_TOOL_LIST_SESSIONS,
    description:
      'List all current terminal sessions in Continuo (both user-opened and agent-created). ' +
      'Session scope: current window only — sessions in other windows are hidden (filtered out, not enumerable). ' +
      'Per-session tools (read_output / kill / send_input / send_text / press_key) return TERMINAL_SESSION_NOT_FOUND when an id from another window is used.',
    jsonSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    inputSchema: listSessionsInputSchema,
    run: (_input: ListSessionsInput, ctx: McpCallCtx) => {
      const rawSessions = deps.getSessions(ctx);
      if (rawSessions.length === 0) {
        return { sessions: EMPTY_LIST_SESSION_ITEMS };
      }
      const sessions = new Array<ListSessionItem>(rawSessions.length);
      for (let i = 0; i < rawSessions.length; i++) {
        sessions[i] = toItem(rawSessions[i]!);
      }
      return { sessions };
    },
  };
}

// ── create_session(P2)─────────────────────────────────────────

export interface CreateSessionPtyInput {
  readonly cwd?: string;
  readonly name?: string;
  readonly originHint: 'agent';
  readonly agentLabel: string;
  /** spawn 后 delay 200ms(Windows 600)键入此命令 + \n. */
  readonly autorun?: string;
}

export interface CreateSessionToolDeps {
  /**
   * 交 main agent-auth.service 判定:已授权域直接放行,未授权才转 renderer 弹窗。
   * 返回值:
   *  - 'once' / 'session' → 通过
   *  - 'denied' → 拒绝
   */
  readonly ensureAuthorized: EnsureAuthorized;
  /**
   * 实际 spawn PTY + 入 sessions service。由 main 启动入口注入,把
   * `electron/main/ipc/terminal.ipc.ts` 的 createHandler 包一层(以脱离 BrowserWindow 上下文)。
   */
  readonly createSession: (
    input: CreateSessionPtyInput,
    ctx: McpCallCtx,
  ) => Promise<{ id: string }>;
  /** 安全(F3):ownerWindowId 用于把安装位置限定在调用方窗口的 workspace 根之内。 */
  readonly installStopHook?: (
    cwd: string | undefined,
    agentLabel: string,
    ownerWindowId: number,
  ) => Promise<{ installed: boolean; reason?: string }>;
  /** 回收刚建好的会话(kill PTY + 删 metadata);创建期间调用方断开时调用。 */
  readonly discardSession?: (sessionId: string) => void;
  /** 调用方窗口的工作区根:相对 cwd 按它解析(VSCode terminalEnvironment.getCwd)。 */
  readonly getWorkspaceRoot?: (windowId: number) => string | null;
}

export function makeCreateSessionTool(
  deps: CreateSessionToolDeps,
): McpTool<CreateSessionBoundedInput, CreateSessionOutput> {
  return {
    name: MCP_TOOL_CREATE_SESSION,
    description:
      "Create a new visible terminal tab in Continuo and spawn the user's default shell. Optionally autorun a command after spawn (200ms delay; 600ms on Windows). First call triggers a user authorization prompt. " +
      'Session scope: current window only — sessions from other windows return TERMINAL_SESSION_NOT_FOUND.',
    jsonSchema: {
      type: 'object',
      properties: {
        // 边界(E205):advertised maxLength 同步 zod .max / run() 上限(三层一致,防漂移)。
        cwd: {
          type: 'string',
          maxLength: PATH_MAX,
          description:
            "Working directory for the spawned shell; a relative path is resolved against the current window's workspace root (default: the workspace root; fails with TERMINAL_CWD_UNRESOLVED if the window has none or the directory does not exist).",
        },
        name: {
          type: 'string',
          maxLength: LABEL_MAX,
          description: 'Tab title (default: "Terminal N").',
        },
        agentLabel: {
          type: 'string',
          maxLength: LABEL_MAX,
          description:
            'Short label for the agent, returned as agent_label by list_sessions. It also selects the Stop-hook runner for install_stop_hook / await_stop_hook: only "claude", "claude-code", "cc" (Claude Code) or "codex" are recognized; other values get no Stop-hook support.',
        },
        autorun: {
          type: 'string',
          maxLength: MCP_AUTORUN_MAX,
          description: 'Command auto-typed into the shell after spawn (with trailing newline).',
        },
        install_stop_hook: {
          type: 'boolean',
          description:
            'When true, install Continuo-managed Stop hook into the CLI settings before spawning. Returns stop_hook_installed in output.',
        },
      },
      additionalProperties: false,
    },
    inputSchema: createSessionBoundedSchema,
    run: async (input: CreateSessionBoundedInput, ctx: McpCallCtx) => {
      // 边界(E32):入参尺寸 fail-closed,先于授权弹窗(畸形请求不该弹窗烦用户),也先于
      // 任何副作用。cwd/name/agentLabel 复用 E11 上限;autorun 用 64KB backstop;target 走
      // AttachTargetSchema(E23,panelId≤256 / windowId 安全整数)。超限 → BAD_INPUT。
      if (
        (input.cwd !== undefined && input.cwd.length > PATH_MAX) ||
        (input.name !== undefined && input.name.length > LABEL_MAX) ||
        (input.agentLabel !== undefined && input.agentLabel.length > LABEL_MAX) ||
        // 边界(E133,E125 同族):autorun 是 64KB **字节** backstop,按真实 UTF-8 字节(非
        // .length=UTF-16 code unit),否则 CJK/emoji autorun 真实字节可数倍超 64KB 仍注入 PTY。
        (input.autorun !== undefined &&
          utf8BytesExceed(input.autorun, MCP_AUTORUN_MAX))
      ) {
        throw codedError(ERROR_CODES.BAD_INPUT, 'create_session input field exceeds size limit');
      }
      if (
        input.target !== undefined &&
        !AttachTargetSchema.safeParse(input.target).success
      ) {
        throw codedError(ERROR_CODES.BAD_INPUT, 'invalid create_session target');
      }

      // 撤销授权 / 终端 token 吊销只回收已登记会话 → 在途创建按调用方登记,吊销时取消(见
      // agent-terminal-inflight)。取消信号并入 ctx.signal:下方各复查点与 createSession 内的
      // autorun 判断一并覆盖「调用方断开」与「被吊销」。
      const tracked = trackAgentTerminalCreate(ctx.callerSubject);
      const signal = ctx.signal ? AbortSignal.any([ctx.signal, tracked.signal]) : tracked.signal;
      try {
        return await runCreate(input, { ...ctx, signal });
      } finally {
        tracked.done();
      }
    },
  };

  async function runCreate(
    rawInput: CreateSessionBoundedInput,
    ctx: McpCallCtx & { readonly signal: AbortSignal },
  ): Promise<CreateSessionOutput> {
    // 相对 cwd(agent 常传 "." / "src")按调用方窗口的工作区根解析(VSCode terminalEnvironment.getCwd);此前原样透传 →
    // 按 Electron 主进程自己的工作目录解析(打包版是 /),授权弹窗只显示 "."。窗口没有工作区根 → 无从解析。
    // Windows 的 `\foo`(根相对)落到工作区根所在盘,`C:foo`(盘相对)无法确定 → 同样报错。
    let input = rawInput;
    if (input.cwd !== undefined && !isFullyQualifiedPath(input.cwd)) {
      const root = deps.getWorkspaceRoot?.(ctx.ownerWindowId) ?? null;
      const resolved = root === null ? null : resolveCwdAgainstRoot(input.cwd, root);
      if (resolved === null) {
        throw codedError(ERROR_CODES.TERMINAL_CWD_UNRESOLVED, 'relative cwd needs a workspace root');
      }
      input = { ...input, cwd: resolved };
    }
    // 安全(F2):外部客户端(stdio 未发 hello)带 external 标记,不借窗口级授权。
    // 弹窗显示 autorun 命令 / cwd / agentLabel 与发起终端(只作显示,不参与授权判定)。
    const decision = await deps.ensureAuthorized(
      ctx.ownerWindowId,
      MCP_TOOL_CREATE_SESSION,
      ctx.external === true,
      authRequestDisplay(ctx, { command: input.autorun, cwd: input.cwd, agentLabel: input.agentLabel }),
    );
    if (decision === 'denied') {
      throw codedError(ERROR_CODES.AGENT_NOT_AUTHORIZED, 'agent terminal not authorized by user');
    }
    // race(R111):用户在授权弹窗上停留期间调用方(stdio proxy)可能已断开 → ctx.signal abort。
    // 此时即便用户点了授权,也不创建会话:否则留下无调用方的孤儿 agent terminal(响应写回死
    // socket、autorun 副作用照跑)。在 installStopHook / createSession 等真正副作用前复查。
    if (ctx.signal.aborted) {
      throw codedError(ERROR_CODES.AGENT_NOT_AUTHORIZED, 'caller disconnected or revoked before session creation');
    }
    let stopHookInstalled: { installed: boolean } | undefined;
    if (input.install_stop_hook === true && deps.installStopHook) {
      try {
        stopHookInstalled = await deps.installStopHook(
          input.cwd,
          input.agentLabel ?? 'agent',
          ctx.ownerWindowId,
        );
      } catch {
        stopHookInstalled = { installed: false };
      }
      // race(R111 同族):installStopHook 是又一个异步边界,期间调用方可能断开 → 复查后再建会话。
      if (ctx.signal.aborted) {
        throw codedError(ERROR_CODES.AGENT_NOT_AUTHORIZED, 'caller disconnected or revoked before session creation');
      }
    }
    const ptyInput: CreateSessionPtyInput = {
      originHint: 'agent',
      agentLabel: input.agentLabel ?? 'agent',
      ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.autorun !== undefined ? { autorun: input.autorun } : {}),
    };
    const r = await deps.createSession(ptyInput, ctx);
    // race(R111 同族):createSession(异步 spawn)期间调用方断开 → 新会话无人持有。回收 PTY +
    // metadata 并以取消错误结束,不留孤儿 agent terminal(ipc/terminal.ipc 的 makeAgentCreateSession 只跳过 autorun 不够)。
    if (ctx.signal.aborted) {
      deps.discardSession?.(r.id);
      throw codedError(ERROR_CODES.TERMINAL_CREATE_CANCELLED, 'caller disconnected or revoked during session creation');
    }
    return {
      session_id: r.id,
      ...(input.install_stop_hook === true
        ? { stop_hook_installed: stopHookInstalled?.installed ?? false }
        : {}),
    };
  }
}

// ── send_input(P3)─────────────────────────────────────────────

export interface SendInputToolDeps {
  readonly has: (sessionId: string) => boolean;
  // race(R4):write 现 async(await 真实写入结果);保留 boolean 兼容同步 mock。
  readonly write: (sessionId: string, data: string) => boolean | Promise<boolean>;
  readonly getSessionOwner: (sessionId: string) => number | null;
}

/**
 * send_input 数据预处理(参考维护者早期原型的 preparePtyData):
 *   1. unescape LLM 误传的字面 escape(双字符 "\\n" / "\\r" / "\\t" / "\\x03" 等)
 *   2. PTY raw mode TUI 期望 \r 当 Enter,所以 \n → \r、真 CRLF → 一个 \r;
 *      cooked mode 下 termios ICRNL 会把 \r 转回 \n 给应用,等价行为。
 *
 * send_text / press_key 内部不调此函数(它们语义保证 verbatim / 显式按键映射)。
 */
export function preparePtyData(raw: string): string {
  let out = '';
  // 上一个产出的是 CR(真 `\r` / 字面 `\\r` / `\\x0d`):紧跟的 LF(真 `\n` / `\\n` / `\\x0a`)与它合成一次 Enter
  //(VSCode sendText `/\r?\n/g → '\r'`),否则 `yes\r\n` 变成 `\r\r`,多出的回车被下一个读取者吃成空行
  let afterCR = false;
  const emit = (unit: string): void => {
    if (unit === '\n') {
      if (!afterCR) out += '\r';
      afterCR = false;
      return;
    }
    out += unit;
    afterCR = unit === '\r';
  };
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code !== 92 || i + 1 >= raw.length) {
      emit(raw[i]!);
      continue;
    }
    const next = raw.charCodeAt(i + 1);
    if (next === 110) {
      emit('\n');
      i += 1;
    } else if (next === 114) {
      emit('\r');
      i += 1;
    } else if (next === 116) {
      emit('\t');
      i += 1;
    } else if (next === 120 && i + 3 < raw.length) {
      const hi = hexValue(raw.charCodeAt(i + 2));
      const lo = hexValue(raw.charCodeAt(i + 3));
      if (hi >= 0 && lo >= 0) {
        emit(String.fromCharCode(hi * 16 + lo));
        i += 3;
      } else {
        emit(raw[i]!);
      }
    } else {
      emit(raw[i]!);
    }
  }
  return out;
}

function hexValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return -1;
}

// 边界(E148,E151 同族):session_id 回显截断逻辑已收口到共享 helper(session-id-echo.ts),
// 供本文件与 mcp-tools-hook-bridge.ts 单一来源复用。
const ERR_TERMINAL_SESSION_NOT_FOUND = (id: string) =>
  codedError(ERROR_CODES.TERMINAL_SESSION_NOT_FOUND, `terminal session not found: ${truncateSessionIdForEcho(id)}`);

function assertSessionInCurrentWindow(
  sessionId: string,
  ownerWindowId: number,
  getSessionOwner: (sessionId: string) => number | null,
): void {
  const owner = getSessionOwner(sessionId);
  if (owner !== ownerWindowId) {
    throw ERR_TERMINAL_SESSION_NOT_FOUND(sessionId);
  }
}

/** 写类工具的共同前导:PTY 仍存活 + 会话属于调用方所在窗口;任一不满足都报同一个 not-found。 */
function assertLiveSessionInCurrentWindow(
  deps: {
    readonly has: (sessionId: string) => boolean;
    readonly getSessionOwner: (sessionId: string) => number | null;
  },
  sessionId: string,
  ownerWindowId: number,
): void {
  if (!deps.has(sessionId)) throw ERR_TERMINAL_SESSION_NOT_FOUND(sessionId);
  assertSessionInCurrentWindow(sessionId, ownerWindowId, deps.getSessionOwner);
}

// 各工具公开 jsonSchema 里的 session_id 属性(此前每个工具复制一份)。
// 边界(E204,E203 advertised 对偶):公开 jsonSchema 同步 inputSchema 的 .max(SESSION_ID_MAX),否则 MCP
// client / LLM 看到的入约允许超长 session_id、调用时却被运行时 schema 拒 = advertised↔运行时不一致。
const SESSION_ID_JSON_SCHEMA = {
  type: 'string',
  minLength: 1,
  maxLength: SESSION_ID_MAX,
  description: 'Target terminal session id from create_session / list_sessions.',
} as const;

export function makeSendInputTool(
  deps: SendInputToolDeps,
): McpTool<SendInputInput, SendInputOutput> {
  return {
    name: MCP_TOOL_SEND_INPUT,
    description:
      "[ADVANCED] Send input to a terminal session's PTY stdin. Before writing, LF (real or the literal two characters \\n) and a literal \\r become CR, a literal \\t becomes TAB, and a literal \\xHH becomes the character U+00HH written as UTF-8 (so 0x80 and above become two bytes; \\x0A also becomes CR); incomplete escapes are kept as-is. Use send_text to write backslash text verbatim. " +
      'PREFER send_text + press_key for normal input — they remove the LF/CR confusion in raw-mode TUIs. ' +
      'Use send_input only for complex sequences (mouse events, custom escape codes); it is not suitable for arbitrary binary. ' +
      'The whole MCP request is capped at 1,000,000 bytes, so keep data well under 1 MB after JSON escaping. ' +
      'To submit input, end with "\\r" or "\\n" — both are written as CR, which raw-mode TUIs (codex, vim, claude, less, ssh) treat as Enter. ' +
      'Returns immediately after writing; use read_output to observe results. ' +
      'Session scope: current window only — sessions from other windows return TERMINAL_SESSION_NOT_FOUND.',
    jsonSchema: {
      type: 'object',
      properties: {
        session_id: SESSION_ID_JSON_SCHEMA,
        data: {
          type: 'string',
          // 宣告值取整条 MCP 请求的传输上限(HTTP body / stdio 单行 1,000,000 字节);运行时另按 UTF-8 字节兜底。
          maxLength: 1_000_000,
          description:
            'Input to write (LF and literal \\n / \\r / \\t / \\xHH escapes are converted as described above; the whole request is capped at 1,000,000 bytes). To press Enter end with "\\r" (CR). Example: "ls -la\\r" runs the ls command. Example: "你好\\r" submits text in a TUI prompt.',
        },
      },
      required: ['session_id', 'data'],
      additionalProperties: false,
    },
    inputSchema: sendInputBoundedSchema,
    run: async (input: SendInputInput, ctx: McpCallCtx) => {
      assertLiveSessionInCurrentWindow(deps, input.session_id, ctx.ownerWindowId);
      // preparePtyData:LF→CR + 字面 escape unescape,容错 LLM 误传 \n
      const ok = await deps.write(input.session_id, preparePtyData(input.data));
      if (!ok) throw ERR_TERMINAL_SESSION_NOT_FOUND(input.session_id);
      return {};
    },
  };
}

// ── send_text(P4+,c 方案:写纯文本,不附加按键)─────────────────

export type SendTextToolDeps = SendInputToolDeps;

export function makeSendTextTool(
  deps: SendTextToolDeps,
): McpTool<SendTextInput, SendTextOutput> {
  return {
    name: MCP_TOOL_SEND_TEXT,
    description:
      'Write plain text to a terminal session. Does NOT append Enter or any control character — pair with press_key("enter") to submit. ' +
      'Prefer this over send_input for normal text input; it removes the LF/CR confusion in raw-mode TUIs (codex, vim, claude). ' +
      'Session scope: current window only — sessions from other windows return TERMINAL_SESSION_NOT_FOUND.',
    jsonSchema: {
      type: 'object',
      properties: {
        session_id: { ...SESSION_ID_JSON_SCHEMA, description: 'Target terminal session id.' },
        text: {
          type: 'string',
          // 宣告值取整条 MCP 请求的传输上限(HTTP body / stdio 单行 1,000,000 字节);运行时另按 UTF-8 字节兜底。
          maxLength: 1_000_000,
          description:
            'Plain text written verbatim to PTY stdin (the whole MCP request is capped at 1,000,000 bytes, so keep text well under 1 MB after JSON escaping). To press Enter afterwards, call press_key with key="enter".',
        },
      },
      required: ['session_id', 'text'],
      additionalProperties: false,
    },
    inputSchema: sendTextBoundedSchema,
    run: async (input: SendTextInput, ctx: McpCallCtx) => {
      assertLiveSessionInCurrentWindow(deps, input.session_id, ctx.ownerWindowId);
      const ok = await deps.write(input.session_id, input.text);
      if (!ok) throw ERR_TERMINAL_SESSION_NOT_FOUND(input.session_id);
      return {};
    },
  };
}

// ── press_key(P4+,c 方案:按键 enum → 字节)─────────────────────

export type PressKeyToolDeps = SendInputToolDeps;

export function makePressKeyTool(
  deps: PressKeyToolDeps,
): McpTool<PressKeyInput, PressKeyOutput> {
  return {
    name: MCP_TOOL_PRESS_KEY,
    description:
      'Press a single special key in the terminal session. The server maps the key name to the correct PTY byte sequence ' +
      '(enter=CR, tab, escape, backspace=DEL, ctrl_c, ctrl_d, ctrl_z, arrow keys). ' +
      'Pair with send_text for typing followed by submit. Prefer this over send_input for special keys — it removes ' +
      'guesswork about LF vs CR and TUI key encodings. ' +
      'Session scope: current window only — sessions from other windows return TERMINAL_SESSION_NOT_FOUND.',
    jsonSchema: {
      type: 'object',
      properties: {
        session_id: { ...SESSION_ID_JSON_SCHEMA, description: 'Target terminal session id.' },
        key: {
          type: 'string',
          enum: PRESS_KEY_ENUM,
          description:
            'Key to press. enter=submit (raw-mode TUIs); ctrl_c=interrupt; ctrl_d=EOF; arrows=cursor; backspace=DEL.',
        },
      },
      required: ['session_id', 'key'],
      additionalProperties: false,
    },
    inputSchema: pressKeyBoundedSchema,
    run: async (input: PressKeyInput, ctx: McpCallCtx) => {
      assertLiveSessionInCurrentWindow(deps, input.session_id, ctx.ownerWindowId);
      const bytes = KEY_BYTES[input.key];
      const ok = await deps.write(input.session_id, bytes);
      if (!ok) throw ERR_TERMINAL_SESSION_NOT_FOUND(input.session_id);
      return {};
    },
  };
}

// ── read_output(P3)────────────────────────────────────────────

export interface ReadOutputToolDeps {
  readonly read: (input: ReadOutputInput) => Promise<ReadOutputOutput>;
  readonly getSessionOwner: (sessionId: string) => number | null;
}

export function makeReadOutputTool(
  deps: ReadOutputToolDeps,
): McpTool<ReadOutputInput, ReadOutputOutput> {
  return {
    name: MCP_TOOL_READ_OUTPUT,
    description:
      'Read accumulated output from a terminal session as line-split text (raw text with ANSI kept unless strip_ansi=true; all retained lines unless max_lines is set). Use since_seq cursor (returned as next_seq) for incremental reads; truncated=true means older output was already dropped from the buffer. The response also always includes data: the full raw text since since_seq (up to the 1 MiB per-session buffer), unaffected by max_lines and strip_ansi — use since_seq to bound the response size. ' +
      'Session scope: current window only — sessions from other windows return TERMINAL_SESSION_NOT_FOUND.',
    jsonSchema: {
      type: 'object',
      properties: {
        session_id: { ...SESSION_ID_JSON_SCHEMA, description: 'Target terminal session id.' },
        since_seq: {
          type: 'integer',
          minimum: 0,
          description:
            'Incremental cursor: pass the next_seq from a previous read. Default 0 (returns from earliest entry retained).',
        },
        max_lines: {
          type: 'integer',
          minimum: 1,
          maximum: 2000,
          description:
            'Return only the last N entries in lines (clipping does not set truncated and does not shorten data). Default: all retained lines.',
        },
        strip_ansi: {
          type: 'boolean',
          description: 'Strip ANSI escape sequences (CSI/OSC/keypad) from lines. Default false.',
        },
      },
      required: ['session_id'],
      additionalProperties: false,
    },
    inputSchema: readOutputBoundedSchema,
    run: async (input: ReadOutputInput, ctx: McpCallCtx) => {
      assertSessionInCurrentWindow(
        input.session_id,
        ctx.ownerWindowId,
        deps.getSessionOwner,
      );
      return deps.read(input);
    },
  };
}

// ── kill(P4)───────────────────────────────────────────────────

export interface KillToolDeps {
  readonly has: (sessionId: string) => boolean;
  /** SIGINT:写 \x03 给 PTY,不退出;false = Ctrl-C 未送达(PTY 已退出 / 写被拒). */
  readonly interrupt: (sessionId: string) => Promise<boolean>;
  /** SIGTERM:termService.kill —— 挂断 shell(SIGHUP;Windows / 拿不到 pid → Ctrl+C),3s 后仍在再 SIGKILL. */
  readonly kill: (sessionId: string) => void;
  /** SIGKILL:termService.forceKill —— 挂断 shell(SIGHUP),500ms 后仍在再 SIGKILL;挂断发不出 → 立即 SIGKILL. */
  readonly forceKill: (sessionId: string) => void;
  readonly getSessionOwner: (sessionId: string) => number | null;
}

export function makeKillTool(
  deps: KillToolDeps,
): McpTool<KillInput, KillOutput> {
  return {
    name: MCP_TOOL_KILL,
    description:
      'Send a signal to a terminal session. SIGINT writes Ctrl+C without exiting; SIGTERM (default) hangs up the shell (SIGHUP, which also hangs up its jobs; Ctrl+C on Windows) and force-kills it (SIGKILL) if still running after 3s; SIGKILL hangs up the shell and force-kills it after 500ms. Tab metadata is preserved (use list_sessions to see exit_code: 128+N when the shell was terminated by signal N, e.g. 129 after SIGHUP; -1 when force-killed), but the output buffer is released once the process exits — call read_output first if you need the final output. ' +
      'Session scope: current window only — sessions from other windows return TERMINAL_SESSION_NOT_FOUND.',
    jsonSchema: {
      type: 'object',
      properties: {
        session_id: { ...SESSION_ID_JSON_SCHEMA, description: 'Target terminal session id.' },
        signal: {
          type: 'string',
          enum: ['SIGINT', 'SIGTERM', 'SIGKILL'],
          description: 'Signal to send. Default SIGTERM.',
        },
      },
      required: ['session_id'],
      additionalProperties: false,
    },
    inputSchema: killBoundedSchema,
    run: async (input: KillInput, ctx: McpCallCtx) => {
      assertLiveSessionInCurrentWindow(deps, input.session_id, ctx.ownerWindowId);
      const sig = input.signal ?? 'SIGTERM';
      if (sig === 'SIGINT') {
        // 等真实结果:未送达不回报成功(与 send_input 写失败同码)。
        const ok = await deps.interrupt(input.session_id);
        if (!ok) throw ERR_TERMINAL_SESSION_NOT_FOUND(input.session_id);
      }
      else if (sig === 'SIGKILL') deps.forceKill(input.session_id);
      else deps.kill(input.session_id); // SIGTERM
      return {};
    },
  };
}
