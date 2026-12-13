// 退出流程中的「开新主窗口」闸。⌘Q 的 before-quit 在确认 / flush / 清理期间 preventDefault,最后自己调 app.quit();
// 此间新建的窗口不在 before-quit 取的窗口快照里,app.quit() 关它时 close 被关窗 flush 拦下 → Electron 取消退出,
// 而 MCP host / PTY 已清理,应用停在「有 Dock 图标、没有窗口」的半退出状态。
// 运行期开窗意图(window.ipc openWorkspaceWindowWith:菜单 / Dock 菜单 / Dock 点击 / open-file / second-instance /
// renderer 新建窗口)与最终建窗(index.ts createRuntimeMainWindow)都经这里:
// - 退出确认阶段(用户仍可能取消):排队整条开窗意图(同一 key = 同一文件夹的合并为一个),取消退出后逐个重新执行 ——
//   意图在出队时才去重 / 分配 windowSeq / 写快照段(排队期间打开的同一文件夹、已回答而隐藏的窗口此时已恢复,
//   出队时聚焦它而不是再开一个;VSCode findWindowOnWorkspaceOrFolder 同);
// - 退出已确定:丢弃(应用正在退出;VSCode 退出时新开的窗口同样随退出关掉)。丢弃的意图尚未分配任何东西,不留残留。
// BDD: src/__tests__/dirty-close-confirm/(退出期间开窗)

/** 退出确认期间最多排队的开窗请求数(挡 open-file 洪水;用户实际不会碰到)。 */
export const QUIT_DEFERRED_WINDOW_OPENS_MAX = 16;

export interface QuitWindowOpenGate {
  /**
   * 开窗:未在退出 → 立即执行(同步调用 open);退出确认阶段 → 排队,给了 key 且已有同 key 的排队请求则并入它;
   * 退出已确定 / 排队已满 → 丢弃。返回的 promise 在 open 执行完(其错误照常抛给调用方:立即执行时同步抛错同步抛出,
   * 排队执行的以 reject 交回)或被丢弃时完成。
   */
  run(open: () => void | Promise<void>, key?: string): Promise<void>;
  /** before-quit 开始退出流程(确认 / flush)。 */
  quitStarted(): void;
  /** 退出被中止:逐个执行排队的开窗(前一个完成后再下一个;期间又开始退出则其余继续排队)。 */
  quitCancelled(): void;
  /** 退出已确定:丢弃排队的开窗,此后一律丢弃。 */
  quitCommitted(): void;
}

interface Deferred {
  readonly key: string | undefined;
  readonly open: () => void | Promise<void>;
  readonly done: Promise<void>;
  readonly resolve: () => void;
  readonly reject: (err: unknown) => void;
}

export function createQuitWindowOpenGate(): QuitWindowOpenGate {
  let state: 'idle' | 'quitting' | 'committed' = 'idle';
  const deferred: Deferred[] = [];
  let draining = false;

  const drain = async (): Promise<void> => {
    draining = true;
    while (state === 'idle' && deferred.length > 0) {
      const item = deferred.shift()!;
      try {
        await item.open();
        item.resolve();
      } catch (err) {
        console.warn('[window-open] deferred window open failed', err);
        item.reject(err);
      }
    }
    draining = false;
  };

  return {
    run(open, key) {
      // 同步抛错照常同步抛给调用方(建窗失败由开窗入口报错)。
      if (state === 'idle') return Promise.resolve(open());
      const same = key === undefined ? undefined : deferred.find((d) => d.key === key);
      if (same) return same.done;
      if (state === 'committed' || deferred.length >= QUIT_DEFERRED_WINDOW_OPENS_MAX) {
        console.warn('[window-open] quitting, window open request dropped');
        return Promise.resolve();
      }
      let resolve!: () => void;
      let reject!: (err: unknown) => void;
      const done = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      deferred.push({ key, open, done, resolve, reject });
      return done;
    },
    quitStarted() {
      if (state === 'idle') state = 'quitting';
    },
    quitCancelled() {
      if (state !== 'quitting') return;
      state = 'idle';
      if (!draining) void drain();
    },
    quitCommitted() {
      state = 'committed';
      for (const item of deferred.splice(0)) item.resolve();
    },
  };
}

/** 应用唯一的退出开窗闸(index.ts before-quit 驱动;window.ipc 开窗意图与 index.ts 建窗共用)。 */
export const windowOpenGate = createQuitWindowOpenGate();
