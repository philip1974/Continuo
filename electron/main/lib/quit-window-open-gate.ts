// 退出流程中的「开新主窗口」闸。⌘Q 的 before-quit 在确认 / flush / 清理期间 preventDefault,最后自己调 app.quit();
// 此间新建的窗口不在 before-quit 取的窗口快照里,app.quit() 关它时 close 被关窗 flush 拦下 → Electron 取消退出,
// 而 MCP host / PTY 已清理,应用停在「有 Dock 图标、没有窗口」的半退出状态。
// 所有运行期开窗入口(菜单 / Dock 菜单 / Dock 点击 / open-file / second-instance / renderer 新建窗口)最后都经这里建窗:
// - 退出确认阶段(用户仍可能取消):排队,取消退出后照常开窗;
// - 退出已确定:丢弃(应用正在退出;VSCode 退出时新开的窗口同样随退出关掉)。
// BDD: src/__tests__/dirty-close-confirm/(退出期间开窗)

/** 退出确认期间最多排队的开窗请求数(挡 open-file 洪水;用户实际不会碰到)。 */
export const QUIT_DEFERRED_WINDOW_OPENS_MAX = 16;

export type WindowOpenGateResult = 'opened' | 'deferred' | 'dropped';

export interface QuitWindowOpenGate {
  /** 开窗(open 同步建窗);按退出状态立即执行 / 排队 / 丢弃。 */
  run(open: () => void): WindowOpenGateResult;
  /** before-quit 开始退出流程(确认 / flush)。 */
  quitStarted(): void;
  /** 退出被中止:执行排队的开窗。 */
  quitCancelled(): void;
  /** 退出已确定:丢弃排队的开窗,此后一律丢弃。 */
  quitCommitted(): void;
}

export function createQuitWindowOpenGate(): QuitWindowOpenGate {
  let state: 'idle' | 'quitting' | 'committed' = 'idle';
  const deferred: Array<() => void> = [];
  return {
    run(open) {
      if (state === 'idle') {
        open();
        return 'opened';
      }
      if (state === 'committed' || deferred.length >= QUIT_DEFERRED_WINDOW_OPENS_MAX) {
        console.warn('[window-open] quitting, window open request dropped');
        return 'dropped';
      }
      deferred.push(open);
      return 'deferred';
    },
    quitStarted() {
      if (state === 'idle') state = 'quitting';
    },
    quitCancelled() {
      if (state !== 'quitting') return;
      state = 'idle';
      for (const open of deferred.splice(0)) {
        try {
          open();
        } catch (err) {
          console.warn('[window-open] deferred window open failed', err);
        }
      }
    },
    quitCommitted() {
      state = 'committed';
      deferred.length = 0;
    },
  };
}
