// 最近关闭的编辑器栈(每窗口一份,只在会话内存):供 workbench.action.reopenClosedEditor(⇧⌘T)重新打开。
// 对齐 VSCode HistoryService.recentlyClosedEditors:最多 20 条,同一路径再次关闭先移除旧条目再入栈顶;
// 同一同步轮内关闭的条目同一批(VSCode dce300ee2c「Reopen bulk-closed editors together」)。
// 入栈 / 失效 / 改写由 editor.store 调用(closeTab / removeGroup / removePaths / renamePath / closeTabsOutsideRoot);
// 本模块不 import store。改名 / 移动:条目路径同前缀改写(VSCode 不改写、靠 watcher 的删除事件移除旧条目;
// 改写后 ⇧⌘T 仍能打开移走的文件,比静默丢失更有用,且成本只是一次映射)。
// BDD: src/__tests__/editor-reopen-closed/

import type { PersistedEditorViewState } from './editor-view-state-cache';
import type { TextEncodingId } from '../../../electron/shared/text-encoding';

export const RECENTLY_CLOSED_EDITORS_MAX = 20;

export interface RecentlyClosedEditor {
  /** tab id(= 打开时的路径拼写)。 */
  readonly path: string;
  /** 关闭时所在的编辑器组 id。 */
  readonly groupId: string;
  /** 关闭时在组内的位置。 */
  readonly index: number;
  /** 关闭时是否固定(VSCode IRecentlyClosedEditor.sticky);缺省 = 未固定。 */
  readonly sticky?: boolean;
  /** 关闭前的视图状态摘要(与跨重启恢复同一形态);无 → undefined。 */
  readonly viewState: PersistedEditorViewState | undefined;
  /** 关闭前用户选定的编码(通过编码重新打开 / 保存);重新打开时按它读(否则 GBK 等文件自动识别打不开)。 */
  readonly encoding?: TextEncodingId;
}

/** 栈里的条目带批次号:同一同步轮内关闭的(全部关闭 / 关闭其他 / 关闭组…)同一批,⇧⌘T 一起重新打开。 */
type StackEntry = RecentlyClosedEditor & { readonly batch: number };

let stack: StackEntry[] = [];
let batchId = 0;
let batchScheduled = false;

// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// HistoryService.currentRecentlyClosedEditorsBatchId(src/vs/workbench/services/history/browser/historyService.ts,commit dce300ee2c)。
// 第一次关闭时开新批次,下一个微任务复位 —— 同步触发的关闭都已记完。
function currentBatchId(): number {
  if (!batchScheduled) {
    batchScheduled = true;
    batchId++;
    queueMicrotask(() => (batchScheduled = false));
  }
  return batchId;
}

export function pushRecentlyClosedEditor(entry: RecentlyClosedEditor): void {
  stack = stack.filter((e) => e.path !== entry.path);
  stack.push({ ...entry, batch: currentBatchId() });
  if (stack.length > RECENTLY_CLOSED_EDITORS_MAX) stack.shift();
}

/** 取出栈顶;栈空 → undefined。 */
export function popRecentlyClosedEditor(): RecentlyClosedEditor | undefined {
  return stack.pop();
}

/**
 * 取出栈顶那一批(按关闭顺序;栈空 → [])。同批条目在栈尾连续(按关闭顺序入栈)。
 * 移植自 HistoryService.takeLastClosedEditorsBatch(同上)。
 */
export function popRecentlyClosedEditorBatch(): RecentlyClosedEditor[] {
  const last = stack.at(-1);
  const batch: RecentlyClosedEditor[] = [];
  while (last && stack.length > 0 && stack.at(-1)!.batch === last.batch) batch.unshift(stack.pop()!);
  return batch;
}

/** 移除 isGone(path) 为真的条目(文件被删除 / 切换工作区根)。 */
export function dropRecentlyClosedEditors(isGone: (path: string) => boolean): void {
  if (stack.length > 0) stack = stack.filter((e) => !isGone(e.path));
}

/**
 * 编辑器组关闭:条目不再记那个组(groupId 置空,⇧⌘T 落到活动组)。组 id 按最小空号复用,不清 → 之后新拆出的同 id 组被当成原组
 *(重新打开到无关的组里;VSCode 重新打开不记组,总在活动组)。
 */
export function forgetRecentlyClosedGroups(isGone: (groupId: string) => boolean): void {
  if (stack.some((e) => isGone(e.groupId))) stack = stack.map((e) => (isGone(e.groupId) ? { ...e, groupId: '' } : e));
  // 已出栈、正在重新打开(读盘在途)的条目同样不再记那个组
  for (const h of reopening) if (isGone(h.entry.groupId)) h.entry = { ...h.entry, groupId: '' };
}

const reopening = new Set<{ entry: RecentlyClosedEditor }>();

/** 出栈后重新打开期间持有条目:期间它的组被关(forgetRecentlyClosedGroups)→ current() 不再记那个组。用完 release。 */
export function holdReopeningEditor(entry: RecentlyClosedEditor): { current: () => RecentlyClosedEditor; release: () => void } {
  const h = { entry };
  reopening.add(h);
  return { current: () => h.entry, release: () => void reopening.delete(h) };
}

/** 改名 / 移动:rewrite(path) 非 null 的条目改为新路径(顺序不变;与已有条目重复时保留更近关闭的那条)。 */
export function rewriteRecentlyClosedEditors(rewrite: (path: string) => string | null): void {
  if (stack.length === 0) return;
  let changed = false;
  const mapped = stack.map((e) => {
    const next = rewrite(e.path);
    if (next === null || next === e.path) return e;
    changed = true;
    return { ...e, path: next };
  });
  if (!changed) return;
  const seen = new Set<string>();
  const out: StackEntry[] = [];
  for (let i = mapped.length - 1; i >= 0; i--) {
    const e = mapped[i]!;
    if (seen.has(e.path)) continue;
    seen.add(e.path);
    out.push(e);
  }
  stack = out.reverse();
}

/** 当前栈里的路径(栈底在前)。 */
export function recentlyClosedEditorPaths(): string[] {
  return stack.map((e) => e.path);
}

/** 清空(「清除编辑器历史记录」,VSCode HistoryService.clear 同清 recentlyClosedEditors;规范也用)。 */
export function clearRecentlyClosedEditors(): void {
  stack = [];
}
