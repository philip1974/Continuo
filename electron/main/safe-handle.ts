import { BrowserWindow, ipcMain } from 'electron';
import type { IpcMain, IpcMainInvokeEvent, WebFrameMain } from 'electron';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import type { IpcResult } from '../shared/ipc-result';
import { IPC_ERR } from '../shared/ipc-result';
import { formatZodErrorCapped } from './lib/format-zod-error';
import { MAX_WINDOW_URL_LEN } from '../shared/url-limits';
import { boundedObjectAdmissible } from '../shared/bounded-input';
import { capErrorText, codedError, thrownFields } from '../shared/error-message';

// 边界(E157,E73 同族):BAD_INPUT 错误经 formatZodErrorCapped 限幅,但 handler 抛出的 Error 的
// code/message 此前原样回传。任一 handler 把外部错误/超长路径/子进程 stderr 拼进 Error.message,
// 都会经 IPC structured-clone 把巨量字符串送回 renderer → 主/renderer 内存与 UI 放大。统一对回传
// 的 code/message 限幅(两个 processIpcCall* 共用 helper),与 BAD_INPUT 限幅边界对齐。
export const ERR_CODE_MAX = 256;
export const ERR_MESSAGE_MAX = 8192;
/** 错误 details 的键数上限(超出的键丢弃);每个值按 ERR_CODE_MAX 限幅。 */
export const ERR_DETAILS_MAX_KEYS = 16;

/** 把 catch 到的 err 规整为限幅后的 IpcResult 错误(code≤ERR_CODE_MAX,message≤ERR_MESSAGE_MAX)。 */
function toCappedErrorResult(err: unknown): IpcResult<never> {
  const fields = thrownFields(err);
  const code = fields.code ?? IPC_ERR.HANDLER_ERROR;
  const message = fields.message ?? String(err);
  if (code === IPC_ERR.HANDLER_ERROR) {
    console.error('[ipc] unhandled error in handler:', err);
  }
  const details = cappedErrorDetails(err);
  return {
    ok: false,
    code: capErrorText(code, ERR_CODE_MAX),
    message: capErrorText(message, ERR_MESSAGE_MAX),
    ...(details ? { details } : {}),
  };
}

/** 抛出值的 `details`(plain object)中的字符串字段,键数 / 值长度限幅;无可用字段 → undefined。 */
function cappedErrorDetails(err: unknown): Record<string, string> | undefined {
  const raw = (err as { details?: unknown } | null | undefined)?.details;
  if (raw === null || typeof raw !== 'object' || Object.getPrototypeOf(raw) !== Object.prototype) return undefined;
  const out: Record<string, string> = {};
  let n = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (n >= ERR_DETAILS_MAX_KEYS) break;
    if (typeof value !== 'string' || key.length > ERR_CODE_MAX) continue;
    out[key] = capErrorText(value, ERR_CODE_MAX);
    n++;
  }
  return n > 0 ? out : undefined;
}

// 边界(E256,E255 同族 / generic IPC 入口收口):processIpcCall* 直接对 rawInput 执行
// schema.safeParse()。大量 IPC schema 是 `.strict()` object,畸形 renderer/preload 调用可在 1MiB 级
// structured-clone 后塞海量未知短 key —— Zod 会先**枚举全部 key** 并为 unrecognized_keys 构造 issue/
// message 数组,错误串 cap(formatZodErrorCapped,E73)在这之后才生效 → 单请求即可让 main 进程在
// schema 阶段 CPU/内存放大,且影响面比 MCP(E255)更广(fs/window/plugins/terminal/shell 所有 IPC)。
// 故在 safeParse **之前**对 plain object 做通用 bounded 预检:限制自有 key 数与单 key 长度,超限直接
// BAD_INPUT 不进入 Zod。非 plain object(string/number/array 等合法 schema 输入)不拦,交给 schema。
// 边界(E257 重构):核心逻辑收口到 shared boundedObjectAdmissible(三入口单一来源消漂移),此处只做
// 领域错误文案映射(上限常量见 shared/bounded-input)。

/**
 * 边界(E256):IPC rawInput 的 bounded 预检(纯函数,便于测试)。在 safeParse 前调用。
 * 委托 shared boundedObjectAdmissible,失败时映射成 IPC 领域文案。
 */
export function ipcInputBounded(
  rawInput: unknown,
): { ok: true } | { ok: false; message: string } {
  const r = boundedObjectAdmissible(rawInput);
  if (r.ok) return { ok: true };
  return {
    ok: false,
    message:
      r.reason === 'too-many-keys'
        ? 'ipc input: too many keys'
        : 'ipc input: key too long',
  };
}

