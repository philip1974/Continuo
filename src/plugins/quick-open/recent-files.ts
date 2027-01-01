// Quick Open「最近打开」(VSCode:空查询先列编辑器历史 —— HistoryService 按工作区持久化,跨重启保留)。
//
// localStorage key=continuo:quick-open:recent,形态 [{ root, paths }](最近用的工作区在前,各自最近打开的文件在前)。
// 记录点:编辑器的「用户激活」—— 打开 / 切换文件都递增 editorFocusPulse(会话恢复不递增),此时记活动 tab 的路径;
// 工作区外的文件同样记(VSCode 编辑器历史不限工作区),无标题 / 未保存搜索编辑器不记(关掉即无,只在打开时作为当前编辑器列出)。
// 未打开文件夹:记在本窗口内存里(VSCode 空窗口的历史只属于该窗口,不跨窗口共享)。文件改名 / 移动(editor.store 路径变更通知)
// → 旧路径(含目录前缀)原位改写为新路径(VSCode HistoryService.moveInHistory);删除 → 移除。读写都 try/catch(隐私模式 /
// 配额 / 篡改),读回逐项校验、有界迭代。
//
// BDD: src/__tests__/quick-open-recent/

import { clearStoredKey, readStoredJson } from '../storage/local-storage-record';
import { basename, containmentFold, isSameOrInsidePath, nfcOnMac, pathEquals, stripRootPrefix } from '@/lib/path-cross';
import { toLowerSameLength } from '@/lib/fuzzy-scorer';
import { onEditorPathChange, rewriteMovedPath, useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { editorTabTitle } from '@/panels/Editor/untitled';
import type { QuickOpenFile } from './store';
import { PATH_STR_MAX } from '../../../electron/shared/explorer-persistence-schema';
import { isUntitledPath } from '../../../electron/shared/untitled';

export const RECENT_FILES_STORAGE_KEY = 'continuo:quick-open:recent';
/** 每个工作区记的文件数上限。 */
export const MAX_RECENT_FILES = 50;
/** 记的工作区数上限(最久未用的先淘汰)。 */
export const MAX_RECENT_FILE_ROOTS = 20;
// 解析前的原始串上限(超限 = 篡改 / 残留 → 清掉);写入超限时淘汰最旧的工作区。
const MAX_RAW_LENGTH = 1024 * 1024;

interface RootEntry {
  readonly root: string;
  readonly paths: readonly string[];
}

const isPath = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= PATH_STR_MAX;

function readAll(): RootEntry[] {
  const parsed = readStoredJson(RECENT_FILES_STORAGE_KEY, MAX_RAW_LENGTH);
  if (parsed === undefined) return [];
  if (!Array.isArray(parsed)) {
    clearStoredKey(RECENT_FILES_STORAGE_KEY);
    return [];
  }
  const out: RootEntry[] = [];
  for (const item of parsed) {
    if (out.length >= MAX_RECENT_FILE_ROOTS) break;
    if (!item || typeof item !== 'object') continue;
    const { root, paths } = item as { root?: unknown; paths?: unknown };
    if (!isPath(root) || !Array.isArray(paths)) continue;
    const valid: string[] = [];
    for (const p of paths) {
      if (valid.length >= MAX_RECENT_FILES) break;
      if (isPath(p)) valid.push(p);
    }
    out.push({ root, paths: valid });
  }
  return out;
}

function writeAll(entries: RootEntry[]): void {
  try {
    let list = entries;
    let raw = JSON.stringify(list);
    while (raw.length > MAX_RAW_LENGTH && list.length > 1) {
      list = list.slice(0, -1);
      raw = JSON.stringify(list);
    }
    if (raw.length <= MAX_RAW_LENGTH) localStorage.setItem(RECENT_FILES_STORAGE_KEY, raw);
  } catch {
    /* 配额 / 隐私模式 / 不可用 → 静默(只是少了最近记录) */
  }
}

/**
 * 清空所有工作区的最近文件(VSCode「清除最近打开…」/「清除编辑器历史记录」→ HistoryService.clearRecentlyOpened)。各窗口每次都
 * 读 live 存储,别的窗口随即也看不到。
 */
export function clearRecentFiles(): void {
  clearStoredKey(RECENT_FILES_STORAGE_KEY);
  noFolderRecent = [];
}

/** 未打开文件夹时本窗口最近打开的文件(最近在前;只在内存)。 */
let noFolderRecent: readonly string[] = [];

/** 该工作区(null = 未打开文件夹,本窗口)最近打开的文件(最近在前)。 */
export function recentFilesFor(root: string | null): readonly string[] {
  if (root === null) return noFolderRecent;
  return readAll().find((e) => pathEquals(e.root, root))?.paths ?? [];
}

/** 把文件置顶到该工作区的最近列表(读 live 存储合并,多窗口各自记录不互相覆盖)。 */
export function recordRecentFile(root: string, path: string): void {
  if (!isPath(root) || !isPath(path)) return;
  const all = readAll();
  const idx = all.findIndex((e) => pathEquals(e.root, root));
  const prev = idx >= 0 ? all[idx]!.paths : [];
  if (prev[0] === path && idx === 0) return;
  const paths = [path, ...prev.filter((p) => p !== path)].slice(0, MAX_RECENT_FILES);
  const rest = all.filter((_, i) => i !== idx);
  writeAll([{ root, paths }, ...rest].slice(0, MAX_RECENT_FILE_ROOTS));
}

/**
 * 空查询的列表顺序:仍在扫描结果里的最近文件(按最近顺序)在前,其余按原顺序。recentCount = 前面最近项的个数。
 * 有查询时同样用此顺序喂给模糊匹配(稳定排序 → 同分时最近项优先,VSCode 历史加权的简化)。
 * extra:不在扫描结果里的最近项 → 候选(工作区外的文件等,见 editorHistoryFile);null / 缺省 = 略去。
 */
export function orderByRecent<T extends { readonly absPath: string }>(
  files: readonly T[],
  recent: readonly string[],
  extra?: (path: string) => T | null,
): { readonly items: readonly T[]; readonly recentCount: number } {
  if (recent.length === 0 || (files.length === 0 && extra === undefined)) return { items: files, recentCount: 0 };
  const byPath = new Map<string, T>();
  // 兜底索引(与 pathEquals 同口径的身份键):macOS 上 NFC(见 nfcOnMac;同一文件经 NFC 路径打开 —— 终端链接 / 手输路径 —— 时
  // tab 记下的路径与扫描到的磁盘原样路径码元不同)、Windows 上不分大小写(`c:\w\a.md` 与扫描到的 `C:\w\a.md`)。只按原样查会让
  // 这条最近项丢失、或合成一条再与磁盘那条重复列出。原样命中优先。
  const fold = containmentFold();
  const keyOf = (p: string): string => fold(nfcOnMac(p));
  const byNfc = new Map<string, T>();
  for (const f of files) {
    byPath.set(f.absPath, f);
    const key = keyOf(f.absPath);
    if (!byNfc.has(key)) byNfc.set(key, f);
  }
  const head: T[] = [];
  const picked = new Set<T>();
  // 同一文件以两种写法记过(工作区外的项各合成一条,不经上面的索引):按同一身份键只取第一条
  const seenKeys = new Set<string>();
  for (const p of recent) {
    const key = keyOf(p);
    if (seenKeys.has(key)) continue;
    const f = byPath.get(p) ?? byNfc.get(key) ?? extra?.(p);
    // 只在这条写法确实给出了项时才占住身份键:前一种写法合成不出(已关闭且不在扫描结果里)时,同键另一种写法(此刻开着)照常列出
    if (f) seenKeys.add(key);
    if (f && !picked.has(f)) {
      head.push(f);
      picked.add(f);
    }
  }
  if (head.length === 0) return { items: files, recentCount: 0 };
  const items = head.slice();
  for (const f of files) if (!picked.has(f)) items.push(f);
  return { items, recentCount: head.length };
}

// 用户激活编辑器 tab(打开 / 切换)→ 记录。
useEditorStore.subscribe((s, prev) => {
  if (s.editorFocusPulse === prev.editorFocusPulse || s.activeTabId === null) return;
  const root = useWorkspaceStore.getState().root;
  const tab = s.tabs.find((t) => t.id === s.activeTabId);
  if (!tab || !isPath(tab.filePath) || isUntitledPath(tab.filePath)) return;
  if (root) recordRecentFile(root, tab.filePath);
  else if (noFolderRecent[0] !== tab.filePath) {
    noFolderRecent = [tab.filePath, ...noFolderRecent.filter((p) => p !== tab.filePath)].slice(0, MAX_RECENT_FILES);
  }
});

/** 一个最近列表按 map 改写(null = 移除;顺序不变、去重保留靠前的);changed 为 false 表示无变化。 */
function rewritePaths(list: readonly string[], map: (path: string) => string | null): { paths: string[]; changed: boolean } {
  const paths: string[] = [];
  let changed = false;
  for (const p of list) {
    const np = map(p);
    if (np !== p) changed = true;
    if (np !== null && isPath(np) && !paths.includes(np)) paths.push(np);
  }
  return { paths, changed };
}

/** 所有工作区(及未打开文件夹时本窗口)的最近列表按 map 改写;无变化不写。 */
function rewriteRecentFiles(map: (path: string) => string | null): void {
  let changed = false;
  const next = readAll().map((e) => {
    const r = rewritePaths(e.paths, map);
    if (r.changed) changed = true;
    return { root: e.root, paths: r.paths };
  });
  if (changed) writeAll(next);
  const mem = rewritePaths(noFolderRecent, map);
  if (mem.changed) noFolderRecent = mem.paths;
}

/** ⌘P 合成候选项(工作区外的文件 / 无标题 tab 等不在扫描结果里的编辑器历史)的显示与匹配字段。 */
/** 打开时发现文件已不存在(VSCode HistoryService:onDidOpenEditorFail → 从历史移除):各根的记录里都去掉它。 */
export function removeRecentFile(path: string): void {
  rewriteRecentFiles((p) => (p === path ? null : p));
}

function historyFile(absPath: string, relPath: string, name: string): QuickOpenFile {
  const rel = relPath.normalize('NFC');
  return { absPath, relPath: rel, relPathLower: toLowerSameLength(rel), name: name.normalize('NFC') };
}

/**
 * ⌘P 的编辑器历史(VSCode anythingQuickAccess getEditorHistoryPicks,历史含工作区外文件与打开着的无标题编辑器)中不在扫描结果里
 * 的一项 → 候选;null = 不列。openPaths:当前打开的 tab 路径。
 * - 无标题 / 未保存搜索编辑器:只在打开着时列,名称 = tab 显示名
 * - 工作区内:扫描结果是准的(不在 = 已删除 / 扫描未完成),只在打开着时列(扫描中 / 被忽略的已开文件),显示相对路径
 * - 工作区外(或未打开文件夹):列,显示绝对路径(VSCode label 规则:工作区外 = 完整路径)
 */
export function editorHistoryFile(path: string, root: string | null, openPaths: ReadonlySet<string>): QuickOpenFile | null {
  if (isUntitledPath(path)) {
    if (!openPaths.has(path)) return null;
    const title = editorTabTitle(path);
    return historyFile(path, title, title);
  }
  if (root !== null && isSameOrInsidePath(root, path)) {
    return openPaths.has(path) ? historyFile(path, stripRootPrefix(root, path), basename(path)) : null;
  }
  return historyFile(path, path, basename(path));
}

// 改名 / 移动 / 删除 → 最近记录跟随(否则改名后的文件从「最近打开」消失,要再激活一次 tab 才回来)。
onEditorPathChange((c) => {
  if (c.kind === 'moved') rewriteRecentFiles((p) => rewriteMovedPath(p, c.oldPath, c.newPath) ?? p);
  else rewriteRecentFiles((p) => (c.paths.some((r) => isSameOrInsidePath(r, p)) ? null : p));
});
