// Agent Terminal MCP — 授权 IPC 通道(P2 反向 IPC,方案 A)。
// main 端 push 请求 → renderer 弹窗 → renderer 调 invoke 应答。
// requestId(uuid)关联,main 端 Map<id, resolver> 等待。

import { sliceCodeUnits } from './slice-code-units';

export const AGENT_AUTH_CHANNELS = {
  /** main → renderer push:agent 请求授权. */
  REQUEST: 'agent-auth:request',
  /** renderer → main send:本窗口已订阅 REQUEST(能显示授权弹窗了);reload 后新文档重新上报. */
  READY: 'agent-auth:ready',
  /** renderer → main invoke:用户决定. */
  RESPOND: 'agent-auth:respond',
  /** renderer → main invoke:撤销 session 授权 + 终止全部 agent terminal. */
  REVOKE: 'agent-auth:revoke',
  /** renderer → main invoke:全部窗口的 agent terminal 数(撤销确认框用;撤销作用于所有窗口). */
  COUNT_AGENT_TERMINALS: 'agent-auth:count-agent-terminals',
  /** main → renderer push(广播所有窗口):撤销已生效,各窗口重置本地授权态 + 取消残留弹窗. */
  REVOKED: 'agent-auth:revoked',
  /**
   * main → renderer push(只发给目标窗口):该请求已在 main 侧结算(无应答超时 / 排队兜底 / 取消),
   * renderer 撤掉对应弹窗、不再 respond。renderer 不自行计时 —— 过期只此一个来源。
   */
  CANCELLED: 'agent-auth:cancelled',
} as const;

/** REVOKE 的返回(main revokeAndKillAgentSessions → preload agentAuth.revoke)。 */
export interface RevokeResult {
  /** 被终止的 agent session 数(originHint='agent'). */
  readonly killed: number;
  /** 是否成功 rotate token(无 mcpHost 时 false). */
  readonly rotated: boolean;
}

/**
 * 授权弹窗里「谁、要做什么」的说明(只作显示,不参与授权判定):
 * - callerSessionId:调用方所在的 Continuo 终端(main 按调用方绑定的 MCP token 反查;外部客户端没有);renderer 按本窗口
 *   终端 store 显示其标题;
 * - 其余为本次请求的关键参数,由 agent 决定(create_session 的 autorun / cwd / agentLabel,debug.launch 的 program / cwd)。
 * 各字段 main 侧截到 AGENT_AUTH_DETAIL_MAX;renderer 再可见化(控制 / 双向字符、换行)并截断显示(lib/untrusted-text)。
 */
export interface AgentAuthRequestDetails {
  readonly callerSessionId?: string;
  readonly command?: string;
  readonly cwd?: string;
  readonly program?: string;
  readonly agentLabel?: string;
  /** 被 main 截到 AGENT_AUTH_DETAIL_MAX 的字段(弹窗据此标示「已截断」;授权的是完整的值)。 */
  readonly truncated?: readonly AgentAuthDetailKey[];
}

export const AGENT_AUTH_DETAIL_KEYS = ['callerSessionId', 'command', 'cwd', 'program', 'agentLabel'] as const;
export type AgentAuthDetailKey = (typeof AGENT_AUTH_DETAIL_KEYS)[number];

/** details 每个字段的长度上限(main 发送前截断,ingress 守卫按它校验)。 */
export const AGENT_AUTH_DETAIL_MAX = 4096;

/** main 发送前整理 details:只留非空字符串字段,超长截断(记进 truncated);全空 → undefined。 */
export function clipAgentAuthDetails(
  details: Partial<Record<AgentAuthDetailKey, unknown>> | undefined,
): AgentAuthRequestDetails | undefined {
  if (!details) return undefined;
  const out: Record<string, string> = {};
  const truncated: AgentAuthDetailKey[] = [];
  for (const key of AGENT_AUTH_DETAIL_KEYS) {
    const v = details[key];
    if (typeof v !== 'string' || v.length === 0) continue;
    out[key] = sliceCodeUnits(v, AGENT_AUTH_DETAIL_MAX);
    if (v.length > AGENT_AUTH_DETAIL_MAX) truncated.push(key);
  }
  if (Object.keys(out).length === 0) return undefined;
  return { ...(out as AgentAuthRequestDetails), ...(truncated.length > 0 ? { truncated } : {}) };
}

export interface AgentAuthRequestPayload {
  readonly requestId: string;
  readonly method: string;
  /**
   * 安全(F2):请求来自未绑定 Continuo 终端的外部客户端(stdio 未发 hello)。renderer 弹窗标注来源;放行由 main
   * 按独立的调用方类别判定,不与窗口级「本次启动期间允许」互相放行(renderer 只在界面副本的 external 一侧记授权位)。
   */
  readonly external?: boolean;
  /** 弹窗说明(见 AgentAuthRequestDetails;只作显示)。 */
  readonly details?: AgentAuthRequestDetails;
}