// ── 安全 S1:受信 renderer 入口 file URL 收紧 ──────────────────────────
// 旧实现把**任意** file:// frame/弹窗当作受信并注入 preload。攻击:renderer 内代码
// (如恶意插件)写一个 evil.html 到磁盘再 window.open('file:///.../evil.html'),新窗
// 拿到全量 Continuo preload + 被 defaultIsTrustedFrame 信任 → 越权 fs/shell IPC,绕过
// 插件权限模型。改为只信**真实 renderer 入口 index.html** 的 file URL(精确 pathname
// 比对,忽略 query/hash)。index.ts 启动时 setTrustedRendererFile(RENDERER_FILE) 注册。
let trustedRendererPathname: string | null = null;

/**
 * 只解码合法的 `%XX` 序列,其余原样保留:安装路径含裸 `%`(`/Applications/100%/…`)时 Chromium 照常加载,getURL() 原样保留
 * `%`,整串 decodeURIComponent 会抛 URIError → 所有 IPC / popout 被判不受信。Chromium 解析文件路径同样只解码合法转义。
 */
function decodeFileUrlPathname(pathname: string): string {
  return pathname.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run; // 不成 UTF-8 的字节序列:原样比较
    }
  });
}

/** index.ts 启动时注入真实 renderer 入口绝对路径(prod). */
export function setTrustedRendererFile(absPath: string): void {
  try {
    trustedRendererPathname = decodeFileUrlPathname(pathToFileURL(absPath).pathname);
  } catch {
    trustedRendererPathname = null;
  }
}

/** 单测重置,避免跨用例串注册态. */
export function _resetTrustedRendererFileForTest(): void {
  trustedRendererPathname = null;
}

/**
 * file:// URL 是否指向受信 renderer 入口。**未注册**(单测 / 极早期)退回宽松(任意
 * file://);**已注册**(prod,index.ts 启动即注册)严格:pathname 必须精确等于入口
 * index.html 的 pathname。攻击者写的 `file:///tmp/evil.html` / 插件目录下任意 html
 * 都不匹配 → 拒。
 */
export function isTrustedRendererFileUrl(url: string): boolean {
  // 边界(E196 同族,isPopoutUrl 对偶):defaultIsTrustedFrame 在每次 IPC 调用本函数对 frame.url 做
  // new URL(O(N) 解析)。畸形超长 frame.url 否则每次 IPC ingress 被完整解析。超 MAX_WINDOW_URL_LEN 必
  // 非法,fail-closed 视为不受信(false)。startsWith 是 O(1) 前缀,不受影响。
  if (typeof url !== 'string' || url.length > MAX_WINDOW_URL_LEN) return false;
  if (trustedRendererPathname === null) return url.startsWith('file://');
  if (!url.startsWith('file://')) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== 'file:') return false;
    return decodeFileUrlPathname(u.pathname) === trustedRendererPathname;
  } catch {
    return false;
  }
}

// 受信的 dev server origin(electron-vite 的 ELECTRON_RENDERER_URL)。本模块不自行读 env:
// 由 index.ts 启动时按 isDev(!app.isPackaged)注入,打包版恒为 null —— 与主窗加载方式、
// windowOpenHandler 的 dev 判定同闸,避免打包版因进程环境里带着该变量而多信一个 origin。
// (不在这里 import electron 的 app:仅 import 本模块的单测没有 app。)
let trustedDevOrigin: string | null = null;

/**
 * index.ts 启动时注入 dev renderer origin;打包版 / 无 dev server 传 null。
 * 只接受规范 origin(解析后 origin 等于自身):不透明 origin 序列化为 "null"(不可解析,被拒),
 * 若被接受,所有 file: / data: / about:blank frame 都会与它「同源」。
 */
export function setTrustedDevOrigin(origin: string | null): void {
  trustedDevOrigin = null;
  if (origin === null) return;
  try {
    if (new URL(origin).origin === origin) trustedDevOrigin = origin;
  } catch {
    // 不可解析 → 保持 null
  }
}

// 测试与生产共享的 frame 形状。生产环境是 Electron WebFrameMain,
// 单测里只 mock { url } 即可,不引 electron 类型负担。
export type FrameLike = Pick<WebFrameMain, 'url'> | null;

export type IsTrustedFrame = (frame: FrameLike) => boolean;

export type SafeHandler<I, O> = (input: I) => Promise<O> | O;

