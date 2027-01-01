import { create } from 'zustand';
import { useEditorStore } from './editor.store';
import { dropFileUndoOutsideRoot } from '@/panels/Explorer/file-undo';
import { useExplorerClipboardStore } from '@/panels/Explorer/clipboard-store';
import { groupFindStates } from '@/panels/Editor/editor-view-state-cache';
import { isBlankString } from '../lib/blank-string';
import {
  PATH_STR_MAX,
  WORKSPACE_RECENT_LIMIT as RECENT_LIMIT,
} from '../../electron/shared/explorer-persistence-schema';
import { isLinuxRuntime, isMacRuntime, pathEquals, trimTrailingSeparatorsKeepRoot } from '../lib/path-cross';
import { lowerIfNeeded } from '../../electron/shared/lower-if-needed';

/**
 * 「最近打开」两项是否同一文件夹:非 Linux 大小写不敏感(VSCode workspacesHistoryMainService 按 extUriBiasedIgnorePathCase
 * 去重 / 删除;macOS 另按 NFC 折叠:其文件系统不区分 NFC / NFD),与 main promoteRecentRoot / removeRecentRoot 同口径。BDD: src/__tests__/recent-roots-cross-window/
 */
export function recentRootEquals(a: string, b: string): boolean {
  if (a === b) return true;
  if (isLinuxRuntime()) return false;
  // macOS 另按 NFC 折叠(其文件系统不区分 NFC / NFD);Windows 不折叠(NTFS 区分,两种写法可以是两个文件夹)
  return isMacRuntime() ? lowerIfNeeded(a.normalize('NFC')) === lowerIfNeeded(b.normalize('NFC')) : lowerIfNeeded(a) === lowerIfNeeded(b);
}

export function buildRecentRoots(
  recentRoots: readonly string[],
  normalized: string,
): string[] {
  if (recentRoots[0] === normalized && recentRoots.length <= RECENT_LIMIT) {
    let canReuse = true;
    for (let i = 0; i < recentRoots.length; i++) {
      const p = normalizeWorkspaceRoot(recentRoots[i]);
      if (p === null || p !== recentRoots[i]) {
        canReuse = false;
        break;
      }
      for (let j = 0; j < i; j++) {
        if (recentRootEquals(recentRoots[j]!, p)) {
          canReuse = false;
          break;
        }
      }
      if (!canReuse) break;
    }
    if (canReuse) return recentRoots as string[];
  }

  const next = new Array<string>(Math.min(RECENT_LIMIT, recentRoots.length + 1));
  let count = 0;
  next[count++] = normalized;
  for (const raw of recentRoots) {
    if (count >= RECENT_LIMIT) break;
    const p = normalizeWorkspaceRoot(raw);
    // 平台感知去重(非 Linux 大小写不敏感:`C:\\Proj` 与 `c:\\proj`、macOS `~/Proj` 与 `~/proj` 是同一目录,保留最新写法),
    // 与 main promoteRecentRoot 同口径。
    if (p !== null && !recentRootEquals(p, normalized) && !next.slice(0, count).some((q) => recentRootEquals(q, p))) next[count++] = p;
  }
  next.length = count;
  return next;
}

type WorkspaceState = {
  /** 当前 workspace 根目录绝对路径,null 表示未选(EmptyWorkspace 占位). */
  root: string | null;
  /** LRU,最近在前,最多 WORKSPACE_RECENT_LIMIT(6)个. */
  recentRoots: readonly string[];
  /**
   * root 是否已按持久化恢复(置于编辑器 tab 并发读盘之前)。消费方读 root 决定新 PTY cwd / 终端首轮可见过滤 /
   * 向 main 推 window→root 映射时须等它,否则 race(还没读完 explorer.json)→ root=null → terminal.create 报
   * TERMINAL_CWD_UNRESOLVED。initExplorerPersistence 读成功 / 失败 / 无文件都会置位。
   * (此前另有 hydrated 标志在编辑器 tab 读完后置位,但没有消费方只看它,已删除。)
   */
  rootRestored: boolean;
  /**
   * 同一窗口切换 root 后、按文件夹快照恢复(侧栏 / 编辑器 tab / 组)尚未完成的次数(切换钩子返回的 Promise 未落定)。> 0 期间
   * 布局在被恢复而非用户改动,依赖「布局变化」的逻辑(窄窗口侧栏收起)不把这段变化当成用户操作。
   */
  rootSwitchesPending: number;
  /** 切换 root;同时 LRU 维护 recentRoots. null 时只清 root,不动 recent.
   *  副作用:旧 root 外的 clean file tab 自动关闭(dirty 保留). */
  setRoot: (path: string | null) => void;
  /** 持久化层调用,置 rootRestored=true。幂等。 */
  markRootRestored: () => void;
};

