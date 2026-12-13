// Terminal lazy chunk 的"按意图预热"逻辑(打磨 R55)。从 main-app 抽出以便单测。
//
// 原先 main-app 在 idle 后无条件 import('@/panels/Terminal'),让从不开终端的 session
// 也下载/解析 6MB+ xterm chunk。改为只在**出现终端会话**(上次 session 恢复的终端,或
// 用户新建)时 warm 一次。面板组件与预热共用这里的 preloadableLazy(同一加载 promise):预热完成后首个终端面板
// 同步挂载,不吃 React Suspense 的 300ms 回退节流(此前 React.lazy 首次渲染照样挂起,新终端约 300ms 才出现 / 获焦)。

import { preloadableLazy } from '@/lib/lazy-panel';

/** Terminal 面板组件(TerminalPlugin 注册)与其 chunk 预取。 */
export const terminalPanelView = preloadableLazy(() =>
  import('@/panels/Terminal/TerminalPanelView').then((m) => ({
    default: m.TerminalPanelView,
  })),
);

interface TerminalStoreLike {
  getState: () => { sessions: readonly unknown[] };
  subscribe: (listener: () => void) => () => void;
}

/**
 * fire-and-forget 预取 Terminal 面板 lazy chunk(xterm 6MB+addons)。
 *
 * 与 TerminalPlugin 的面板组件共用 `terminalPanelView` 的加载器(同一 chunk、同一 promise)。
 *
 * 用途:① main-app 的 watchTerminalIntent 在终端会话出现时预热;② 用户明确新建终端的
 * 入口(createUserTerminal)在调 IPC 前调用,使 chunk 下载/解析与 main 的 terminal:create
 * + PTY spawn + shell 启动**并行**,缩短首个终端的可见加载延迟。只在用户 intent 出现时
 * 预热(保 R55:从不开终端的 session 不触碰大 chunk)。重复调用经模块缓存去重,无副作用;
 * 失败吞掉(失败不缓存,面板真挂载时再试)。
 */
export function preloadTerminalPanelChunk(): void {
  void terminalPanelView.preload().catch(() => {
    /* 失败不缓存,面板真挂载时再试 */
  });
  // 捆绑字体仅终端使用:不预载则首个 term.open 才开始加载/解码(1.25MB woff2),且 xterm 6 不在字体
  // 加载完后重测字符尺寸 → 首个终端按回退字体测量 cell。与 chunk 同一意图点并行加载;失败吞掉。
  void globalThis.document?.fonts?.load('13px "MesloLGS NF"').catch(() => {});
}

/**
 * 监听终端会话出现:sessions 从空变非空(恢复 / 新建)时调一次 onWarm。
 * 启动时若已有会话立即 warm。返回 unsubscribe(main-app 是应用根,通常不取消)。
 */
export function watchTerminalIntent(
  store: TerminalStoreLike,
  onWarm: () => void,
): () => void {
  let warmed = false;
  const check = (): void => {
    if (warmed) return;
    if (store.getState().sessions.length === 0) return;
    warmed = true;
    onWarm();
  };
  check();
  return store.subscribe(check);
}