/**
 * IPC 四步管线的单一实现(processIpcCall / processIpcCallWithCtx 共用;此前两者逐行复制,
 * E256 / E73 / E157 每次都要改两处):
 *   1. frame trust —— 不可信 → DENIED
 *   2. 边界(E256):safeParse 前 bounded 预检(plain object key 数 / 单 key 长度),挡海量未知 key 在
 *      Zod .strict() 枚举 + unrecognized_keys issue 构造阶段放大
 *   3. zod parse —— 失败 → BAD_INPUT;边界(E73):错误串经 cap
 *   4. 调 handler —— 抛错 → 边界(E157)限幅 code/message 后包成 {ok:false}
 */
async function runIpcPipeline<I, O>(
  schema: z.ZodType<I>,
  rawInput: unknown,
  senderFrame: FrameLike,
  isTrustedFrame: IsTrustedFrame,
  invoke: (input: I) => Promise<O> | O,
): Promise<IpcResult<O>> {
  if (!isTrustedFrame(senderFrame)) {
    return {
      ok: false,
      code: IPC_ERR.DENIED,
      message: 'sender frame is not trusted',
    };
  }
  const bounded = ipcInputBounded(rawInput);
  if (!bounded.ok) {
    return { ok: false, code: IPC_ERR.BAD_INPUT, message: bounded.message };
  }
  const parsed = schema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      code: IPC_ERR.BAD_INPUT,
      message: formatZodErrorCapped(parsed.error),
    };
  }
  try {
    const data = await invoke(parsed.data);
    return { ok: true, data };
  } catch (err) {
    return toCappedErrorResult(err);
  }
}

/**
 * 纯函数版 IPC 处理:校验 + parse + 调 handler + 包成 IpcResult。
 * 不依赖 ipcMain,可单测。
 */
export async function processIpcCall<I, O>(
  schema: z.ZodType<I>,
  handler: SafeHandler<I, O>,
  rawInput: unknown,
  senderFrame: FrameLike,
  isTrustedFrame: IsTrustedFrame,
): Promise<IpcResult<O>> {
  return runIpcPipeline(schema, rawInput, senderFrame, isTrustedFrame, handler);
}

/**
 * ipcMain.handle 的安全包装。生产代码用这个(frame 信任恒为 defaultIsTrustedFrame,不可由调用方放宽),
 * 单测走 processIpcCall。
 */
export function safeHandle<I, O>(
  channel: string,
  schema: z.ZodType<I>,
  handler: SafeHandler<I, O>,
): void {
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown) => {
    return processIpcCall(schema, handler, raw, event.senderFrame, defaultIsTrustedFrame);
  });
}

/**
 * 默认的可信 frame 判定:
 * - prod 走 file:// 协议加载 renderer
 * - dev 走 index.ts 经 setTrustedDevOrigin 注入的 dev server origin(打包版不注入)
 * 跨 origin 一律拒绝(含 popout 子 frame 被注入 iframe 等情况)。
 */
export function defaultIsTrustedFrame(frame: FrameLike): boolean {
  if (!frame || !frame.url) return false;
  // 边界(E196 同族):本函数在每次 IPC 调用,frame.url 经两处 new URL(O(N) 解析)。超长 frame.url
  // fail-closed 视为不受信,绝不进入任何 new URL 解析(isTrustedRendererFileUrl 已自带同闸,这里再挡
  // 下面的 dev origin 比较分支)。
  if (typeof frame.url !== 'string' || frame.url.length > MAX_WINDOW_URL_LEN) {
    return false;
  }
  // 安全 S1:只信真实 renderer 入口 file URL(prod 注册后严格),不再信任意 file://。
  if (isTrustedRendererFileUrl(frame.url)) return true;

  // dev URL 的限长与解析(E299/E302/E303)都在注入方 parseDevRendererUrl 一次完成,这里只比较 origin。
  if (trustedDevOrigin === null) return false;

  try {
    return new URL(frame.url).origin === trustedDevOrigin;
  } catch {
    return false;
  }
}

/** ctx-aware handler:接受 IpcMainInvokeEvent 第二参,用于 sender 反查等场景. */
export type SafeHandlerWithCtx<I, O> = (
  input: I,
  ctx: { event: IpcMainInvokeEvent },
) => Promise<O> | O;

/**
 * 纯函数版 ctx-aware IPC:同 processIpcCall 行为,handler 多收一个 { event } 参数。
 * 业务错误一律走 throw with .code,catch 块统一形成 {ok:false, code, message}。
 */