/**
 * 授权弹窗无应答超时:main 到点把请求结算为 denied,并经 CANCELLED 通知 renderer 关掉已失效的弹窗。2 分钟(此前 5 分钟):只发起不应答的弹窗每次占屏时长与发起方干等时长都随之缩短;
 * 超时后的冷却上限(PROMPT_DENY_COOLDOWN_MAX_MS,5 分钟)不变。
 */
export const AGENT_AUTH_PROMPT_TIMEOUT_MS = 2 * 60 * 1000;

/**
 * 无应答超时从请求**开始显示**起算(renderer 同一时刻只显示一个弹窗,排在后面的请求不提前耗掉自己的 2 分钟)。
 * 排队总时长兜底(后备防线):排队这么久仍没轮到显示 → main 按取消结算(不计拒绝、不进冷却)。已授权域的请求在
 * main 直接放行、不入队,未授权请求每个调用方类别至多一个未决,正常情况下排队不超过前一个弹窗的显示时长(≤ 2 分钟)。
 */
export const AGENT_AUTH_QUEUE_MAX_MS = 10 * 60 * 1000;

export const AGENT_AUTH_REQUEST_ID_MAX = 256; // 与 AgentAuthRespondSchema requestId 上限一致(E146)
export const AGENT_AUTH_METHOD_MAX = 256;

/**
 * 插件注册的 MCP 工具授权 method 前缀(plugin 域)。main 侧 plugin-mcp-bridge 以 `plugin.<tool 名>` 请求授权,
 * agentAuthDomainOf 据此归入独立的插件域(main 按域判定放行,与 terminal / debug 域互不放行)。
 */
export const AGENT_AUTH_PLUGIN_METHOD_PREFIX = 'plugin.';

/** 授权域:method 以 `debug.` 开头 → debug;以 `plugin.` 开头 → 插件工具;其余(终端工具及未知 method)→ 终端。 */
export type AgentAuthDomain = 'terminal' | 'debug' | 'plugin';
export function agentAuthDomainOf(method: string): AgentAuthDomain {
  if (method.startsWith('debug.')) return 'debug';
  if (method.startsWith(AGENT_AUTH_PLUGIN_METHOD_PREFIX)) return 'plugin';
  return 'terminal';
}

/** agent-auth:cancelled payload 守卫(IPC ingress 纵深防御)。 */
export function isAgentAuthCancelledPayload(v: unknown): v is { readonly requestId: string } {
  if (v === null || typeof v !== 'object') return false;
  const id = (v as Record<string, unknown>).requestId;
  return typeof id === 'string' && id.length > 0 && id.length <= AGENT_AUTH_REQUEST_ID_MAX;
}

/** agent-auth:request payload 的 runtime 形态 + 长度守卫(IPC ingress 纵深防御,E171)。 */

export function isAgentAuthRequestPayload(
  v: unknown,
): v is AgentAuthRequestPayload {
  if (v === null || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  if (
    typeof o.requestId !== 'string' ||
    o.requestId.length === 0 ||
    o.requestId.length > AGENT_AUTH_REQUEST_ID_MAX
  ) {
    return false;
  }
  if (
    typeof o.method !== 'string' ||
    o.method.length === 0 ||
    o.method.length > AGENT_AUTH_METHOD_MAX
  ) {
    return false;
  }
  if (o.external !== undefined && typeof o.external !== 'boolean') return false;
  if (o.details !== undefined && !isAgentAuthDetails(o.details)) return false;
  return true;
}

function isAgentAuthDetails(v: unknown): v is AgentAuthRequestDetails {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  for (const [key, value] of Object.entries(v)) {
    if (key === 'truncated') {
      if (
        !Array.isArray(value) ||
        value.length > AGENT_AUTH_DETAIL_KEYS.length ||
        !value.every((k) => (AGENT_AUTH_DETAIL_KEYS as readonly unknown[]).includes(k))
      ) {
        return false;
      }
      continue;
    }
    if (!(AGENT_AUTH_DETAIL_KEYS as readonly string[]).includes(key)) return false;
    if (typeof value !== 'string' || value.length > AGENT_AUTH_DETAIL_MAX) return false;
  }
  return true;
}

export const AGENT_AUTH_DECISIONS = ['once', 'session', 'denied'] as const;
export type AgentAuthDecision = (typeof AGENT_AUTH_DECISIONS)[number];
