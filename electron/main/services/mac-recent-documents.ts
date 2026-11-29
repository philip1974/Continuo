// 系统「最近使用」(macOS:Dock 右键菜单 / 苹果菜单「最近使用的项目」)与应用的「最近打开」文件夹列表同步。
// 照 VSCode workspacesHistoryMainService.updateMacOSRecentDocuments:列表变化后节流(800ms)整体重写 —— 先 clearRecentDocuments,
// 再取最近的至多 7 个仍存在的文件夹,按「最旧 → 最新」addRecentDocument(Dock 菜单自下而上,最新的贴近鼠标);清空列表(清除最近打开)
// → 立即 clearRecentDocuments。从系统最近项 / Dock 菜单选文件夹 → macOS 发 open-file,走既有的「在新窗口打开文件夹」。
// 只记文件夹:最近文件在各窗口 renderer(Quick Open 的按工作区记录),main 没有全局最近文件表(VSCode 也只在 macOS 记文件夹优先)。
// e2e(CONTINUO_E2E=1)不写真实系统列表:调用记到 globalThis.__continuoRecentDocuments(见 recentDocumentsApi)。
// BDD: src/__tests__/macos-native-integration/
import { app } from 'electron';
import { statDirGated } from '../lib/dir-stat-gate';

/** 最多写进系统最近列表的文件夹数(VSCode MAX_MACOS_DOCK_RECENT_WORKSPACES)。 */
export const MAX_DOCK_RECENT_FOLDERS = 7;
/** 列表变化后的节流延迟(VSCode macOSRecentDocumentsUpdater = ThrottledDelayer(800))。 */
export const RECENT_DOCUMENTS_DELAY_MS = 800;

export interface RecentDocumentsApi {
  add(path: string): void;
  clear(): void;
}

export interface RecentDocumentsE2eRecord {
  /** 按发生顺序:['clear'] / ['add', path]。 */
  readonly calls: (readonly ['clear'] | readonly ['add', string])[];
}

/** 真实 app.addRecentDocument / clearRecentDocuments;e2e 下换成只记录的替身。 */
export function recentDocumentsApi(): RecentDocumentsApi {
  if (process.env['CONTINUO_E2E'] === '1') {
    const g = globalThis as { __continuoRecentDocuments?: RecentDocumentsE2eRecord };
    const record = (g.__continuoRecentDocuments ??= { calls: [] });
    return {
      add: (p) => record.calls.push(['add', p]),
      clear: () => record.calls.push(['clear']),
    };
  }
  return { add: (p) => app.addRecentDocument(p), clear: () => app.clearRecentDocuments() };
}

export interface RecentDocumentsSyncDeps {
  readonly api: RecentDocumentsApi;
  /** 文件夹是否仍存在(失联挂载点不能卡住 main:调用方用异步、带闸的 stat)。 */
  readonly isDirectory: (p: string) => Promise<boolean>;
  readonly platform?: NodeJS.Platform;
  readonly delayMs?: number;
}

export interface RecentDocumentsSync {
  /** 应用「最近打开」列表(最近在前)变化。 */
  update(recentRoots: readonly string[]): void;
}

export function createRecentDocumentsSync(deps: RecentDocumentsSyncDeps): RecentDocumentsSync {
  const platform = deps.platform ?? process.platform;
  const delayMs = deps.delayMs ?? RECENT_DOCUMENTS_DELAY_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latest: readonly string[] = [];
  // 每次写入的代际:在途的存在性检查完成时已有更新的列表 → 放弃(最新者胜)。
  let gen = 0;

  const apply = async (roots: readonly string[], myGen: number): Promise<void> => {
    const existing: string[] = [];
    for (const root of roots) {
      if (existing.length >= MAX_DOCK_RECENT_FOLDERS) break;
      if (await deps.isDirectory(root).catch(() => false)) existing.push(root);
      if (myGen !== gen) return;
    }
    try {
      deps.api.clear();
      for (const root of existing.reverse()) deps.api.add(root);
    } catch (err) {
      console.warn('[recent-documents] update failed', err);
    }
  };

  return {
    update(recentRoots) {
      if (platform !== 'darwin') return;
      latest = [...recentRoots];
      gen += 1;
      if (latest.length === 0) {
        // 清除最近打开:立即清空(VSCode clearRecentlyOpened 直接 app.clearRecentDocuments)
        if (timer) clearTimeout(timer);
        timer = null;
        try {
          deps.api.clear();
        } catch (err) {
          console.warn('[recent-documents] clear failed', err);
        }
        return;
      }
      if (timer) return; // 节流:窗口内的多次变化合并为一次,用最后的列表
      timer = setTimeout(() => {
        timer = null;
        void apply(latest, gen);
      }, delayMs);
    },
  };
}

let appSync: RecentDocumentsSync | null = null;

/** 应用的「最近打开」列表变化(main 写盘 / 广播 RECENT_CHANGED 的各处都经这里)→ 同步系统最近列表。 */
export function syncSystemRecentDocuments(recentRoots: readonly string[]): void {
  appSync ??= createRecentDocumentsSync({
    api: recentDocumentsApi(),
    isDirectory: async (p) => (await statDirGated(p)).isDirectory(),
  });
  appSync.update(recentRoots);
}