export async function processIpcCallWithCtx<I, O>(
  schema: z.ZodType<I>,
  handler: SafeHandlerWithCtx<I, O>,
  rawInput: unknown,
  event: IpcMainInvokeEvent,
  isTrustedFrame: IsTrustedFrame,
): Promise<IpcResult<O>> {
  return runIpcPipeline(schema, rawInput, event.senderFrame, isTrustedFrame, (input) =>
    handler(input, { event }),
  );
}

/** ipcMain.handle 包装的 ctx-aware 版本. */
export function safeHandleWithCtx<I, O>(
  channel: string,
  schema: z.ZodType<I>,
  handler: SafeHandlerWithCtx<I, O>,
): void {
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown) => {
    return processIpcCallWithCtx(schema, handler, raw, event, defaultIsTrustedFrame);
  });
}

/**
 * IPC sender 所在的 BrowserWindow;sender 已无窗口(销毁中 / 非窗口 webContents)→ 抛带 `code` 的错误。
 * terminal / debug-view 两个 IPC 模块此前各持一份,只差错误码。
 */
export function senderWindowOrThrow(event: IpcMainInvokeEvent, code: string): BrowserWindow {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    throw codedError(code, 'no browser window');
  }
  return win;
}

/**
 * 「需要 sender 所在窗口」的 IPC 外壳:safeHandleWithCtx + senderWindowOrThrow。handler 拿到
 * (input, win);归属(ownerWindowId)由 main 从 sender 推断,renderer 不自报。
 * terminal / debug-view 两个 IPC 模块共用。
 */
export function safeHandleWithWindow<I>(
  channel: string,
  schema: z.ZodType<I>,
  handler: (input: I, win: BrowserWindow) => unknown | Promise<unknown>,
  noWindowCode: string,
): void {
  safeHandleWithCtx(channel, schema, (input, { event }) =>
    handler(input, senderWindowOrThrow(event, noWindowCode)),
  );
}

/**
 * 单向 IPC(ipcMain.on:就绪握手 / 回执 / 脏态上报)的发送方窗口:sender frame 可信,且 sender 正是该窗口自己的主
 * webContents(子 webContents 的上报不得记到宿主窗口);否则 null。index.ts 的 6 个 on 入口共用(此前 3 处判了
 * 主 webContents、3 处只 fromWebContents)。
 */
export function trustedSenderWindow(
  event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>,
): BrowserWindow | null {
  if (!defaultIsTrustedFrame(event.senderFrame)) return null;
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed() || win.webContents !== event.sender) return null;
  return win;
}

/**
 * frame-trust 断言(不经 safeHandle 管线的裸 ipcMain.handle 用):sender frame 不可信(含已销毁的 null)→
 * 抛带 IPC_ERR.DENIED 的错误。所有写 / 敏感 IPC 只信真实 renderer 入口 frame —— 权限检查多在 renderer 的
 * scoped-app 包装层,能触达 raw IPC 的不可信 frame(隔离 iframe / 未来子 frame)否则可直接绕过。
 */
export function assertTrustedFrame(
  event: Pick<IpcMainInvokeEvent, 'senderFrame'>,
  isTrustedFrame: IsTrustedFrame = defaultIsTrustedFrame,
): void {
  if (!isTrustedFrame(event.senderFrame)) {
    throw codedError(IPC_ERR.DENIED, 'sender frame is not trusted');
  }
}

/**
 * 给一组裸 `ipcMain.handle` 统一加 frame-trust 门:返回的对象把 `handle` 注册的每个 handler 包一层
 * assertTrustedFrame,其它方法原样转发。在**注册点**包一次即可覆盖 service 内全部 handler(单一漏斗,
 * 不必逐个 handler 手抄检查 —— plugin-data / plugin-fs 的 21 个 handler 此前就是漏了)。
 */
export function withTrustedFrameGate(
  target: IpcMain,
  isTrustedFrame: IsTrustedFrame = defaultIsTrustedFrame,
): IpcMain {
  return new Proxy(target, {
    get(obj, prop, receiver) {
      if (prop !== 'handle') {
        const value: unknown = Reflect.get(obj, prop, receiver);
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(obj)
          : value;
      }
      const gatedHandle: IpcMain['handle'] = (channel, listener) => {
        obj.handle(channel, (event, ...args) => {
          assertTrustedFrame(event, isTrustedFrame);
          return listener(event, ...(args as unknown[]));
        });
      };
      return gatedHandle;
    },
  });
}