/**
 * 归一化 workspace root: 过滤空字符串 / 全空白 / 非字符串 / 超 PATH_STR_MAX → null;去尾分隔符(保留根,见
 * trimTrailingSeparatorsKeepRoot)。**不 trim 空白** — 文件系统允许前后空格的合法路径 (e.g. '/tmp/proj ')。
 * 应用于:
 * - setRoot (用户/UI 触发)
 * - hydrateStores (磁盘 hydrate)
 * - hydrateStoresForNewWindow
 * - snapshotFromStores (持久化前清洗)
 * - recentRoots 过滤
 *
 * 边界(E317,E276/E277/E278 同族:运行时把状态约束在持久化契约内):root/recentRoots 经
 * snapshotFromStores 写入 ExplorerWritableSnapshotSchema —— root=pathStr().nullable()、
 * recentRoots=array(pathStr()),pathStr() 即 z.string().max(PATH_STR_MAX)。运行时若持有超
 * PATH_STR_MAX 的 root/recentRoot,snapshot 写出后整份 schema 拒 → explorer 持久化全失败(连带
 * recentRoots/pinned/各窗口/layout/editor 会话一起丢)。故在唯一 chokepoint 加同一上限:超限 → null
 *(root 视作未选,recentRoot 被过滤),与 explorer/editor/pinned store 的运行时 cap 一致。真实路径远
 * 短于 8192,行为保持;仅挡畸形/恶意超长路径(拖拽深嵌目录 / 插件经 open-folder 入口传超长串)。
 */
export function normalizeWorkspaceRoot(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  if (path.length > PATH_STR_MAX) return null;
  // 去尾分隔符(保留根):各入口(命令行 / 拖入 / 对话框 / 恢复)给出的根同一规范形,见 trimTrailingSeparatorsKeepRoot。
  return isBlankString(path) ? null : trimTrailingSeparatorsKeepRoot(path);
}

/**
 * 切换 root 前的回调(from = 当前 root,to = 新 root;同一文件夹不调)。返回 Promise = 新 root 的状态恢复在途,落定前
 * rootSwitchesPending 计入这次切换。
 */
export type BeforeWorkspaceRootSwitch = (from: string | null, to: string | null) => void | Promise<unknown>;
let beforeRootSwitch: BeforeWorkspaceRootSwitch | null = null;

/**
 * 登记 setRoot 切换 root 前的回调(持久化层据此在关掉 root 外 tab **之前**取当前文件夹的状态存为快照;
 * BDD: src/__tests__/workspace-snapshot/)。null = 取消。只有一个登记者,后登记的替换先前的。
 */
export function setBeforeWorkspaceRootSwitch(fn: BeforeWorkspaceRootSwitch | null): void {
  beforeRootSwitch = fn;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  root: null,
  recentRoots: [],
  rootRestored: false,
  rootSwitchesPending: 0,
  markRootRestored: () => set((s) => (s.rootRestored ? s : { rootRestored: true })),
  setRoot: (path) => {
    const normalized = normalizeWorkspaceRoot(path);
    const prev = get().root;
    const switching = normalized === null ? prev !== null : prev === null || !pathEquals(prev, normalized);
    const restoring = switching ? beforeRootSwitch?.(prev, normalized) : undefined;
    if (restoring) {
      set((s) => ({ rootSwitchesPending: s.rootSwitchesPending + 1 }));
      const settle = () => set((s) => ({ rootSwitchesPending: Math.max(0, s.rootSwitchesPending - 1) }));
      restoring.then(settle, settle);
    }
    // 换文件夹(同窗切换 / 关闭 / 从无到有):VSCode 重载窗口,查找部件关闭、查找词为空 → 丢弃按组记下的查找状态(组 id 不变,
    // 否则新文件夹的文件带出旧面板与查找词);窗口内共享的大小写等选项保留。同一文件夹换写法(大小写 / 软链)这里按字面也会清,
    // 由快照切换回复(main 判定 sameFolder)放回,见 explorer-persist wireWorkspaceSnapshots。BDD: src/__tests__/editor-find-widget/
    if (switching) groupFindStates.clear();
    // 换文件夹时资源管理器的剪切降级为复制(保留资源列表、去掉剪切样式):VSCode 重载窗口丢 pasteShouldMove / cutItems,系统剪贴板
    // 资源列表仍在 → 粘贴为复制;否则在 B 粘贴会把 A 的文件移走。BDD: src/__tests__/explorer-batch-transfer/ 规则 12b
    if (switching) {
      const clip = useExplorerClipboardStore.getState();
      if (clip.kind === 'cut') clip.set('copy', clip.paths);
    }
    // 切换/关闭 root 时同步清掉 root 外的 file tab,避免旧路径残留误导;资源管理器旧根的文件操作撤销栈一并作废
    useEditorStore.getState().closeTabsOutsideRoot(normalized);
    dropFileUndoOutsideRoot(normalized);
    set((s) => {
      if (normalized === null) return s.root === null ? s : { root: null };
      const recentRoots = buildRecentRoots(s.recentRoots, normalized);
      if (s.root === normalized && recentRoots === s.recentRoots) return s;
      return {
        root: normalized,
        recentRoots,
      };
    });
  },
}));

/**
 * 等待 workspace root 已按持久化恢复(rootRestored)。
 * 性能(冷启动关键路径):置于编辑器 tab 并发读盘(最多 256 tab)之前,消费方不随 tab 读盘等待。markRootRestored 在
 * initExplorerPersistence 读成功/失败/无文件时都会调,故此 Promise 总会 settle。
 */
export function waitForWorkspaceRootRestored(): Promise<void> {
  const ready = (s: WorkspaceState) => s.rootRestored;
  if (ready(useWorkspaceStore.getState())) return Promise.resolve();
  return new Promise((resolve) => {
    const unsub = useWorkspaceStore.subscribe((s) => {
      if (ready(s)) {
        unsub();
        resolve();
      }
    });
    // 订阅后再查一次,弥合 getState 与 subscribe 之间的瞬时翻转(否则可能丢 markRootRestored 事件)。
    if (ready(useWorkspaceStore.getState())) {
      unsub();
      resolve();
    }
  });
}
